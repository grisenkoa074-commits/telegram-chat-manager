import { Bot } from "grammy";
import type { Update } from "grammy/types";
import type { AppContext, Env } from "./types";
import { registerBusinessHandlers } from "./handlers/business";
import { registerAdminHandlers } from "./handlers/admin";
import { registerPaymentHandlers } from "./handlers/payments";
import { registerCryptoPayHandlers } from "./handlers/crypto-pay";

const ALLOWED_UPDATES = [
  "message",
  "pre_checkout_query",
  "callback_query",
  "business_connection",
  "business_message",
  "edited_business_message",
  "deleted_business_messages"
] as const;

async function createBot(env: Env, executionCtx: ExecutionContext): Promise<Bot> {
  const bot = new Bot(env.BOT_TOKEN);
  await bot.init();
  bot.use(async (ctx, next) => {
    Object.assign(ctx, { env, executionCtx });
    await next();
  });
  registerPaymentHandlers(bot);
  registerCryptoPayHandlers(bot);
  registerAdminHandlers(bot);
  registerBusinessHandlers(bot);
  return bot;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, no-cache, must-revalidate" }
  });
}

async function processUpdate(bot: Bot, env: Env, update: Update): Promise<void> {
  if (!Number.isInteger(update.update_id)) return;

  const claimed = await env.DB.prepare(
    "INSERT OR IGNORE INTO webhook_updates(update_id) VALUES (?)"
  ).bind(update.update_id).run();

  if (claimed.meta.changes !== 1) return;

  try {
    await bot.handleUpdate(update);
  } catch (error) {
    await env.DB.prepare("DELETE FROM webhook_updates WHERE update_id=?")
      .bind(update.update_id).run();
    throw error;
  }
}

