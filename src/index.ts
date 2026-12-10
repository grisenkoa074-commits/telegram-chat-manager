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
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "telegram-chat-manager", mode: "scheduled-polling" });
    }
    return json({ error: "Not found" }, 404);
  },

  async scheduled(_controller: ScheduledController, env: Env, executionCtx: ExecutionContext): Promise<void> {
    if (!env.BOT_TOKEN) throw new Error("BOT_TOKEN is not configured");

    const bot = createBot(env, executionCtx);

    // Polling and webhooks cannot be active simultaneously. Keep webhook disabled.
    await bot.api.deleteWebhook({ drop_pending_updates: false });

    const latest = await env.DB.prepare(
      "SELECT MAX(update_id) AS max_id FROM webhook_updates"
    ).first<{ max_id: number | null }>();
    const offset = (latest?.max_id ?? -1) + 1;

    const updates = await bot.api.getUpdates({
      offset,
      timeout: 0,
      allowed_updates: [...ALLOWED_UPDATES]
    });

    for (const update of updates) {
      await processUpdate(bot, env, update);
    }
  }
};
