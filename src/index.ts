import { Bot } from "grammy";
import type { Update } from "grammy/types";
import type { AppContext, Env } from "./types";
import { registerBusinessHandlers } from "./handlers/business";
import { registerAdminHandlers } from "./handlers/admin";

function createBot(env: Env, executionCtx: ExecutionContext): Bot<AppContext> {
  const bot = new Bot<AppContext>(env.BOT_TOKEN);
  // Bind request-scoped Worker context to this Bot instance; no mutable global state.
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

export default {
  async fetch(request: Request, env: Env, executionCtx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "telegram-chat-manager" });
    }

    if (url.pathname === "/setWebhook") {
      if (request.method !== "POST") return json({ error: "POST required" }, 405);
      if (!env.WEBHOOK_SECRET || request.headers.get("Authorization") !== `Bearer ${env.WEBHOOK_SECRET}`) {
        return json({ error: "Unauthorized" }, 401);
      }
      if (!env.BOT_TOKEN) return json({ error: "BOT_TOKEN is not configured" }, 500);
      const bot = new Bot(env.BOT_TOKEN);
      const publicUrl = (env.PUBLIC_URL || url.origin).replace(/\/+$/, "");
      try {
        await bot.api.setWebhook(`${publicUrl}/webhook`, {
          secret_token: env.WEBHOOK_SECRET,
          allowed_updates: [
            "message", "callback_query", "business_connection",
            "business_message", "edited_business_message", "deleted_business_messages"
          ],
          drop_pending_updates: false
        });
        return json({ ok: true, webhook: `${publicUrl}/webhook` });
      } catch (error) {
        console.error("setWebhook failed", error);
        return json({ error: "Telegram setWebhook failed", details: String(error) }, 502);
      }
    }

    if (url.pathname !== "/webhook") return json({ error: "Not found" }, 404);
    if (request.method !== "POST") return json({ error: "POST required" }, 405);
    if (!env.BOT_TOKEN || !env.WEBHOOK_SECRET) return json({ error: "Worker secrets are incomplete" }, 500);

    const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (suppliedSecret !== env.WEBHOOK_SECRET) return json({ error: "Unauthorized" }, 401);

    let update: Update;
    try {
      update = await request.json() as Update;
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    if (!Number.isInteger(update.update_id)) return json({ error: "Invalid Telegram update" }, 400);

    // D1 deduplication prevents Telegram retries from triggering duplicate replies.
    const claimed = await env.DB.prepare(
      "INSERT OR IGNORE INTO webhook_updates(update_id) VALUES (?)"
    ).bind(update.update_id).run();
    if (claimed.meta.changes !== 1) return new Response("OK", { status: 200 });

    const bot = createBot(env, executionCtx);
    try {
      // Handlers persist the update first and schedule slow LLM work with waitUntil().
      await bot.handleUpdate(update);
      return new Response("OK", { status: 200 });
    } catch (error) {
      console.error("Update processing failed; releasing dedupe claim for Telegram retry", error);
      await env.DB.prepare("DELETE FROM webhook_updates WHERE update_id=?").bind(update.update_id).run();
      return json({ error: "Update processing failed" }, 500);
    }
  }
};
