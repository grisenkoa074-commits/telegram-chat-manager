import type { Bot } from "grammy";
import type { AppContext } from "../types";
import { quoteStarsDeposit } from "../services/pricing";
import { sendSectionPhoto, replyErrorPhoto } from "../services/media";

type ApiResult<T> = { ok: boolean; result?: T; error?: { name?: string; code?: number } };

async function callCryptoPay<T>(ctx: AppContext, method: string, params: Record<string, unknown> = {}): Promise<T> {
  const token = ctx.env.CRYPTO_PAY_TOKEN;
  if (!token) throw new Error("Не настроен CRYPTO_PAY_TOKEN в Cloudflare.");
  const response = await fetch(`https://pay.crypt.bot/api/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Crypto-Pay-API-Token": token },
    body: JSON.stringify(params)
  });
  const data = await response.json() as ApiResult<T>;
  if (!response.ok || !data.ok || data.result === undefined) {
    throw new Error(`Crypto Pay: ${data.error?.name ?? response.statusText}`);
  }
  return data.result;
}

function args(ctx: AppContext): string[] {
  return (typeof ctx.match === "string" ? ctx.match : "").trim().split(/\s+/).filter(Boolean);
}
function validAmount(s: string): boolean {
  return /^\d+(?:\.\d{1,8})?$/.test(s) && Number(s) > 0 && Number.isFinite(Number(s));
}
function asset(s: string): string | null {
  const value = s.toUpperCase();
  return ["USDT","TON","BTC","ETH","LTC","BNB","TRX","USDC"].includes(value) ? value : null;
}
function internalAsset(s: string): string | null {
  return s.toUpperCase() === "USD" ? "USD" : asset(s);
}
function isAdmin(ctx: AppContext): boolean {
  return Boolean(ctx.from && String(ctx.from.id) === ctx.env.ADMIN_ID);
}

export function registerWalletHandlers(bot: Bot): void {
  bot.command("wallet", async raw => {
    const ctx = raw as AppContext;
    if (ctx.chat?.type !== "private" || !ctx.from) return;
    const rows = await ctx.env.DB.prepare(
      "SELECT asset, amount FROM wallet_balances WHERE user_id=? AND amount > 0 ORDER BY asset"
    ).bind(ctx.from.id).all<{asset:string;amount:string}>();
    const frozen = await ctx.env.DB.prepare(
      "SELECT asset, SUM(CAST(quoted_amount AS REAL)) AS amount FROM exchange_orders WHERE user_id=? AND status='paid_waiting_conversion' AND destination='internal' GROUP BY asset ORDER BY asset"
    ).bind(ctx.from.id).all<{asset:string;amount:number}>();
    const body = rows.results.length
      ? rows.results.map(r => `• ${r.asset}: ${r.amount}`).join("\n")
      : "Доступный баланс пока пуст.";
    const frozenBody = frozen.results.length
      ? frozen.results.map(r => `• ${r.asset}: ${Number(r.amount).toFixed(8).replace(/0+$/,"").replace(/\\.$/,"")}`).join("\n")
      : "Нет замороженных средств.";
    await sendSectionPhoto(ctx, "wallet", `👛 ТВОЙ БАЛАНС\nTelegram ID: ${ctx.from.id}\n\n🟢 ДОСТУПНО\n${body}\n\n🧊 ЗАМОРОЖЕНО — ОЖИДАЕТ ПОКУПКИ НА xROCKET\n${frozenBody}\n\nЗамороженные суммы станут доступны после фактической покупки криптовалюты.\n\nПополнение Stars: /depositstars USDT 10`);
  });

  const createStarsDeposit = async (ctx: AppContext): Promise<void> => {
    if (ctx.chat?.type !== "private" || !ctx.from) {
      await ctx.reply("Пополнение Stars доступно в личном чате с ботом.");
      return;
    }
    const [assetText="", amount=""] = args(ctx);
    const coin = ["USD","USDT"].includes(assetText.toUpperCase()) ? assetText.toUpperCase() : null;
    if (!coin || !validAmount(amount) || Number(amount) > 100000) {
      await ctx.reply("Формат: /depositstars USD 10 или /depositstars USDT 10. Пополнение будет оплачено Telegram Stars.");
      return;
    }
    let quote;
    try {
      quote = await quoteStarsDeposit(ctx.env, coin as "USD" | "USDT", Number(amount));
    } catch (error) {
      await replyErrorPhoto(ctx, error instanceof Error ? error.message : "Не удалось рассчитать цену.");
      return;
    }
    const { stars } = quote;
    const payload = `walletdeposit:${ctx.from.id}:${crypto.randomUUID()}`;
    try {
      await ctx.env.DB.prepare("INSERT INTO stars_deposits(payload,user_id,asset,amount,stars_amount,status) VALUES(?,?,?,?,?,'pending')")
        .bind(payload,ctx.from.id,coin,amount,stars).run();
      await ctx.api.sendInvoice(ctx.chat.id,"Пополнение внутреннего баланса",`Пополнение баланса: ${amount} ${coin}. Оплата в Telegram Stars.`,payload,"XTR",[{label:`Пополнение на ${amount} ${coin}`,amount:stars}],{provider_token:""});
    } catch (error) {
      console.error("Telegram Stars deposit invoice error",error);
      await ctx.env.DB.prepare("UPDATE stars_deposits SET status='failed' WHERE payload=? AND status='pending'").bind(payload).run();
      await replyErrorPhoto(ctx, "Не удалось создать счёт. Попробуй ещё раз позже.");
    }
  };

  bot.command("depositstars", async raw => createStarsDeposit(raw as AppContext));
  bot.command("deposit", async raw => createStarsDeposit(raw as AppContext));

  bot.command("starrate", async raw => {
    const ctx = raw as AppContext;
    if (!isAdmin(ctx)) return;
    const value = args(ctx)[0];
    if (value) {
      if (!/^\d+(?:\.\d{1,6})?$/.test(value) || Number(value) <= 0 || Number(value) > 10) {
        await ctx.reply("Формат: /starrate 0.01 — сколько USD соответствует одной Telegram Star.");
        return;
      }
      await ctx.env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('stars_usd_rate',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP")
        .bind(value).run();
      await ctx.reply(`✅ Курс обновлён: 1 Star = ${Number(value).toFixed(4)} USD. Он применяется и к пополнению USD, и к USDT.`);
      return;
    }
    const row = await ctx.env.DB.prepare("SELECT value FROM settings WHERE key='stars_usd_rate'").first<{value:string}>();
    await ctx.reply(`Текущий курс: 1 Star = ${Number(row?.value ?? "0.01").toFixed(4)} USD. Изменить: /starrate 0.01`);
  });

  bot.command("depositmarkup", async raw => {
    const ctx = raw as AppContext;
    if (!isAdmin(ctx)) return;
    const value = args(ctx)[0];
    if (value) {
      if (!/^\d+(?:\.\d{1,2})?$/.test(value) || Number(value) < 0 || Number(value) > 25) {
        await ctx.reply("Формат: /depositmarkup 5 — наценка бота в процентах (0–25).");
        return;
      }
      await ctx.env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('deposit_markup_pct',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(value).run();
      await ctx.reply("✅ Наценка пополнения установлена: " + Number(value) + "%.");
      return;
    }
    const row = await ctx.env.DB.prepare("SELECT value FROM settings WHERE key='deposit_markup_pct'").first<{value:string}>();
    await ctx.reply("Текущая наценка пополнения: " + Number(row?.value ?? "5") + "%. Изменить: /depositmarkup 5");
  });


  bot.command("withdraw", async raw => {
    const ctx = raw as AppContext;
    if (ctx.chat?.type !== "private" || !ctx.from) return;
    const [assetText="", amount="", address=""] = args(ctx);
    if (assetText.toUpperCase() !== "USDT" || !validAmount(amount) || !address || !/^(?:[EU]Q[A-Za-z0-9_-]{46}|0:[0-9a-fA-F]{64})$/.test(address)) {
      await ctx.reply("Формат: /withdraw USDT 10 TON_АДРЕС\nПока доступны автоматические выплаты только USDT в сети TON. Проверь адрес перед отправкой.");
      return;
    }
    const value = Number(amount);
    if (value < 0.1 || value > 100000) { await ctx.reply("Сумма должна быть от 0.1 до 100000 USDT."); return; }
    const amountText = value.toFixed(8).replace(/0+$/,"").replace(/\.$/,"");
    const id = crypto.randomUUID();
    await ctx.env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_withdrawals (withdrawal_id TEXT PRIMARY KEY,user_id INTEGER NOT NULL,asset TEXT NOT NULL,network TEXT NOT NULL,address TEXT NOT NULL,amount TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',client_withdrawal_id TEXT NOT NULL UNIQUE,xrocket_withdrawal_id TEXT,tx_hash TEXT,error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,completed_at TEXT)").run();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare("UPDATE wallet_balances SET amount=CAST(amount AS REAL)-CAST(? AS REAL),updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND asset='USDT' AND CAST(amount AS REAL)>=CAST(? AS REAL)").bind(amountText,ctx.from.id,amountText),
      ctx.env.DB.prepare("INSERT INTO wallet_withdrawals(withdrawal_id,user_id,asset,network,address,amount,status,client_withdrawal_id) SELECT ?,?,'USDT','TON',?,?,'queued',? WHERE changes()=1").bind(id,ctx.from.id,address,amountText,"walletout-"+id.replace(/-/g,"")),
      ctx.env.DB.prepare("INSERT INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT ?,'USDT',?,'withdrawal_lock',? WHERE EXISTS(SELECT 1 FROM wallet_withdrawals WHERE withdrawal_id=?)").bind(ctx.from.id,"-"+amountText,id,id)
    ]);
    const created = await ctx.env.DB.prepare("SELECT withdrawal_id FROM wallet_withdrawals WHERE withdrawal_id=?").bind(id).first();
    if (!created) { await ctx.reply("Недостаточно доступного USDT на внутреннем балансе. Баланс не изменён."); return; }
    await ctx.reply("🕒 Заявка на автоматический вывод создана.\nСумма: "+amountText+" USDT\nСеть: TON\nАдрес: "+address+"\n\nСредства зарезервированы. Выплата отправится автоматически, когда на xRocket будут доступны USDT и комиссия сети. Статус: /withdrawals");
  });

  bot.command("withdrawals", async raw => {
    const ctx = raw as AppContext;
    if (ctx.chat?.type !== "private" || !ctx.from) return;
    const rows = await ctx.env.DB.prepare("SELECT amount,status,tx_hash,error FROM wallet_withdrawals WHERE user_id=? ORDER BY created_at DESC LIMIT 10").bind(ctx.from.id).all<{amount:string;status:string;tx_hash:string|null;error:string|null}>();
    if (!rows.results.length) { await ctx.reply("Заявок на вывод пока нет."); return; }
    await ctx.reply("📤 ТВОИ ВЫПЛАТЫ\n"+rows.results.map(r => "• "+r.amount+" USDT / TON — "+(r.status==="completed"?"✅ завершена":r.status==="failed"?"❌ ошибка (средства возвращены)":r.status==="waiting_funds"?"⏳ ожидает ликвидность xRocket":"🕒 в обработке")+(r.tx_hash?"\nTX: "+r.tx_hash:"")+(r.error?"\n"+r.error:"")).join("\n\n"));
  });

  bot.command("sendcheck", async raw => {
    const ctx = raw as AppContext;
    if (ctx.chat?.type !== "private" || !ctx.from) return;
    const [assetText="", amount=""] = args(ctx);
    const coin = internalAsset(assetText);
    if (!coin || !validAmount(amount)) {
      await ctx.reply("Формат: /sendcheck USD 10 или /sendcheck USDT 10");
      return;
    }
    const fee = Math.ceil(Number(amount) * 0.05 * 1e8) / 1e8;
    const total = Number(amount) + fee;
    const feeText = fee.toFixed(8).replace(/0+$/,"").replace(/\.$/,"");
    const totalText = total.toFixed(8).replace(/0+$/,"").replace(/\.$/,"");
    const code = crypto.randomUUID().replace(/-/g, "");
    const checkId = crypto.randomUUID();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare("UPDATE wallet_balances SET amount=CAST(amount AS REAL)-CAST(? AS REAL), updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND asset=? AND CAST(amount AS REAL)>=CAST(? AS REAL)")
        .bind(totalText, ctx.from.id, coin, totalText),
      ctx.env.DB.prepare("INSERT INTO internal_checks(check_id,code,creator_id,asset,amount,status) SELECT ?,?,?,?,?,'active' WHERE changes()=1")
        .bind(checkId, code, ctx.from.id, coin, amount),
      ctx.env.DB.prepare("INSERT INTO internal_check_fees(check_id,fee_amount) SELECT ?,? WHERE EXISTS(SELECT 1 FROM internal_checks WHERE check_id=?)")
        .bind(checkId, feeText, checkId),
      ctx.env.DB.prepare("INSERT INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT ?,?,?, 'check_lock', ? WHERE EXISTS (SELECT 1 FROM internal_checks WHERE check_id=?)")
        .bind(ctx.from.id, coin, `-${amount}`, checkId, checkId),
      ctx.env.DB.prepare("INSERT INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT ?,?,?,'commission_paid',? WHERE EXISTS(SELECT 1 FROM internal_checks WHERE check_id=?)")
        .bind(ctx.from.id, coin, `-${feeText}`, checkId, checkId),
      ctx.env.DB.prepare("INSERT INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT 0,?,?,'commission',? WHERE EXISTS(SELECT 1 FROM internal_checks WHERE check_id=?)")
        .bind(coin, feeText, checkId, checkId),
      ctx.env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='commission' AND reference_id=? AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP")
        .bind(checkId)
    ]);
    const check = await ctx.env.DB.prepare("SELECT check_id FROM internal_checks WHERE check_id=?").bind(checkId).first();
    if (!check) {
      await ctx.reply(`Недостаточно средств. Для чека ${amount} ${coin} нужно ${totalText} ${coin} с учётом комиссии 5%.`);
      return;
    }
    await ctx.reply(`🎁 ЧЕК СОЗДАН\nПолучатель получит: ${amount} ${coin}\nКомиссия бота (5%): ${feeText} ${coin}\nСписано с тебя: ${totalText} ${coin}\nКод: ${code}\n\nПолучатель отправляет: /redeem ${code}`);
  });

  bot.command("redeem", async raw => {
    const ctx = raw as AppContext;
    if (ctx.chat?.type !== "private" || !ctx.from) return;
    const code = args(ctx)[0] ?? "";
    if (!/^[a-f0-9]{32}$/.test(code)) {
      await ctx.reply("Формат: /redeem КОД_ЧЕКА");
      return;
    }
    const checkId = crypto.randomUUID();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare("UPDATE internal_checks SET status='redeemed',redeemed_by=?,redeemed_at=CURRENT_TIMESTAMP WHERE code=? AND status='active' AND creator_id<>?")
        .bind(ctx.from.id, code, ctx.from.id),
      ctx.env.DB.prepare("INSERT OR IGNORE INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT ?,asset,amount,'check_redeem',check_id FROM internal_checks WHERE code=? AND status='redeemed' AND redeemed_by=? AND changes()=1")
        .bind(ctx.from.id, code, ctx.from.id),
      ctx.env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='check_redeem' AND reference_id=(SELECT check_id FROM internal_checks WHERE code=?) AND user_id=? AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP")
        .bind(code, ctx.from.id)
    ]);
    const redeemed = await ctx.env.DB.prepare("SELECT asset,amount FROM internal_checks WHERE code=? AND status='redeemed' AND redeemed_by=? AND EXISTS (SELECT 1 FROM wallet_ledger WHERE entry_type='check_redeem' AND reference_id=internal_checks.check_id AND user_id=?)")
      .bind(code, ctx.from.id, ctx.from.id).first<{asset:string;amount:string}>();
    if (!redeemed) {
      await ctx.reply("Чек не найден, уже использован или принадлежит тебе.");
      return;
    }
    await ctx.reply(`✅ Чек получен: ${redeemed.amount} ${redeemed.asset}.\nТекущий баланс: /wallet`);
  });

  bot.command("cancelcheck", async raw => {
    const ctx = raw as AppContext;
    if (ctx.chat?.type !== "private" || !ctx.from) return;
    const code = args(ctx)[0] ?? "";
    const check = await ctx.env.DB.prepare("SELECT c.check_id,c.asset,c.amount,COALESCE(f.fee_amount,'0') AS fee_amount FROM internal_checks c LEFT JOIN internal_check_fees f ON f.check_id=c.check_id WHERE c.code=? AND c.creator_id=? AND c.status='active'")
      .bind(code, ctx.from.id).first<{check_id:string;asset:string;amount:string;fee_amount:string}>();
    if (!check) { await ctx.reply("Активный чек не найден."); return; }
    const refund = (Number(check.amount)+Number(check.fee_amount)).toFixed(8).replace(/0+$/,"").replace(/\.$/,"");
    await ctx.env.DB.batch([
      ctx.env.DB.prepare("UPDATE internal_checks SET status='cancelled',redeemed_at=CURRENT_TIMESTAMP WHERE check_id=? AND status='active'").bind(check.check_id),
      ctx.env.DB.prepare("INSERT OR IGNORE INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT ?,asset,amount,'check_refund',check_id FROM internal_checks WHERE check_id=? AND status='cancelled' AND changes()=1")
        .bind(ctx.from.id, check.check_id),
      ctx.env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='check_refund' AND reference_id=? AND user_id=? AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP")
        .bind(check.check_id, ctx.from.id),
      ctx.env.DB.prepare("INSERT OR IGNORE INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT ?,asset,?,'commission_refund',check_id FROM internal_checks WHERE check_id=? AND status='cancelled' AND changes()=1")
        .bind(ctx.from.id, check.fee_amount, check.check_id),
      ctx.env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='commission_refund' AND reference_id=? AND user_id=? AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP")
        .bind(check.check_id, ctx.from.id),
      ctx.env.DB.prepare("INSERT OR IGNORE INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT 0,asset,?,'commission_reversal',check_id FROM internal_checks WHERE check_id=? AND status='cancelled' AND changes()=1")
        .bind(`-${check.fee_amount}`, check.check_id),
      ctx.env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='commission_reversal' AND reference_id=? AND user_id=0 AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP")
        .bind(check.check_id)
    ]);
    await ctx.reply(`Чек отменён. Возвращено ${refund} ${check.asset}, включая комиссию 5%. Баланс: /wallet`);
  });

  bot.command("fees", async raw => {
    const ctx = raw as AppContext;
    if (!isAdmin(ctx)) return;
    const rows = await ctx.env.DB.prepare("SELECT asset,amount FROM wallet_balances WHERE user_id=0 ORDER BY asset").all<{asset:string;amount:string}>();
    await ctx.reply(rows.results.length
      ? "🏦 НАКОПЛЕННЫЕ КОМИССИИ БОТА\n" + rows.results.map(r => `• ${r.asset}: ${r.amount}`).join("\n")
      : "Комиссий пока нет.");
  });

  bot.command("walletusers", async raw => {
    const ctx = raw as AppContext;
    if (!isAdmin(ctx)) return;
    const count = await ctx.env.DB.prepare("SELECT COUNT(*) AS count FROM wallet_balances").first<{count:number}>();
    await ctx.reply(`Записей баланса: ${count?.count ?? 0}. Для проверки конкретного пользователя используй Telegram ID в базе D1.`);
  });
}
