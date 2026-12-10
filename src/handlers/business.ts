import type { Bot } from "grammy";
import type { AppContext } from "../types";
import { findTemplate, getConnection, getHistory, getMessage, getSettings, hasPremiumAccess, isAuthorizedUser, isPaused, saveConnection, saveLead, saveMessage, setPaused, updateMessageText, deletedMessages } from "../db/queries";
import { generateReply } from "../services/ai";
import { isWorkingTime } from "../services/schedule";

function textOf(message: Record<string, any>): string {
  if (message.contact) {
    const c = message.contact as { phone_number?: string; first_name?: string; last_name?: string; user_id?: number };
    return `Контакт клиента: ${[c.first_name,c.last_name].filter(Boolean).join(" ")}; телефон: ${c.phone_number ?? "не указан"}; Telegram ID: ${c.user_id ?? "не указан"}`;
  }
  return String(message.text ?? message.caption ?? "");
}

function mediaOf(message: Record<string, any>): { type: string; file_id: string } | null {
  if (Array.isArray(message.photo) && message.photo.length) {
    return { type: "photo", file_id: String(message.photo[message.photo.length - 1].file_id) };
  }
  if (message.document?.file_id) return { type: "document", file_id: String(message.document.file_id) };
  return null;
}

async function notifyOwner(ctx: AppContext, ownerChatId: number, text: string): Promise<void> {
  try { await ctx.api.sendMessage(ownerChatId, text); }
  catch (error) { console.error("Owner notification failed", error); }
}

async function forwardLead(ctx: AppContext, ownerId: number, connectionId: string, chatId: number, name: string, username: string, summary: string): Promise<void> {
  const settings = await getSettings(ctx.env, ownerId);
  const target = settings.leads_chat_id || (String(ownerId) === ctx.env.ADMIN_ID ? ctx.env.LEADS_CHAT_ID : undefined);
  if (!target) {
    await notifyOwner(ctx, ownerId, "Лид обнаружен, но чат заявок не настроен. Заполни его в /settings.");
    return;
  }
  await saveLead(ctx.env, connectionId, chatId, name, username, summary);
  const link = username ? `https://t.me/${username}` : `tg://user?id=${chatId}`;
  const card = [
    "🟢 НОВАЯ ЗАЯВКА",
    `Клиент: ${name || "Не указано"}`,
    `Username: ${username ? "@" + username : "нет"}`,
    `Telegram ID: ${chatId}`,
    `Профиль: ${link}`,
    "",
    "Сводка:",
    summary || "Нет сводки"
  ].join("\n");
  try { await ctx.api.sendMessage(Number(target), card, { link_preview_options: { is_disabled: true } }); }
  catch (error) { console.error("Lead forwarding failed", error); }
}

async function runAi(ctx: AppContext, ownerId: number, connectionId: string, chatId: number, ownerChatId: number, customerName: string, username: string, latestText: string): Promise<void> {
  try {
    await ctx.api.raw.sendChatAction({
      chat_id: chatId, action: "typing", business_connection_id: connectionId
    });
    const settings = await getSettings(ctx.env, ownerId);
    const history = await getHistory(ctx.env, connectionId, chatId);
    const result = await generateReply(ctx.env, settings, history, latestText);
    if (!result.reply.trim()) return;

    const sent = await ctx.api.raw.sendMessage({
      chat_id: chatId, text: result.reply, business_connection_id: connectionId
    });
    await saveMessage(ctx.env, {
      connectionId, chatId, messageId: sent.message_id, direction: "out",
      text: result.reply, senderName: "AI manager"
    });

    if (result.isLead) {
      await forwardLead(ctx, ownerId, connectionId, chatId, customerName, username, result.leadSummary);
    }
  } catch (error) {
    console.error("AI processing failed", error);
    await notifyOwner(ctx, ownerChatId, `Не удалось обработать сообщение клиента ${chatId}: ${String(error).slice(0, 700)}`);
  }
}