export default {
  async fetch(request: Request, env: Env, executionCtx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health" && request.method === "GET") {
      const checks: Record<string, unknown> = {
        service: "telegram-chat-manager",
        mode: "webhook",
        diagnosticVersion: "13f098c1",
        botTokenConfigured: Boolean(env.BOT_TOKEN),
        webhookSecretConfigured: Boolean(env.WEBHOOK_SECRET),
        adminIdConfigured: Boolean(env.ADMIN_ID)
      };
      try {
        await env.DB.prepare("SELECT 1 AS ok").first();
        checks.database = "ok";
        await env.DB.prepare("SELECT update_id FROM webhook_updates LIMIT 1").first();
        checks.webhookUpdatesTable = "ok";
        await env.DB.prepare("SELECT telegram_user_id FROM authorized_users LIMIT 1").first();
        checks.authorizedUsersTable = "ok";
      } catch (error) {
        checks.databaseError = error instanceof Error ? error.message : String(error);
      }
      try {
        const api = new Bot(env.BOT_TOKEN).api;
        const me = await api.getMe();
        checks.telegramApi = "ok";
        checks.botUsername = me.username ?? null;
        const info = await api.getWebhookInfo();
        checks.telegramWebhook = { pendingUpdateCount: info.pending_update_count, lastErrorDate: info.last_error_date ?? null, lastErrorMessage: info.last_error_message ?? null };
      } catch (error) {
        checks.telegramApiError = error instanceof Error ? error.message : String(error);
      }
      try {
        const lastError = await env.DB.prepare(
          "SELECT error_name, error_message, update_id, created_at FROM webhook_errors ORDER BY id DESC LIMIT 1"
        ).first();
        checks.lastWebhookError = lastError ?? null;
      } catch (error) {
        checks.webhookErrorLogReadError = error instanceof Error ? error.message : String(error);
      }
      try {
        const lastEvent = await env.DB.prepare(
          "SELECT update_id, update_type, status, error_message, created_at FROM webhook_events ORDER BY id DESC LIMIT 1"
        ).first();
        checks.lastWebhookEvent = lastEvent ?? null;
      } catch (error) {
        checks.webhookEventLogReadError = error instanceof Error ? error.message : String(error);
      }
      return json({ ok: !checks.databaseError && !checks.telegramApiError, ...checks });
    }

    if (url.pathname === "/setWebhook" && request.method === "POST") {
      if (!env.WEBHOOK_SECRET || request.headers.get("Authorization") !== `Bearer ${env.WEBHOOK_SECRET}`) {
        return json({ error: "Unauthorized" }, 401);
      }
      if (!env.BOT_TOKEN) return json({ error: "BOT_TOKEN is not configured" }, 500);

      const bot = new Bot(env.BOT_TOKEN);
        const userCommands = [
          { command: "start", description: "Открыть главное меню" },
          { command: "settings", description: "Настройки Chat Manager" },
          { command: "payzv", description: "Создать счёт в Telegram Stars" },
          { command: "invoice", description: "Создать криптоссылку на оплату" },
          { command: "template_delete", description: "Удалить шаблон команды" }
        ];
        const adminCommands = [
          ...userCommands,
          { command: "invite", description: "Пригласить пользователя по Telegram ID" },
          { command: "users", description: "Список приглашённых пользователей" },
          { command: "revoke", description: "Отозвать доступ пользователя" },
          { command: "check", description: "Создать крипточек из баланса" },
          { command: "balance", description: "Показать баланс Crypto Pay" }
        ];
        try {
          await bot.api.setMyCommands(userCommands, { scope: { type: "default" } });
          if (env.ADMIN_ID && /^\d+$/.test(env.ADMIN_ID)) {
            await bot.api.setMyCommands(adminCommands, {
              scope: { type: "chat", chat_id: Number(env.ADMIN_ID) }
            });
          }
        } catch (error) {
          console.error("Could not configure Telegram command menus", error);
        }
            const webhookUrl = `${url.origin}/webhook`;
      await bot.api.setWebhook(webhookUrl, {
        secret_token: env.WEBHOOK_SECRET,
        allowed_updates: [...ALLOWED_UPDATES]
      });
      const webhookInfo = await bot.api.getWebhookInfo();
      return json({ ok: true, webhook: webhookUrl, webhookInfo });
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      if (!env.WEBHOOK_SECRET ||
          request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
        return json({ error: "Unauthorized" }, 401);
      }

      let update: Update;
      try {
        update = await request.json() as Update;
      } catch {
        return json({ error: "Invalid JSON" }, 400);
      }

      const updateType = Object.keys(update).filter(key => key !== "update_id").join(",") || "unknown";
      try {
        await env.DB.prepare("CREATE TABLE IF NOT EXISTS webhook_events (id INTEGER PRIMARY KEY AUTOINCREMENT, update_id INTEGER NOT NULL, update_type TEXT NOT NULL, status TEXT NOT NULL, error_message TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
        await env.DB.prepare("INSERT INTO webhook_events(update_id, update_type, status) VALUES (?, ?, ?)").bind(update.update_id, updateType, "received").run();
        const bot = await createBot(env, executionCtx);
        await processUpdate(bot, env, update);
        await env.DB.prepare("UPDATE webhook_events SET status=? WHERE id=(SELECT MAX(id) FROM webhook_events)").bind("success").run();
        return new Response("OK");
      } catch (error) {
        const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        console.error("Webhook update failed", { updateId: update.update_id, updateType, message });
        try {
          await env.DB.prepare("CREATE TABLE IF NOT EXISTS webhook_events (id INTEGER PRIMARY KEY AUTOINCREMENT, update_id INTEGER NOT NULL, update_type TEXT NOT NULL, status TEXT NOT NULL, error_message TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
          await env.DB.prepare("INSERT INTO webhook_events(update_id, update_type, status, error_message) VALUES (?, ?, ?, ?)").bind(update.update_id, updateType, "error", message.slice(0, 1000)).run();
        } catch (logError) { console.error("Could not save webhook diagnostic", logError); }
        return json({ error: "Update processing failed" }, 500);
      }
    }

    return json({ error: "Not found" }, 404);
  }
};
