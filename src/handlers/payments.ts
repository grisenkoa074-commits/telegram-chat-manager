import type { Bot } from "grammy";
import type { AppContext } from "../types";

const MAX_DESCRIPTION_LENGTH = 255;

function parsePayload(payload: string): { userId: number; amount: number } | null {
  const match = /^payzv:(\d+):(\d+):[0-9a-f-]{36}$/i.exec(payload);
  if (!match) return null;
  const userId = Number(match[1]);
  const amount = Number(match[2]);
  if (!Number.isSafeInteger(userId) || !Number.isSafeInteger(amount) || amount < 1) return null;
  return { userId, amount };
}

export function registerPaymentHandlers(bot: Bot): void {
  // Any Telegram user can request a Stars invoice in a private chat.
  bot.command("payzv", async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (ctx.chat?.type !== "private" || !ctx.from) {
      await ctx.reply("Оплату через Stars можно оформить в личном чате с ботом.");
      return;
    }

    const args = (typeof ctx.match === "string" ? ctx.match : "").trim();
    const [amountText, ...descriptionParts] = args.split(/\s+/);
    if (!/^\d+$/.test(amountText ?? "")) {
      await ctx.reply("Укажи количество звёзд: /payzv 100 или /payzv 100 Консультация.");
      return;
    }

    const amount = Number(amountText);
    if (!Number.isSafeInteger(amount) || amount < 1) {
      await ctx.reply("Количество Stars должно быть целым числом больше нуля.");
      return;
    }

    const description = descriptionParts.join(" ").slice(0, MAX_DESCRIPTION_LENGTH) || "Оплата услуги";
    const payload = `payzv:${ctx.from.id}:${amount}:${crypto.randomUUID()}`;

    await ctx.api.sendInvoice(
      ctx.chat.id,
      "Оплата услуги",
      description,
      payload,
      "XTR",
      [{ label: description.slice(0, 32) || "Услуга", amount }],
      { provider_token: "" }
    );
  });

  // Telegram requires a pre-checkout answer within 10 seconds.
  bot.on("pre_checkout_query", async rawCtx => {
    const ctx = rawCtx as AppContext;
    const query = ctx.preCheckoutQuery;
    if (!query) return;

    const invoice = parsePayload(query.invoice_payload);
    const valid = Boolean(
      invoice &&
      query.currency === "XTR" &&
      query.from.id === invoice.userId &&
      query.total_amount === invoice.amount
    );

    if (!valid) {
      await ctx.answerPreCheckoutQuery(false, "Счёт недействителен. Создай новый через /payzv.");
      return;
    }
    await ctx.answerPreCheckoutQuery(true);
  });

  // Confirm the payment to the buyer and notify the bot owner.
  bot.on("message:successful_payment", async rawCtx => {
    const ctx = rawCtx as AppContext;
    const payment = ctx.message?.successful_payment;
    if (!payment || !ctx.from) return;

    const invoice = parsePayload(payment.invoice_payload);
    if (!invoice || invoice.userId !== ctx.from.id || payment.currency !== "XTR") {
      console.error("Unexpected successful Stars payment", {
        userId: ctx.from.id,
        currency: payment.currency,
        totalAmount: payment.total_amount
      });
      return;
    }

    await ctx.reply(`⭐ Оплата получена! Списано ${payment.total_amount} Stars. Спасибо!`);

    const payer = [
      ctx.from.first_name,
      ctx.from.last_name,
      ctx.from.username ? `@${ctx.from.username}` : null
    ].filter(Boolean).join(" ");

    try {
      await ctx.api.sendMessage(
        Number(ctx.env.ADMIN_ID),
        [
          "⭐ НОВАЯ ОПЛАТА STARS",
          `Сумма: ${payment.total_amount} ⭐`,
          `Покупатель: ${payer || "не указано"}`,
          `Telegram ID: ${ctx.from.id}`,
          `Описание: ${payment.invoice_payload}`,
          `Telegram charge ID: ${payment.telegram_payment_charge_id}`
        ].join("\n")
      );
    } catch (error) {
      console.error("Could not notify bot owner about Stars payment", error);
    }
  });
}
