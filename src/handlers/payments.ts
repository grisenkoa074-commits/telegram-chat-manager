import type { Bot } from "grammy";
import { InlineKeyboard } from "grammy";
import type { AppContext } from "../types";

const PREMIUM_STARS = 50;
const PREMIUM_PAYLOAD = (userId:number) => `premium:${userId}:${crypto.randomUUID()}`;

export function registerPaymentHandlers(bot: Bot): void {
  bot.command("premium", async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (ctx.chat?.type !== "private" || !ctx.from) return;
    const existing = await ctx.env.DB.prepare("SELECT 1 FROM premium_access WHERE user_id=?").bind(ctx.from.id).first();
    if (existing || String(ctx.from.id) === ctx.env.ADMIN_ID) {
      await ctx.reply("⭐ Полный доступ уже активирован навсегда.");
      return;
    }
    await ctx.api.sendInvoice(ctx.chat.id, "Полный доступ навсегда", "ИИ-менеджер, мониторинг изменений и удалённых сообщений и дополнительные функции без ежемесячной оплаты.", PREMIUM_PAYLOAD(ctx.from.id), "XTR", [{label:"Полный доступ навсегда",amount:PREMIUM_STARS}], {provider_token:""});
  });

  bot.callbackQuery("premium:buy", async rawCtx => {
    const ctx=rawCtx as AppContext;
    await ctx.answerCallbackQuery();
    if(ctx.chat?.type!=="private"||!ctx.from)return;
    const existing=await ctx.env.DB.prepare("SELECT 1 FROM premium_access WHERE user_id=?").bind(ctx.from.id).first();
    if(existing||String(ctx.from.id)===ctx.env.ADMIN_ID){await ctx.reply("⭐ Полный доступ уже активирован навсегда.");return;}
    await ctx.api.sendInvoice(ctx.chat.id,"Полный доступ навсегда","ИИ-менеджер, мониторинг изменений и удалённых сообщений и дополнительные функции без ежемесячной оплаты.",PREMIUM_PAYLOAD(ctx.from.id),"XTR",[{label:"Полный доступ навсегда",amount:PREMIUM_STARS}],{provider_token:""});
  });

  bot.on("pre_checkout_query", async rawCtx => {
    const ctx = rawCtx as AppContext;
    const query = ctx.preCheckoutQuery;
    if (!query) return;
    const match = /^premium:(\d+):[0-9a-f-]{36}$/i.exec(query.invoice_payload);
    const valid = Boolean(match && Number(match[1])===query.from.id && query.currency==="XTR" && query.total_amount===PREMIUM_STARS);
    if (!valid) { await ctx.answerPreCheckoutQuery(false,"Счёт недействителен. Открой меню и создай новый."); return; }
    await ctx.answerPreCheckoutQuery(true);
  });

  bot.on("message:successful_payment", async rawCtx => {
    const ctx = rawCtx as AppContext;
    const payment = ctx.message?.successful_payment;
    if (!payment || !ctx.from) return;
    const match = /^premium:(\d+):[0-9a-f-]{36}$/i.exec(payment.invoice_payload);
    if (!match || Number(match[1])!==ctx.from.id || payment.currency!=="XTR" || payment.total_amount!==PREMIUM_STARS) {
      console.error("Unexpected Stars payment", {userId:ctx.from.id,currency:payment.currency,amount:payment.total_amount,payload:payment.invoice_payload});
      return;
    }
    const result = await ctx.env.DB.prepare("INSERT OR IGNORE INTO stars_payments(telegram_payment_charge_id,user_id,amount,currency,payload) VALUES(?,?,?,?,?)")
      .bind(payment.telegram_payment_charge_id,ctx.from.id,payment.total_amount,payment.currency,payment.invoice_payload).run();
    await ctx.env.DB.prepare("INSERT INTO premium_access(user_id,telegram_payment_charge_id) SELECT ?,? WHERE EXISTS(SELECT 1 FROM stars_payments WHERE telegram_payment_charge_id=? AND user_id=?) ON CONFLICT(user_id) DO NOTHING")
      .bind(ctx.from.id,payment.telegram_payment_charge_id,payment.telegram_payment_charge_id,ctx.from.id).run();
    await ctx.reply(result.meta.changes===1 ? "🎉 Оплата прошла! Полный доступ активирован навсегда. Спасибо!" : "⭐ Платёж уже учтён. Полный доступ доступен в меню.");
    try {
      await ctx.api.sendMessage(Number(ctx.env.ADMIN_ID),["⭐ ПОКУПКА ПОЛНОГО ДОСТУПА",`Сумма: ${payment.total_amount} Stars`,`Пользователь: ${ctx.from.first_name} ${ctx.from.username ? "@"+ctx.from.username : ""}`,`Telegram ID: ${ctx.from.id}`,`Charge ID: ${payment.telegram_payment_charge_id}`].join("\n"));
    } catch(error) { console.error("Could not notify about Stars purchase",error); }
  });
}
