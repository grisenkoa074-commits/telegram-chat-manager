import type { Bot } from "grammy";
import type { AppContext } from "../types";

type CryptoPayResponse<T> = { ok: boolean; result?: T; error?: { name?: string; code?: number } };

const ASSETS = new Set(["USDT", "TON", "BTC", "ETH", "LTC", "BNB", "TRX", "USDC"]);

async function cryptoPay<T>(ctx: AppContext, method: string, params: Record<string, string | number | boolean> = {}): Promise<T> {
  const token = ctx.env.CRYPTO_PAY_TOKEN;
  if (!token) throw new Error("Crypto Pay не подключён: в Cloudflare отсутствует секрет CRYPTO_PAY_TOKEN.");
  const response = await fetch(`https://pay.crypt.bot/api/${method}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Crypto-Pay-API-Token": token
    },
    body: JSON.stringify(params)
  });
  const data = await response.json() as CryptoPayResponse<T>;
  if (!response.ok || !data.ok || data.result === undefined) {
    throw new Error(`Crypto Pay API: ${data.error?.name ?? response.statusText} (код ${data.error?.code ?? response.status})`);
  }
  return data.result;
}

function isRoot(ctx: AppContext): boolean {
  return Boolean(ctx.from && String(ctx.from.id) === ctx.env.ADMIN_ID);
}

function parseAmount(value: string): boolean {
  return /^\d+(?:\.\d{1,8})?$/.test(value) && Number(value) > 0 && Number.isFinite(Number(value));
}

function parseAsset(value: string): string | null {
  const asset = value.toUpperCase();
  return ASSETS.has(asset) ? asset : null;
}

function commandArgs(ctx: AppContext): string[] {
  return (typeof ctx.match === "string" ? ctx.match : "").trim().split(/\s+/).filter(Boolean);
}

export function registerCryptoPayHandlers(bot: Bot): void {
  // Any user can create a payment invoice; the received funds go to this Crypto Pay app balance.
  bot.command("invoice", async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (ctx.chat?.type !== "private" || !ctx.from) {
      await ctx.reply("Создавай криптоссылку в личном чате с ботом.");
      return;
    }
    const [assetText = "", amount = "", ...descriptionParts] = commandArgs(ctx);
    const asset = parseAsset(assetText);
    if (!asset || !parseAmount(amount)) {
      await ctx.reply("Формат: /invoice USDT 10 Описание услуги\nДоступно: USDT, TON, BTC, ETH, LTC, BNB, TRX, USDC.");
      return;
    }
    const description = descriptionParts.join(" ").slice(0, 1024) || "Оплата услуги";
    try {
      const invoice = await cryptoPay<{
        invoice_id: number;
        pay_url: string;
        bot_invoice_url?: string;
        mini_app_invoice_url?: string;
        asset?: string;
        amount?: string;
      }>(ctx, "createInvoice", {
        asset,
        amount,
        description,
        payload: JSON.stringify({ telegram_user_id: ctx.from.id, kind: "service" }),
        allow_comments: false,
        allow_anonymous: true
      });
      const link = invoice.bot_invoice_url || invoice.pay_url || invoice.mini_app_invoice_url;
      if (!link) throw new Error("Crypto Pay не вернул ссылку на оплату.");
      await ctx.reply(
        `💎 Счёт создан\nСумма: ${amount} ${asset}\nОписание: ${description}\n\nСсылка для оплаты:\n${link}`,
        { link_preview_options: { is_disabled: true } }
      );
    } catch (error) {
      console.error("Crypto Pay invoice creation failed", error);
      await ctx.reply(`Не удалось создать счёт: ${error instanceof Error ? error.message : "ошибка API"}`);
    }
  });

  // Creating a crypto check spends the app's available Crypto Pay balance: admin only.
  bot.command("check", async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (!isRoot(ctx)) {
      await ctx.reply("Создавать крипточеки может только владелец бота.");
      return;
    }
    const [assetText = "", amount = "", ...descriptionParts] = commandArgs(ctx);
    const asset = parseAsset(assetText);
    if (!asset || !parseAmount(amount)) {
      await ctx.reply("Формат: /check USDT 10 Описание\nЧек создаётся из доступного баланса Crypto Pay.");
      return;
    }
    const description = descriptionParts.join(" ").slice(0, 1024);
    try {
      const check = await cryptoPay<{
        check_id: number;
        hash: string;
        bot_check_url: string;
        asset: string;
        amount: string;
      }>(ctx, "createCheck", { asset, amount,  });
      await ctx.reply(
        `🎁 Крипточек создан\nСумма: ${check.amount} ${check.asset}\nID: ${check.check_id}${description ? `\nОписание: ${description}` : ""}\n\nСсылка:\n${check.bot_check_url}`,
        { link_preview_options: { is_disabled: true } }
      );
    } catch (error) {
      console.error("Crypto Pay check creation failed", error);
      await ctx.reply(`Не удалось создать чек: ${error instanceof Error ? error.message : "ошибка API"}`);
    }
  });

  bot.command("balance", async rawCtx => {
    const ctx = rawCtx as AppContext;
    if (!isRoot(ctx)) {
      await ctx.reply("Баланс Crypto Pay доступен только владельцу бота.");
      return;
    }
    try {
      const balances = await cryptoPay<Array<{ currency_code: string; available: string; onhold: string }>>(ctx, "getBalance");
      const currencyEmojis: Record<string, string> = {
        USDT: "💵",
        TON: "💎",
        BTC: "₿",
        ETH: "♦️",
        LTC: "⚪",
        BNB: "🟡",
        TRX: "🔺",
        USDC: "💲"
      };
      await ctx.reply(
        "💰 БАЛАНС CRYPTO PAY\n" +
        "━━━━━━━━━━━━━━━━━━\n" +
        (balances.length
          ? balances.map(item => {
              const emoji = currencyEmojis[item.currency_code] ?? "🪙";
              return [
                `${emoji} ${item.currency_code}`,
                `   Доступно: ${item.available}`,
                `   На удержании: ${item.onhold}`
              ].join("\n");
            }).join("\n\n")
          : "Баланс пока пуст.")
      );
    } catch (error) {
      console.error("Crypto Pay balance request failed", error);
      await ctx.reply(`Не удалось получить баланс: ${error instanceof Error ? error.message : "ошибка API"}`);
    }
  });
}
