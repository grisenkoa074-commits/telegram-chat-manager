import { Bot, InlineKeyboard } from "grammy";
import type { AppContext } from "../types";
import {
  deleteTemplate, getAdminState, getSettings, inviteUser, isAuthorizedUser,
  listAuthorizedUsers, listTemplates, revokeUser, setAdminState, setSetting, upsertTemplate
} from "../db/queries";

function isRoot(ctx: AppContext): boolean {
  return Boolean(ctx.from && String(ctx.from.id) === ctx.env.ADMIN_ID);
}

async function canUseBot(ctx: AppContext): Promise<boolean> {
  return Boolean(ctx.from && await isAuthorizedUser(ctx.env, ctx.from.id));
}

function menu() {
  return new InlineKeyboard()
    .webApp("👛 Открыть кошелёк", "https://telegram-chat-manager-bot.grisenkoa074.workers.dev/app").row()
    .text("🤖 ИИ: вкл/выкл", "toggle:ai").row()
    .text("✍️ Системный промпт", "input:prompt").row()
    .text("🕘 Рабочие часы", "input:hours")
    .text("🌍 Часовой пояс", "input:timezone").row()
    .text("🌙 Автоответ", "input:away")
    .text("Режим вне графика", "toggle:schedule").row()
    .text("➕ Добавить шаблон", "input:template")
    .text("📋 Список шаблонов", "templates:list").row()
    .text("📝 Уведомления", "toggle:notifications").row()
    .text("🎯 Чат заявок", "input:leads").row()
    .text("🔄 Обновить", "menu");
}

async function showMenu(ctx: AppContext): Promise<void> {
  const s = await getSettings(ctx.env, ctx.from!.id);
  const text = [
    "⚙️ ПАНЕЛЬ УПРАВЛЕНИЯ",
    "",
    `ИИ-менеджер: ${s.ai_enabled ? "ВКЛ" : "ВЫКЛ"}`,
    `График: ${s.work_start}–${s.work_end} (${s.timezone})`,
    `Вне графика: ${s.schedule_mode === "away" ? "автоответ" : "ИИ-менеджер"}`,
    `Уведомления об изменениях: ${s.notify_edits ? "ВКЛ" : "ВЫКЛ"}`,
    `Уведомления об удалениях: ${s.notify_deletes ? "ВКЛ" : "ВЫКЛ"}`,
    `Чат заявок: ${s.leads_chat_id || "не задан"}`
  ];
  text.push(
    "",
    "📚 ДОСТУПНЫЕ КОМАНДЫ",
    "/start — открыть главное меню",
    "/settings — настройки бота",
    "/payzv СУММА [описание] — счёт в Stars",
    "/invoice ВАЛЮТА СУММА [описание] — криптоссылка",
    "/template_delete !команда — удалить шаблон",
    "",
    "💬 КОМАНДЫ В BUSINESS-ЧАТЕ",
    "/stop_ai — поставить ИИ на паузу в этом чате",
    "/start_ai — снова включить ИИ",
    "/lead — отправить историю чата в чат заявок",
    "!название — отправить сохранённый шаблон"
  );
  if (isRoot(ctx)) text.push(
    "",
    "👑 КОМАНДЫ АДМИНИСТРАТОРА",
    "/invite TELEGRAM_ID — пригласить пользователя",
    "/users — список приглашённых",
    "/revoke TELEGRAM_ID — закрыть доступ",
    "/check ВАЛЮТА СУММА — создать крипточек",
    "/balance — баланс Crypto Pay",
    "/walletusers — число записей внутренних балансов"
  );
  const body = text.join("\n");
  if (ctx.callbackQuery) await ctx.editMessageText(body, { reply_markup: menu() });
  else await ctx.reply(body, { reply_markup: menu() });
}

