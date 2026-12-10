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
    headers: { "Content-Type": "application/json; charset=utf-8" }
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
      return json({ ok: true, service: "telegram-chat-manager", mode: "webhook" });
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
