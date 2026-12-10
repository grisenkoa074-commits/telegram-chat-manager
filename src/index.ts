import { Bot } from "grammy";
import type { Update } from "grammy/types";
import type { Env } from "./types";
import { registerBusinessHandlers } from "./handlers/business";
import { registerAdminHandlers } from "./handlers/admin";
import { registerPaymentHandlers } from "./handlers/payments";
import { registerCryptoPayHandlers } from "./handlers/crypto-pay";
import { registerWalletHandlers } from "./handlers/wallet";
import { registerExchangeHandlers } from "./handlers/exchange";
import { handleWalletAppRequest } from "./wallet-app";
import { registerTonAutoHandlers, runTonAuto } from "./handlers/ton-auto";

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
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS exchange_drafts (user_id INTEGER PRIMARY KEY, asset TEXT, stage TEXT NOT NULL DEFAULT 'asset', stars_amount INTEGER, destination TEXT, address TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS exchange_orders (order_id TEXT PRIMARY KEY, payload TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL, asset TEXT NOT NULL, stars_amount INTEGER NOT NULL, destination TEXT NOT NULL CHECK(destination IN ('internal','external')), address TEXT, quoted_amount TEXT, quote_price TEXT, markup_pct TEXT, status TEXT NOT NULL DEFAULT 'pending_payment', telegram_payment_charge_id TEXT UNIQUE, payout_amount TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, paid_at TEXT, completed_at TEXT)").run();
  await env.DB.prepare("ALTER TABLE stars_deposits ADD COLUMN quoted_usd_rate TEXT").run().catch(() => undefined);
  await env.DB.prepare("ALTER TABLE stars_deposits ADD COLUMN markup_pct TEXT").run().catch(() => undefined);
  const exchangeColumns = await env.DB.prepare("PRAGMA table_info(exchange_orders)").all<{name:string}>();
  const existingExchangeColumns = new Set(exchangeColumns.results.map(column => column.name));
  for (const [name, definition] of [["quoted_amount", "TEXT"], ["quote_price", "TEXT"], ["markup_pct", "TEXT"]] as const) {
    if (!existingExchangeColumns.has(name)) await env.DB.prepare("ALTER TABLE exchange_orders ADD COLUMN " + name + " " + definition).run();
  }
  bot.use(async (ctx, next) => {
    Object.assign(ctx, { env, executionCtx });
    await next();
  });
  registerPaymentHandlers(bot);
  registerCryptoPayHandlers(bot);
  registerWalletHandlers(bot);
  registerExchangeHandlers(bot);
  registerTonAutoHandlers(bot);
  registerAdminHandlers(bot);
  registerBusinessHandlers(bot);
  return bot;
}

async function verifyCryptoPaySignature(body: string, signature: string | null, token: string): Promise<boolean> {
  if (!signature) return false;
  const encoder = new TextEncoder();
  const secret = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  const expected = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.toLowerCase().charCodeAt(i);
  return diff === 0;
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
    const message = error instanceof Error ? error.message : String(error);
    const isExpiredCallback =
      Boolean(update.callback_query) &&
      message.includes("answerCallbackQuery") &&
      (message.includes("query is too old") || message.includes("query ID is invalid"));

    if (isExpiredCallback) {
      console.warn("Ignoring expired Telegram callback query", { updateId: update.update_id });
      return;
    }

    await env.DB.prepare("DELETE FROM webhook_updates WHERE update_id=?")
      .bind(update.update_id).run();
    throw error;
  }
}