export function registerBusinessHandlers(bot: Bot): void {
  bot.on("business_connection", async rawCtx => {
    const ctx = rawCtx as AppContext;
    const c = ctx.update.business_connection;
    if (!c) return;
    await saveConnection(ctx.env, {
      id: c.id, ownerId: c.user.id, userChatId: c.user_chat_id,
      enabled: c.is_enabled, rights: c.rights
    });
    const status = c.is_enabled ? "подключён" : "отключён";
    const premium = await hasPremiumAccess(ctx.env,c.user.id);
    await notifyOwner(ctx, c.user_chat_id, premium
      ? `Telegram Business ${status}. Полный доступ активирован.`
      : `Telegram Business ${status}. ИИ-менеджер и мониторинг удалённых/изменённых сообщений доступны после разовой оплаты 50 ⭐. Напиши боту /premium.`);
  });

  bot.on("business_message", async rawCtx => {
    const ctx = rawCtx as AppContext;
    const message = ctx.update.business_message;
    if (!message) return;
    const connectionId = message.business_connection_id;
    if (!connectionId || !message.chat || message.chat.type !== "private") return;

    const connection = await getConnection(ctx.env, connectionId);
    if (!connection?.is_enabled || !await isAuthorizedUser(ctx.env, connection.owner_user_id)) return;

    const incomingText = textOf(message as unknown as Record<string, any>);
    const sender = message.from;
    const isOwner = sender?.id === connection.owner_user_id;

    if (!isOwner && sender?.is_bot) return;

    if (isOwner) {
      const command = incomingText.trim();
      if (command === "/stop_ai") {
        await setPaused(ctx.env, connectionId, message.chat.id, true);
        await notifyOwner(ctx, connection.user_chat_id, "ИИ поставлен на паузу для этого чата.");
        return;
      }
      if (command === "/start_ai") {
        await setPaused(ctx.env, connectionId, message.chat.id, false);
        await notifyOwner(ctx, connection.user_chat_id, "ИИ снова включён для этого чата.");
        return;
      }
      if (command === "/ai_status") {
        try { await ctx.api.raw.deleteBusinessMessages({ business_connection_id: connectionId, message_ids: [message.message_id] }); }
        catch (error) { console.warn("Could not hide AI status command from customer chat", error); }
        const settings = await getSettings(ctx.env, connection.owner_user_id);
        const premium = await hasPremiumAccess(ctx.env, connection.owner_user_id);
        const paused = await isPaused(ctx.env, connectionId, message.chat.id);
        const working = isWorkingTime(new Date(), {
          start: settings.work_start, end: settings.work_end, timezone: settings.timezone
        });
        const status = [
          "🤖 ДИАГНОСТИКА ИИ В ЭТОМ ЧАТЕ",
          `Business-подключение: ${connection.is_enabled ? "активно" : "отключено"}`,
          `Глобальный ИИ: ${settings.ai_enabled ? "включён" : "выключен"}`,
          `Пауза чата: ${paused ? "включена" : "нет"}`,
          `Premium: ${premium ? "активен" : "не активирован"}`,
          `OpenAI API key: ${ctx.env.OPENAI_API_KEY ? "настроен" : "НЕ НАСТРОЕН"}`,
          `Модель: ${ctx.env.OPENAI_MODEL || "gpt-4o-mini"}`,
          `Рабочее время: ${working ? "сейчас" : "сейчас вне графика"} (${settings.work_start}–${settings.work_end}, ${settings.timezone})`,
          `Режим вне графика: ${settings.schedule_mode === "ai" ? "ИИ отвечает" : "автоответ вместо ИИ"}`,
          "",
          "Для снятия паузы: /start_ai. Для паузы: /stop_ai."
        ].join(String.fromCharCode(10));
        await notifyOwner(ctx, connection.user_chat_id, status);
        return;
      }
      if (command === "/lead") {
        const history = await getHistory(ctx.env, connectionId, message.chat.id);
        const summary = history.map(m => `${m.direction === "in" ? "Клиент" : "Менеджер"}: ${m.text}`).join("\n").slice(-2500);
        await forwardLead(ctx, connection.owner_user_id, connectionId, message.chat.id, message.chat.first_name ?? "Клиент", message.chat.username ?? "", summary);
        return;
      }
      if (command.startsWith("!") || (command.startsWith("/") && !["/stop_ai", "/start_ai", "/lead"].includes(command.split(/\s/)[0]))) {
        const template = await findTemplate(ctx.env, connection.owner_user_id, command.split(/\s/)[0]);
        if (template) {
          try {
            await ctx.api.raw.deleteBusinessMessages({ business_connection_id: connectionId, message_ids: [message.message_id] });
          } catch (error) {
            console.warn("Could not delete owner's template command (check business delete rights)", error);
          }
          if (template.media_type === "photo" && template.file_id) {
            await ctx.api.raw.sendPhoto({ chat_id: message.chat.id, photo: template.file_id, caption: template.text, business_connection_id: connectionId });
          } else if (template.media_type === "document" && template.file_id) {
            await ctx.api.raw.sendDocument({ chat_id: message.chat.id, document: template.file_id, caption: template.text, business_connection_id: connectionId });
          } else {
            await ctx.api.raw.sendMessage({ chat_id: message.chat.id, text: template.text, business_connection_id: connectionId });
          }
          return;
        }
      }
      const ownerMedia = mediaOf(message as unknown as Record<string, any>);
      if (incomingText || ownerMedia) {
        await saveMessage(ctx.env, {
          connectionId, chatId: message.chat.id, messageId: message.message_id,
          senderId: sender?.id, senderName: sender?.first_name, username: sender?.username,
          direction: "out", text: incomingText || "[медиа от владельца]", media: ownerMedia
        });
      }
      return;
    }

    const media = mediaOf(message as unknown as Record<string, any>);
    await saveMessage(ctx.env, {
      connectionId, chatId: message.chat.id, messageId: message.message_id,
      senderId: sender?.id, senderName: sender?.first_name, username: sender?.username,
      direction: "in", text: incomingText, media
    });

    if (!await hasPremiumAccess(ctx.env,connection.owner_user_id)) return;
    const settings = await getSettings(ctx.env, connection.owner_user_id);
    if (!settings.ai_enabled || await isPaused(ctx.env, connectionId, message.chat.id)) return;

    const working = isWorkingTime(new Date(), {
      start: settings.work_start, end: settings.work_end, timezone: settings.timezone
    });
    if (!working && settings.schedule_mode === "away") {
      const prior = await ctx.env.DB.prepare(`
        SELECT message_id FROM messages WHERE business_connection_id=? AND chat_id=? AND direction='out'
          AND text=? AND created_at >= datetime('now','-12 hours') LIMIT 1
      `).bind(connectionId,message.chat.id,settings.away_message).first();
      if (!prior) {
        const sent = await ctx.api.raw.sendMessage({
          chat_id: message.chat.id, text: settings.away_message, business_connection_id: connectionId
        });
        await saveMessage(ctx.env, {
          connectionId, chatId: message.chat.id, messageId: sent.message_id,
          direction: "out", text: settings.away_message, senderName: "Auto reply"
        });
      }
      return;
    }

    const customerName = [sender?.first_name, sender?.last_name].filter(Boolean).join(" ") || "Клиент";
    ctx.executionCtx.waitUntil(runAi(
      ctx, connection.owner_user_id, connectionId, message.chat.id, connection.user_chat_id,
      customerName, sender?.username ?? "", incomingText || "[медиа-сообщение]"
    ));
  });

  bot.on("edited_business_message", async rawCtx => {
    const ctx = rawCtx as AppContext;
    const message = ctx.update.edited_business_message;
    if (!message) return;
    const connectionId = message.business_connection_id;
    if (!connectionId) return;
    const connection = await getConnection(ctx.env, connectionId);
    if (!connection || !await isAuthorizedUser(ctx.env, connection.owner_user_id)) return;
    const old = await getMessage(ctx.env, connectionId, message.chat.id, message.message_id);
    const nextText = textOf(message as unknown as Record<string, any>);
    if (old) {
      await updateMessageText(ctx.env, connectionId, message.chat.id, message.message_id, nextText);
    } else {
      await saveMessage(ctx.env, {
        connectionId, chatId: message.chat.id, messageId: message.message_id,
        senderId: message.from?.id, senderName: message.from?.first_name,
        username: message.from?.username, direction: "in", text: nextText,
        media: mediaOf(message as unknown as Record<string, any>)
      });
    }
    const premium = await hasPremiumAccess(ctx.env,connection.owner_user_id);
    const settings = await getSettings(ctx.env, connection.owner_user_id);
    if (premium && settings.notify_edits && old) {
      const who = old.sender_name || old.username || `ID ${old.sender_id ?? "?"}`;
      await notifyOwner(ctx, connection.user_chat_id,
        `Пользователь ${who} изменил сообщение.\nБыло: ${old.text || "[медиа]"}\nСтало: ${nextText || "[медиа]"}`);
    }
  });

  bot.on("deleted_business_messages", async rawCtx => {
    const ctx = rawCtx as AppContext;
    const deleted = ctx.update.deleted_business_messages;
    if (!deleted) return;
    const connection = await getConnection(ctx.env, deleted.business_connection_id);
    if (!connection) return;
    if (!await hasPremiumAccess(ctx.env,connection.owner_user_id)) return;
    const rows = await deletedMessages(ctx.env, deleted.business_connection_id, deleted.chat.id, deleted.message_ids);
    const settings = await getSettings(ctx.env, connection.owner_user_id);
    if (!settings.notify_deletes || !rows.length) return;
    const body = rows.map(m =>
      `#${m.message_id} — ${m.sender_name || m.username || "Пользователь"}: ${m.text || "[медиа без текста]"}`
    ).join("\n");
    await notifyOwner(ctx, connection.user_chat_id, `🗑 Удалённые сообщения в чате ${deleted.chat.id}:\n${body}`);
  });
}