export function registerAdminHandlers(bot: Bot): void {
  bot.command(["start", "settings"], async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (ctx.chat?.type !== "private" || !ctx.from) return;
    if (!await canUseBot(ctx)) {
      await ctx.reply(`Доступ закрыт. Твой Telegram ID: ${ctx.from.id}\nПопроси владельца сервиса пригласить тебя командой /invite ${ctx.from.id}.`);
      return;
    }
    await setAdminState(ctx.env, ctx.from.id, null);
    await showMenu(ctx);
  });

  bot.command("invite", async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (!isRoot(ctx)) return;
    const value = (typeof ctx.match === "string" ? ctx.match : "").trim().split(/\s/)[0] ?? "";
    if (!/^\d{5,15}$/.test(value)) {
      await ctx.reply("Использование: /invite TELEGRAM_ID");
      return;
    }
    const userId = Number(value);
    if (String(userId) === ctx.env.ADMIN_ID) {
      await ctx.reply("Ты уже владелец сервиса.");
      return;
    }
    await inviteUser(ctx.env, userId, ctx.from!.id);
    await ctx.reply(`Пользователь ${userId} приглашён. Пусть откроет бота и отправит /start.`);
  });

  bot.command("users", async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (!isRoot(ctx)) return;
    const users = await listAuthorizedUsers(ctx.env);
    await ctx.reply(users.length
      ? "👥 Активные приглашения:\n" + users.map(u => `• ${u.telegram_user_id} (пригласил ${u.invited_by})`).join("\n")
      : "Пока нет приглашённых пользователей.");
  });

  bot.command("revoke", async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (!isRoot(ctx)) return;
    const value = (typeof ctx.match === "string" ? ctx.match : "").trim().split(/\s/)[0] ?? "";
    if (!/^\d{5,15}$/.test(value)) {
      await ctx.reply("Использование: /revoke TELEGRAM_ID");
      return;
    }
    const userId = Number(value);
    if (String(userId) === ctx.env.ADMIN_ID) {
      await ctx.reply("Нельзя отозвать доступ владельца.");
      return;
    }
    const changed = await revokeUser(ctx.env, userId);
    await ctx.reply(changed ? `Доступ пользователя ${userId} отозван.` : "Активное приглашение не найдено.");
  });

  bot.callbackQuery(/^.+$/, async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (!await canUseBot(ctx)) { await ctx.answerCallbackQuery({ text: "Нет доступа" }); return; }
    if (!ctx.callbackQuery) return;
    const data = ctx.callbackQuery.data ?? "";
    await ctx.answerCallbackQuery();
    const ownerId = ctx.from!.id;
    if (data === "menu") { await showMenu(ctx); return; }

    if (data === "toggle:ai") {
      const s = await getSettings(ctx.env, ownerId);
      await setSetting(ctx.env, ownerId, "ai_enabled", String(!s.ai_enabled));
      await showMenu(ctx); return;
    }
    if (data === "toggle:schedule") {
      const s = await getSettings(ctx.env, ownerId);
      await setSetting(ctx.env, ownerId, "schedule_mode", s.schedule_mode === "away" ? "ai" : "away");
      await showMenu(ctx); return;
    }
    if (data === "toggle:notifications") {
      const s = await getSettings(ctx.env, ownerId);
      const next = !(s.notify_edits && s.notify_deletes);
      await setSetting(ctx.env, ownerId, "notify_edits", String(next));
      await setSetting(ctx.env, ownerId, "notify_deletes", String(next));
      await showMenu(ctx); return;
    }
    if (data === "templates:list") {
      const templates = await listTemplates(ctx.env, ownerId);
      await ctx.reply(templates.length ? templates.map(t => `${t.command} — ${t.text.slice(0,100)}`).join("\n") : "Шаблонов пока нет.");
      await ctx.reply("Для удаления отправь /template_delete !команда");
      return;
    }

    const prompts: Record<string, {state:string;message:string}> = {
      "input:prompt": {state:"prompt",message:"Отправь новый системный промпт."},
      "input:hours": {state:"hours",message:"Отправь часы в формате 09:00-19:00."},
      "input:timezone": {state:"timezone",message:"Отправь IANA timezone, например Europe/Berlin."},
      "input:away": {state:"away",message:"Отправь текст автоответа."},
      "input:leads": {state:"leads",message:"Отправь ID группы менеджеров (например -1001234567890)."},
      "input:template": {state:"template_command",message:"Отправь команду шаблона, например !оплата. Следующим сообщением отправь текст или фото/документ с подписью."}
    };
    const selected = prompts[data];
    if (selected) {
      await setAdminState(ctx.env, ownerId, selected.state);
      await ctx.reply(selected.message);
    }
  });

  bot.command("template_delete", async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (!await canUseBot(ctx)) return;
    const command = (typeof ctx.match === "string" ? ctx.match : "").trim().split(/\s/)[0] ?? "";
    if (!/^[!\/][\p{L}\p{N}_-]{1,32}$/u.test(command)) {
      await ctx.reply("Использование: /template_delete !оплата"); return;
    }
    await deleteTemplate(ctx.env, ctx.from!.id, command);
    await ctx.reply(`Шаблон ${command} удалён.`);
  });

  bot.on("message", async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (!ctx.from || ctx.chat?.type !== "private" || !ctx.message || !await canUseBot(ctx)) return;
    const ownerId = ctx.from.id;
    const state = await getAdminState(ctx.env, ownerId);
    if (!state) return;
    const message = ctx.message;
    const text = message.text ?? message.caption ?? "";

    try {
      switch (state.state) {
        case "prompt":
          if (!text.trim()) throw new Error("Промпт не должен быть пустым.");
          await setSetting(ctx.env, ownerId, "system_prompt", text.slice(0,12000));
          break;
        case "hours": {
          const match = /^(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})$/.exec(text.trim());
          if (!match) throw new Error("Нужен формат 09:00-19:00.");
          await setSetting(ctx.env, ownerId, "work_start", match[1]);
          await setSetting(ctx.env, ownerId, "work_end", match[2]);
          break;
        }
        case "timezone":
          new Intl.DateTimeFormat("en-US", {timeZone:text.trim()});
          await setSetting(ctx.env, ownerId, "timezone", text.trim());
          break;
        case "away":
          if (!text.trim()) throw new Error("Текст не должен быть пустым.");
          await setSetting(ctx.env, ownerId, "away_message", text.slice(0,4000));
          break;
        case "leads":
          if (!/^-?\d+$/.test(text.trim())) throw new Error("ID должен быть числом.");
          await setSetting(ctx.env, ownerId, "leads_chat_id", text.trim());
          break;
        case "template_command":
          if (!/^[!\/][\p{L}\p{N}_-]{1,32}$/u.test(text.trim())) throw new Error("Команда должна выглядеть как !оплата или /info.");
          await setAdminState(ctx.env, ownerId, "template_content", text.trim());
          await ctx.reply("Теперь отправь текст или медиа с подписью для шаблона.");
          return;
        case "template_content": {
          const command = state.payload;
          const photo = message.photo?.at(-1)?.file_id;
          const document = message.document?.file_id;
          const type = photo ? "photo" : document ? "document" : undefined;
          const fileId = photo ?? document;
          if (!text.trim() && !fileId) throw new Error("Отправь текст, фото или документ.");
          await upsertTemplate(ctx.env, ownerId, command, text, type, fileId);
          break;
        }
        default:
          throw new Error("Неизвестный шаг. Открой /settings заново.");
      }
      await setAdminState(ctx.env, ownerId, null);
      await ctx.reply("Сохранено.", { reply_markup: menu() });
    } catch (error) {
      await ctx.reply(`Не удалось сохранить: ${String(error)}\nПопробуй ещё раз или отправь /settings.`);
    }
  });
}