export default {
  async scheduled(_controller: ScheduledController, env: Env, executionCtx: ExecutionContext): Promise<void> {
    executionCtx.waitUntil(runTonAuto(env).catch(error => console.error("Scheduled TON auto-exchange failed", error)));
  },
  async fetch(request: Request, env: Env, executionCtx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/app" || url.pathname.startsWith("/api/wallet") || ["/api/deposit", "/api/deposit-stars", "/api/withdraw", "/api/withdrawals", "/api/address-book", "/api/address-book/save", "/api/address-book/delete", "/api/check"].includes(url.pathname)) {
      return handleWalletAppRequest(request, env);
    }

    if (url.pathname === "/health" && request.method === "GET") {
      const checks: Record<string, unknown> = {
        service: "telegram-chat-manager",
        mode: "webhook",
        diagnosticVersion: "13f098c2",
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
        const lastEvent = await env.DB.prepare(
          "SELECT update_id, update_type, status, error_message, created_at FROM webhook_events ORDER BY id DESC LIMIT 1"
        ).first();
        checks.lastWebhookEvent = lastEvent ?? null;
        checks.lastWebhookError = lastEvent && (lastEvent as {status?:string}).status === "error" ? lastEvent : null;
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
        { command: "premium", description: "Купить полный доступ навсегда за 50 Stars" },
        { command: "invoice", description: "Создать криптоссылку на оплату" },
        { command: "template_delete", description: "Удалить шаблон команды" },
        { command: "wallet", description: "Мой внутренний баланс" },
        { command: "withdraw", description: "Вывести USDT в сети TON" },
        { command: "withdrawals", description: "Статус моих выплат" },
        { command: "deposit", description: "Пополнить баланс через Telegram Stars" },
        { command: "depositstars", description: "Пополнить баланс криптокошелька Stars" },
        { command: "exchange", description: "Обменять Stars на криптовалюту" },
        { command: "myexchanges", description: "Мои заявки на обмен" },
        { command: "sendcheck", description: "Создать внутренний крипточек" },
        { command: "redeem", description: "Получить крипточек на баланс" },
        { command: "cancelcheck", description: "Отменить свой крипточек" }
      ];
      const adminCommands = [
        ...userCommands,
        { command: "check", description: "Создать крипточек из баланса" },
        { command: "balance", description: "Показать баланс Crypto Pay" },
        { command: "walletusers", description: "Статистика внутренних балансов" },
        { command: "fees", description: "Накопленные комиссии бота" },
        { command: "starrate", description: "Курс Stars для пополнения баланса" },
        { command: "depositmarkup", description: "Наценка бота при пополнении Stars" },
        { command: "exchangeorders", description: "Заявки на обмен Stars" },
        { command: "exchangecomplete", description: "Завершить заявку на обмен" },
        { command: "exchangemarkup", description: "Настроить маржу обмена" },
        { command: "xrocketstatus", description: "Проверить подключение xRocket Testnet" },
        { command: "tonauto", description: "Автоматический обмен входящих TON на USDT" }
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

    if (url.pathname === "/crypto-pay/webhook" && request.method === "POST") {
      if (!env.CRYPTO_PAY_TOKEN) return json({ error: "Crypto Pay is not configured" }, 503);
      const body = await request.text();
      const valid = await verifyCryptoPaySignature(body, request.headers.get("crypto-pay-api-signature"), env.CRYPTO_PAY_TOKEN);
      if (!valid) return json({ error: "Invalid signature" }, 401);
      try {
        const update = JSON.parse(body) as {
          update_type?: string;
          payload?: { invoice_id?: number; status?: string; asset?: string; amount?: string; paid_asset?: string; paid_amount?: string };
        };
        const invoice = update.payload;
        if (update.update_type !== "invoice_paid" || invoice?.status !== "paid" || !Number.isInteger(invoice.invoice_id)) {
          return json({ ok: true, ignored: true });
        }
        const paidAsset = invoice.paid_asset || invoice.asset;
        const paidAmount = invoice.paid_amount || invoice.amount;
        if (!paidAsset || !paidAmount || !/^\d+(?:\\.\d+)?$/.test(paidAmount)) {
          return json({ error: "Invalid paid invoice payload" }, 400);
        }
        const invoiceId = invoice.invoice_id as number;
        await env.DB.batch([
          env.DB.prepare("UPDATE crypto_deposits SET status='paid',paid_asset=?,paid_amount=?,paid_at=CURRENT_TIMESTAMP WHERE invoice_id=? AND status='pending'")
            .bind(paidAsset, paidAmount, invoiceId),
          env.DB.prepare("INSERT INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT user_id,?,?,'deposit',CAST(invoice_id AS TEXT) FROM crypto_deposits WHERE invoice_id=? AND status='paid' AND paid_at=CURRENT_TIMESTAMP AND changes()=1")
            .bind(paidAsset, paidAmount, invoiceId),
          env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='deposit' AND reference_id=? AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP")
            .bind(String(invoiceId))
        ]);
        return json({ ok: true });
      } catch (error) {
        console.error("Crypto Pay webhook processing failed", error);
        return json({ error: "Webhook processing failed" }, 500);
      }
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
