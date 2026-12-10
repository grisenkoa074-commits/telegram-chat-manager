import { Bot } from "grammy";
import type { Update } from "grammy/types";
import type { AppContext, Env } from "./types";
import { registerBusinessHandlers } from "./handlers/business";
import { registerAdminHandlers } from "./handlers/admin";

const ALLOWED_UPDATES = [
  "message",
  "callback_query",
  "business_connection",
  "business_message",
  "edited_business_message",
  "deleted_business_messages"
] as const;

function createBot(env: Env, executionCtx: ExecutionContext): Bot {
  const bot = new Bot(env.BOT_TOKEN);
  bot.use(async (ctx, next) => {
    Object.assign(ctx, { env, executionCtx });
    await next();
  });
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
        const me = await new Bot(env.BOT_TOKEN).api.getMe();
        checks.telegramApi = "ok";
        checks.botUsername = me.username ?? null;
      } catch (error) {
        checks.telegramApiError = error instanceof Error ? error.message : String(error);
      }
      try {
        const lastError = await env.DB.prepare(
          "SELECT error_name, error_message, update_id, created_at FROM webhook_errors ORDER BY id DESC LIMIT 1"
        ).first();
        checks.lastWebhookError = lastError ?? null;
      } catch {
        checks.lastWebhookError = null;
      }
      return json({ ok: !checks.databaseError && !checks.telegramApiError, ...checks });
    }

    if (url.pathname === "/setWebhook" && request.method === "POST") {
      if (!env.WEBHOOK_SECRET || request.headers.get("Authorization") !== `Bearer ${env.WEBHOOK_SECRET}`) {
        return json({ error: "Unauthorized" }, 401);
      }
      if (!env.BOT_TOKEN) return json({ error: "BOT_TOKEN is not configured" }, 500);

      const bot = new Bot(env.BOT_TOKEN);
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

      try {
        const bot = createBot(env, executionCtx);
        await processUpdate(bot, env, update);
        return new Response("OK");
      } catch (error) {
        console.error("Webhook update failed", error);
        return json({ error: "Update processing failed" }, 500);
      }
    }

    return json({ error: "Not found" }, 404);
  }
};
