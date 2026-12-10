import type { Bot } from "grammy";
import type { AppContext, Env } from "../types";

const TON_ADDRESS = "UQDLmlmuvpdWiP2rr9T9hiAfg7vv6FT77Dz4UBjf-FRaeMi0";
const TON_API = "https://toncenter.com/api/v3";
const XROCKET_API = "https://exchange.api.xrocket.exchange";

type TonTx = {
  account?: string;
  hash?: string;
  lt?: string;
  in_msg?: { source?: string; destination?: string; value?: string; bounced?: boolean };
};
type XrBalance = { asset: string; available: string; balance?: string };
type XrOrder = { id?: string; clientOrderId?: string; status?: string; dealSize?: string; dealFunds?: string; fee?: string; feeAsset?: string };

async function ensureTables(env: Env): Promise<void> {
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS ton_auto_state (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0, last_lt TEXT NOT NULL DEFAULT '0', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await env.DB.prepare("INSERT OR IGNORE INTO ton_auto_state(id,enabled,last_lt) VALUES(1,0,'0')").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS ton_auto_deposits (tx_hash TEXT PRIMARY KEY, lt TEXT NOT NULL, amount_nano TEXT NOT NULL, amount_ton TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'detected', transfer_id TEXT, order_id TEXT, sold_ton TEXT, received_usdt TEXT, error TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  const tonColumns = await env.DB.prepare("PRAGMA table_info(ton_auto_deposits)").all<{name:string}>();
  if (!tonColumns.results.some(column => column.name === "sell_amount_ton")) await env.DB.prepare("ALTER TABLE ton_auto_deposits ADD COLUMN sell_amount_ton TEXT").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_balances (user_id INTEGER NOT NULL,asset TEXT NOT NULL,amount TEXT NOT NULL DEFAULT '0',updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(user_id,asset))").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,asset TEXT NOT NULL,amount TEXT NOT NULL,entry_type TEXT NOT NULL,reference_id TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(entry_type,reference_id,user_id))").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_withdrawals (withdrawal_id TEXT PRIMARY KEY,user_id INTEGER NOT NULL,asset TEXT NOT NULL,network TEXT NOT NULL,address TEXT NOT NULL,amount TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',client_withdrawal_id TEXT NOT NULL UNIQUE,xrocket_withdrawal_id TEXT,tx_hash TEXT,error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,completed_at TEXT)").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_wallet_withdrawals_queue ON wallet_withdrawals(status,created_at)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS exchange_orders (order_id TEXT PRIMARY KEY,payload TEXT NOT NULL UNIQUE,user_id INTEGER NOT NULL,asset TEXT NOT NULL,stars_amount INTEGER NOT NULL,destination TEXT NOT NULL,address TEXT,quoted_amount TEXT,quote_price TEXT,markup_pct TEXT,status TEXT NOT NULL DEFAULT 'pending_payment',telegram_payment_charge_id TEXT UNIQUE,payout_amount TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,paid_at TEXT,completed_at TEXT)").run();
  const columns = await env.DB.prepare("PRAGMA table_info(exchange_orders)").all<{name:string}>();
  const existing = new Set(columns.results.map(column => column.name));
  for (const [name, type] of [["payout_status","TEXT"],["payout_client_id","TEXT"],["payout_withdrawal_id","TEXT"],["payout_tx_hash","TEXT"],["payout_error","TEXT"]] as const) {
    if (!existing.has(name)) await env.DB.prepare("ALTER TABLE exchange_orders ADD COLUMN " + name + " " + type).run();
  }
}

function xrHeaders(token: string): HeadersInit {
  return { Accept: "application/json", "Content-Type": "application/json", Authorization: "Bearer " + token };
}
async function xrGet<T>(token: string, path: string): Promise<T> {
  const response = await fetch(XROCKET_API + path, { headers: xrHeaders(token) });
  const body = await response.text();
  if (!response.ok) throw new Error("xRocket HTTP " + response.status + ": " + body.slice(0, 300));
  return JSON.parse(body) as T;
}
async function xrPost<T>(token: string, path: string, payload: unknown): Promise<T> {
  const response = await fetch(XROCKET_API + path, { method: "POST", headers: xrHeaders(token), body: JSON.stringify(payload) });
  const body = await response.text();
  if (!response.ok) throw new Error("xRocket HTTP " + response.status + ": " + body.slice(0, 300));
  return JSON.parse(body) as T;
}
function nanoToTon(nano: string): string {
  const n = BigInt(nano);
  const whole = n / 1000000000n;
  const fraction = (n % 1000000000n).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? whole.toString() + "." + fraction : whole.toString();
}
function safeId(prefix: string, hash: string): string {
  return (prefix + hash.replace(/[^a-zA-Z0-9_-]/g, "")).slice(0, 64);
}
async function tonFetch(url: string, apiKey?: string): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey) headers["X-API-Key"] = apiKey;
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(url, { headers });
    if (response.status !== 429 || attempt === 2) return response;
    const retryAfter = Number(response.headers.get("Retry-After") ?? "1");
    await new Promise(resolve => setTimeout(resolve, Math.max(1, retryAfter) * 1000));
  }
  throw new Error("TON Center rate limit");
}
async function getTonTransactions(afterLt: string, apiKey?: string): Promise<TonTx[]> {
  const url = new URL(TON_API + "/transactions");
  url.searchParams.set("account", TON_ADDRESS);
  url.searchParams.set("limit", "100");
  url.searchParams.set("sort", "asc");
  url.searchParams.set("start_lt", (BigInt(afterLt) + 1n).toString());
  const response = await tonFetch(url.toString(), apiKey);
  if (!response.ok) throw new Error("TON Center HTTP " + response.status + ": " + (await response.text()).slice(0, 1000));
  const data = await response.json() as { transactions?: TonTx[] };
  return data.transactions ?? [];
}
async function getLatestLt(apiKey?: string): Promise<string> {
  const url = new URL(TON_API + "/transactions");
  url.searchParams.set("account", TON_ADDRESS);
  url.searchParams.set("limit", "1");
  url.searchParams.set("sort", "desc");
  const response = await tonFetch(url.toString(), apiKey);
  if (!response.ok) throw new Error("TON Center HTTP " + response.status + ": " + (await response.text()).slice(0, 1000));
  const data = await response.json() as { transactions?: TonTx[] };
  return data.transactions?.[0]?.lt ?? "0";
}
async function notifyAdmin(env: Env, message: string): Promise<void> {
  if (!env.BOT_TOKEN || !env.ADMIN_ID) return;
  await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendMessage", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.ADMIN_ID, text: message })
  }).catch(() => undefined);
}

async function processDeposit(env: Env, token: string, row: {tx_hash:string; amount_ton:string; sell_amount_ton?:string|null; status:string}): Promise<void> {
  const transferClientId = safeId("tonfund-", row.tx_hash);
  const orderClientId = safeId("tonsell-", row.tx_hash);

  if (row.status === "detected" || row.status === "transfer_pending" || row.status === "transfer_submitting") {
    let transfer: { transferId?: string; status?: string } | null = null;
    if (row.status === "detected") {
      const tonAvailable = await getAssetBalance(token,"funding","TON");
      if (tonAvailable + 1e-9 < Number(row.amount_ton)) return;
      const pendingPayouts = await env.DB.prepare("SELECT COUNT(*) AS count FROM exchange_orders WHERE status='paid_waiting_conversion' AND destination='external' AND asset='USDT'").first<{count:number}>();
      let sellAmount = Number(row.amount_ton);
      if ((pendingPayouts?.count ?? 0) > 0) {
        const quota = await xrGet<{withdrawFee:string;withdrawFeeAsset:string}>(token,"/api/v1/accounts/funding/withdrawal-quotas?network=TON&asset=USDT");
        if (quota.withdrawFeeAsset === "TON" || quota.withdrawFeeAsset === "TONCOIN") {
          const fee = Number(quota.withdrawFee ?? "0");
          const currentFeeBalance = await getAssetBalance(token,"funding",quota.withdrawFeeAsset);
          const priorFeeBalance = Math.max(0,currentFeeBalance-Number(row.amount_ton));
          const requiredReserve = fee * (pendingPayouts?.count ?? 0);
          const reserveFromThisDeposit = Math.max(0,requiredReserve-priorFeeBalance);
          sellAmount = Number(row.amount_ton)-reserveFromThisDeposit;
          if (!Number.isFinite(sellAmount) || sellAmount <= 0) {
            await env.DB.prepare("UPDATE ton_auto_deposits SET error='Поступления недостаточно для обмена и резерва сетевой комиссии USDT/TON.',updated_at=CURRENT_TIMESTAMP WHERE tx_hash=?").bind(row.tx_hash).run();
            return;
          }
        }
      }
      const sellAmountText = sellAmount.toFixed(9).replace(/0+$/,"").replace(/\.$/,"");
      await env.DB.prepare("UPDATE ton_auto_deposits SET sell_amount_ton=?,status='transfer_submitting',updated_at=CURRENT_TIMESTAMP WHERE tx_hash=? AND status='detected'").bind(sellAmountText,row.tx_hash).run();
      row.sell_amount_ton = sellAmountText;
      try {
        transfer = await xrPost(token, "/api/v1/accounts/transfers", {
          asset: "TON", amount: sellAmountText, from: "funding", to: "trading", clientTransferId: transferClientId
        });
      } catch (error) {
        await env.DB.prepare("UPDATE ton_auto_deposits SET error=?,updated_at=CURRENT_TIMESTAMP WHERE tx_hash=?").bind(String(error).slice(0,500),row.tx_hash).run();
        return;
      }
    } else {
      try {
        transfer = await xrGet<{transferId?:string;status?:string}>(token, "/api/v1/accounts/transfer?clientTransferId=" + encodeURIComponent(transferClientId));
      } catch {
        return;
      }
    }
    if (transfer?.status !== "completed") {
      await env.DB.prepare("UPDATE ton_auto_deposits SET status='transfer_pending',transfer_id=?,updated_at=CURRENT_TIMESTAMP WHERE tx_hash=?").bind(transfer?.transferId ?? null,row.tx_hash).run();
      return;
    }
    await env.DB.prepare("UPDATE ton_auto_deposits SET status='ready_to_sell',transfer_id=?,error=NULL,updated_at=CURRENT_TIMESTAMP WHERE tx_hash=?").bind(transfer.transferId ?? null,row.tx_hash).run();
    row.status = "ready_to_sell";
  }

  if (row.status === "ready_to_sell" || row.status === "order_submitting") {
    let order: XrOrder | null = null;
    if (row.status === "order_submitting") {
      try {
        order = await xrGet<XrOrder>(token, "/api/v1/order?clientOrderId=" + encodeURIComponent(orderClientId));
      } catch { return; }
    } else {
      await env.DB.prepare("UPDATE ton_auto_deposits SET status='order_submitting',updated_at=CURRENT_TIMESTAMP WHERE tx_hash=? AND status='ready_to_sell'").bind(row.tx_hash).run();
      try {
        order = await xrPost<XrOrder>(token, "/api/v1/orders", {
          symbol: "TON-USDT", side: "sell", type: "market", size: row.sell_amount_ton ?? row.amount_ton,
          timeInForce: "IOC", clientOrderId: orderClientId
        });
      } catch (error) {
        await env.DB.prepare("UPDATE ton_auto_deposits SET error=?,updated_at=CURRENT_TIMESTAMP WHERE tx_hash=?").bind(String(error).slice(0,500),row.tx_hash).run();
        return;
      }
    }
    if (!order) return;
    if (["pending","sending","working"].includes(order.status ?? "")) return;
    const sold = Number(order.dealSize ?? "0");
    const received = Number(order.dealFunds ?? "0");
    if (sold <= 0 || !Number.isFinite(received)) {
      await env.DB.prepare("UPDATE ton_auto_deposits SET status='order_failed',order_id=?,error=?,updated_at=CURRENT_TIMESTAMP WHERE tx_hash=?").bind(order.id ?? null,"Ордер не исполнен; TON остаётся на Trading.",row.tx_hash).run();
      await notifyAdmin(env,"⚠️ Автообмен TON не исполнен. TON остался на Trading. TX: " + row.tx_hash);
      return;
    }
    const partial = sold + 1e-9 < Number(row.sell_amount_ton ?? row.amount_ton);
    await env.DB.prepare("UPDATE ton_auto_deposits SET status=?,order_id=?,sold_ton=?,received_usdt=?,error=?,updated_at=CURRENT_TIMESTAMP WHERE tx_hash=?")
      .bind(partial ? "partially_sold" : "sold",order.id ?? null,String(sold),String(received),partial ? "Частичное исполнение; остаток TON на Trading." : null,row.tx_hash).run();
    await notifyAdmin(env,(partial ? "⚠️ Частично обменяно TON → USDT." : "✅ Автообмен TON → USDT завершён.") +
      "\nПолучено: " + received + " USDT\nПродано: " + sold + " TON\nTX: " + row.tx_hash);
  }
}


function isTonMainnetAddress(value: string): boolean {
  return /^(?:[EU]Q[A-Za-z0-9_-]{46}|0:[0-9a-fA-F]{64})$/.test(value);
}
function truncateDecimal(value: string, precision: number): string {
  const [whole, fraction = ""] = value.split(".");
  if (precision <= 0) return whole;
  return whole + (fraction ? "." + fraction.slice(0, precision) : "");
}
async function getAssetBalance(token: string, account: "trading" | "funding", asset: string): Promise<number> {
  const data = await xrGet<XrBalance[] | { balances?: XrBalance[] }>(token, "/api/v1/accounts/" + account + "/balances");
  const balances = Array.isArray(data) ? data : data.balances ?? [];
  const aliases = asset === "TONCOIN" ? ["TONCOIN","TON"] : asset === "TON" ? ["TON","TONCOIN"] : [asset];
  const item = balances.find(balance => aliases.includes(balance.asset));
  return Number(item?.available ?? "0");
}
async function notifyUser(env: Env, userId: number, message: string): Promise<void> {
  if (!env.BOT_TOKEN) return;
  await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendMessage", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: userId, text: message, disable_web_page_preview: true })
  }).catch(() => undefined);
}
async function finishExternalPayout(env: Env, row: {order_id:string;user_id:number;quoted_amount:string}, txHash?: string, txLink?: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE exchange_orders SET status='completed',payout_status='completed',payout_amount=?,payout_tx_hash=?,payout_error=NULL,completed_at=CURRENT_TIMESTAMP WHERE order_id=? AND status='paid_waiting_conversion' AND payout_status!='completed'")
      .bind(row.quoted_amount,txHash ?? null,row.order_id)
  ]);
  const suffix = txLink ? "\nТранзакция: " + txLink : txHash ? "\nХэш: " + txHash : "";
  await notifyUser(env,row.user_id,"✅ Выплата завершена!\nПолучено: " + row.quoted_amount + " USDT в сети TON." + suffix);
  await notifyAdmin(env,"✅ Автоматическая выплата USDT/TON завершена.\nЗаявка: " + row.order_id + "\nСумма: " + row.quoted_amount + " USDT" + suffix);
}
async function processExternalUsdtPayouts(env: Env, token: string): Promise<void> {
  const rows = await env.DB.prepare(
    "SELECT order_id,user_id,address,quoted_amount,payout_amount,payout_status FROM exchange_orders WHERE status='paid_waiting_conversion' AND destination='external' AND asset='USDT' AND (payout_status IS NULL OR payout_status IN ('waiting_trading','funding_transfer_submitting','withdrawal_ready','waiting_funds','withdrawal_submitting')) ORDER BY created_at ASC LIMIT 10"
  ).all<{order_id:string;user_id:number;address:string|null;quoted_amount:string|null;payout_amount:string|null;payout_status:string|null}>();
  for (const row of rows.results) {
    try {
      if (!row.address || !isTonMainnetAddress(row.address) || !row.quoted_amount || !Number.isFinite(Number(row.quoted_amount)) || Number(row.quoted_amount) <= 0) {
        await env.DB.prepare("UPDATE exchange_orders SET payout_status='invalid_address',payout_error='Нужен корректный Mainnet TON-адрес и положительная сумма USDT.' WHERE order_id=? AND status='paid_waiting_conversion'").bind(row.order_id).run();
        await notifyAdmin(env,"⚠️ Автовыплата остановлена: некорректный TON-адрес или сумма. Заявка " + row.order_id);
        continue;
      }
      const transferClientId = safeId("usdtfund-",row.order_id);
      const withdrawalClientId = safeId("usdtout-",row.order_id);
      let stage = row.payout_status ?? "waiting_trading";

      if (stage === "waiting_trading") {
        const tradingUsdt = await getAssetBalance(token,"trading","USDT");
        if (tradingUsdt + 1e-9 < Number(row.quoted_amount)) continue;
        await env.DB.prepare("UPDATE exchange_orders SET payout_status='funding_transfer_submitting',payout_error=NULL WHERE order_id=? AND status='paid_waiting_conversion' AND (payout_status IS NULL OR payout_status='waiting_trading')").bind(row.order_id).run();
        stage = "funding_transfer_submitting";
        try {
          const transfer = await xrPost<{transferId?:string;status?:string}>(token,"/api/v1/accounts/transfers",{
            asset:"USDT",amount:row.quoted_amount,from:"trading",to:"funding",clientTransferId:transferClientId
          });
          const status = (transfer.status ?? "").toLowerCase();
          if (status === "completed") {
            await env.DB.prepare("UPDATE exchange_orders SET payout_status='withdrawal_ready',payout_error=NULL WHERE order_id=?").bind(row.order_id).run();
            stage = "withdrawal_ready";
          }
        } catch (error) {
          await env.DB.prepare("UPDATE exchange_orders SET payout_error=? WHERE order_id=?").bind(String(error).slice(0,500),row.order_id).run();
        }
      } else if (stage === "funding_transfer_submitting") {
        let transfer: {transferId?:string;status?:string}|null = null;
        try {
          transfer = await xrGet<{transferId?:string;status?:string}>(token,"/api/v1/accounts/transfer?clientTransferId="+encodeURIComponent(transferClientId));
        } catch { continue; }
        if (!transfer) continue;
        if ((transfer.status ?? "").toLowerCase() === "completed") {
          await env.DB.prepare("UPDATE exchange_orders SET payout_status='withdrawal_ready',payout_error=NULL WHERE order_id=?").bind(row.order_id).run();
          stage = "withdrawal_ready";
        } else continue;
      }

      if (stage === "withdrawal_ready" || stage === "waiting_funds") {
        const quota = await xrGet<{availableAmount:string;precision:number;withdrawMinSize:string;withdrawFee:string;withdrawFeeAsset:string}>(
          token,"/api/v1/accounts/funding/withdrawal-quotas?network=TON&asset=USDT"
        );
        const amount = truncateDecimal(row.quoted_amount,quota.precision);
        if (!Number.isFinite(Number(amount)) || Number(amount) < Number(quota.withdrawMinSize)) {
          await env.DB.prepare("UPDATE exchange_orders SET payout_status='waiting_funds',payout_error=? WHERE order_id=?")
            .bind("Сумма ниже минимального вывода xRocket: "+quota.withdrawMinSize+" USDT.",row.order_id).run();
          continue;
        }
        const feeAsset = quota.withdrawFeeAsset;
        const fee = Number(quota.withdrawFee ?? "0");
        const feeBalance = feeAsset && feeAsset !== "USDT" ? await getAssetBalance(token,"funding",feeAsset) : Number.POSITIVE_INFINITY;
        const requiredUsdt = Number(amount) + (feeAsset === "USDT" ? fee : 0);
        if (Number(quota.availableAmount) + 1e-9 < requiredUsdt || feeBalance + 1e-9 < fee) {
          await env.DB.prepare("UPDATE exchange_orders SET payout_status='waiting_funds',payout_error=? WHERE order_id=?")
            .bind("Недостаточно средств Funding или актива комиссии ("+feeAsset+" "+quota.withdrawFee+").",row.order_id).run();
          continue;
        }
        await env.DB.prepare("UPDATE exchange_orders SET payout_status='withdrawal_submitting',payout_client_id=?,payout_amount=?,payout_error=NULL WHERE order_id=? AND status='paid_waiting_conversion'").bind(withdrawalClientId,amount,row.order_id).run();
        stage = "withdrawal_submitting";
        try {
          const withdrawal = await xrPost<{withdrawalId?:string;status?:string;txHash?:string;txLink?:string}>(token,"/api/v1/accounts/funding/withdrawals",{
            clientWithdrawalId:withdrawalClientId,network:"TON",asset:"USDT",address:row.address,amount,comment:"Exchange order "+row.order_id.slice(0,12)
          });
          const status = (withdrawal.status ?? "").toUpperCase();
          if (status === "COMPLETED") {
            await finishExternalPayout(env,{...row,quoted_amount:amount},withdrawal.txHash,withdrawal.txLink);
            continue;
          }
          if (status === "FAIL") {
            await env.DB.prepare("UPDATE exchange_orders SET payout_status='failed',payout_error='xRocket отклонил вывод.' WHERE order_id=?").bind(row.order_id).run();
            await notifyAdmin(env,"❌ xRocket отклонил автоматический вывод USDT. Заявка: "+row.order_id);
            continue;
          }
          if (withdrawal.withdrawalId) await env.DB.prepare("UPDATE exchange_orders SET payout_withdrawal_id=? WHERE order_id=?").bind(withdrawal.withdrawalId,row.order_id).run();
        } catch (error) {
          await env.DB.prepare("UPDATE exchange_orders SET payout_error=? WHERE order_id=?").bind(String(error).slice(0,500),row.order_id).run();
        }
      } else if (stage === "withdrawal_submitting") {
        let withdrawal: {withdrawalId?:string;status?:string;txHash?:string;txLink?:string}|null = null;
        try {
          withdrawal = await xrGet<{withdrawalId?:string;status?:string;txHash?:string;txLink?:string}>(token,"/api/v1/accounts/funding/withdrawal?clientWithdrawalId="+encodeURIComponent(withdrawalClientId));
        } catch { continue; }
        if (!withdrawal) continue;
        const status = (withdrawal.status ?? "").toUpperCase();
        if (status === "COMPLETED") {
          await finishExternalPayout(env,{...row,quoted_amount:row.payout_amount ?? row.quoted_amount ?? "0"},withdrawal.txHash,withdrawal.txLink);
        } else if (status === "FAIL") {
          await env.DB.prepare("UPDATE exchange_orders SET payout_status='failed',payout_error='xRocket сообщил FAIL по выводу.' WHERE order_id=?").bind(row.order_id).run();
          await notifyAdmin(env,"❌ Автовыплата USDT завершилась ошибкой xRocket. Заявка: "+row.order_id);
          await notifyUser(env,row.user_id,"⚠️ Не удалось завершить вывод USDT. Администратор проверит заявку; повторная отправка автоматически не запускается.");
        }
      }
    } catch (error) {
      console.error("External USDT/TON payout processing failed",row.order_id,error);
      await env.DB.prepare("UPDATE exchange_orders SET payout_error=? WHERE order_id=?").bind(String(error).slice(0,500),row.order_id).run();
    }
  }
}


async function finishWalletWithdrawal(env: Env, row: {withdrawal_id:string;user_id:number;amount:string}, txHash?:string, txLink?:string): Promise<void> {
  const result = await env.DB.prepare("UPDATE wallet_withdrawals SET status='completed',tx_hash=?,error=NULL,completed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE withdrawal_id=? AND status='withdrawal_submitting'")
    .bind(txHash ?? null,row.withdrawal_id).run();
  if (result.meta.changes !== 1) return;
  const suffix = txLink ? "\nTX: "+txLink : txHash ? "\nTX: "+txHash : "";
  await notifyUser(env,row.user_id,"✅ Вывод завершён: "+row.amount+" USDT в сети TON."+suffix);
  await notifyAdmin(env,"✅ Автовыплата из внутреннего кошелька завершена.\nЗаявка: "+row.withdrawal_id+"\nСумма: "+row.amount+" USDT"+suffix);
}
async function refundWalletWithdrawal(env: Env, row: {withdrawal_id:string;user_id:number;amount:string}, reason:string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE wallet_withdrawals SET status='failed',error=?,updated_at=CURRENT_TIMESTAMP WHERE withdrawal_id=? AND status IN ('queued','waiting_funds','withdrawal_submitting')").bind(reason,row.withdrawal_id),
    env.DB.prepare("INSERT OR IGNORE INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT ?, 'USDT', ?, 'withdrawal_refund', ? WHERE changes()=1").bind(row.user_id,row.amount,row.withdrawal_id),
    env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='withdrawal_refund' AND reference_id=? AND user_id=? AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP").bind(row.withdrawal_id,row.user_id)
  ]);
  const check = await env.DB.prepare("SELECT status FROM wallet_withdrawals WHERE withdrawal_id=?").bind(row.withdrawal_id).first<{status:string}>();
  if (check?.status !== "failed") return;
  const refund = await env.DB.prepare("SELECT 1 AS ok FROM wallet_ledger WHERE entry_type='withdrawal_refund' AND reference_id=? AND user_id=?").bind(row.withdrawal_id,row.user_id).first();
  if (refund) {
    await notifyUser(env,row.user_id,"⚠️ Вывод не выполнен. "+reason+" Сумма "+row.amount+" USDT возвращена на баланс.");
    await notifyAdmin(env,"⚠️ Автовывод отклонён, средства возвращены. Заявка: "+row.withdrawal_id+"\nПричина: "+reason);
  }
}
async function processWalletWithdrawals(env: Env, token: string): Promise<void> {
  const rows = await env.DB.prepare("SELECT withdrawal_id,user_id,address,amount,status,client_withdrawal_id FROM wallet_withdrawals WHERE status IN ('queued','waiting_funds','withdrawal_submitting') ORDER BY created_at ASC LIMIT 10")
    .all<{withdrawal_id:string;user_id:number;address:string;amount:string;status:string;client_withdrawal_id:string}>();
  for (const row of rows.results) {
    try {
      if (row.status === "queued" || row.status === "waiting_funds") {
        const quota = await xrGet<{availableAmount:string;precision:number;withdrawMinSize:string;withdrawFee:string;withdrawFeeAsset:string}>(token,"/api/v1/accounts/funding/withdrawal-quotas?network=TON&asset=USDT");
        const amount = truncateDecimal(row.amount,quota.precision);
        if (!Number.isFinite(Number(amount)) || Number(amount) < Number(quota.withdrawMinSize)) {
          await refundWalletWithdrawal(env,row,"Сумма ниже минимального вывода xRocket: "+quota.withdrawMinSize+" USDT.");
          continue;
        }
        const feeAsset = quota.withdrawFeeAsset;
        const fee = Number(quota.withdrawFee ?? "0");
        const feeBalance = feeAsset && feeAsset !== "USDT" ? await getAssetBalance(token,"funding",feeAsset) : Number.POSITIVE_INFINITY;
        const needed = Number(amount) + (feeAsset === "USDT" ? fee : 0);
        if (Number(quota.availableAmount) + 1e-9 < needed || feeBalance + 1e-9 < fee) {
          await env.DB.prepare("UPDATE wallet_withdrawals SET status='waiting_funds',error=?,updated_at=CURRENT_TIMESTAMP WHERE withdrawal_id=? AND status IN ('queued','waiting_funds')")
            .bind("Ожидание средств/комиссии на xRocket Funding ("+feeAsset+" "+quota.withdrawFee+").",row.withdrawal_id).run();
          continue;
        }
        const claimed = await env.DB.prepare("UPDATE wallet_withdrawals SET status='withdrawal_submitting',amount=?,error=NULL,updated_at=CURRENT_TIMESTAMP WHERE withdrawal_id=? AND status IN ('queued','waiting_funds')")
          .bind(amount,row.withdrawal_id).run();
        if (claimed.meta.changes !== 1) continue;
        try {
          const result = await xrPost<{withdrawalId?:string;status?:string;txHash?:string;txLink?:string}>(token,"/api/v1/accounts/funding/withdrawals",{
            clientWithdrawalId:row.client_withdrawal_id,network:"TON",asset:"USDT",address:row.address,amount,comment:"Wallet withdrawal "+row.withdrawal_id.slice(0,12)
          });
          const status = (result.status ?? "").toUpperCase();
          if (result.withdrawalId) await env.DB.prepare("UPDATE wallet_withdrawals SET xrocket_withdrawal_id=? WHERE withdrawal_id=?").bind(result.withdrawalId,row.withdrawal_id).run();
          if (status === "COMPLETED") await finishWalletWithdrawal(env,{...row,amount},result.txHash,result.txLink);
          else if (status === "FAIL") await refundWalletWithdrawal(env,{...row,amount},"xRocket отклонил вывод.");
        } catch (error) {
          await env.DB.prepare("UPDATE wallet_withdrawals SET error=?,updated_at=CURRENT_TIMESTAMP WHERE withdrawal_id=?").bind(String(error).slice(0,500),row.withdrawal_id).run();
        }
      } else {
        let result: {withdrawalId?:string;status?:string;txHash?:string;txLink?:string}|null = null;
        try {
          result = await xrGet(token,"/api/v1/accounts/funding/withdrawal?clientWithdrawalId="+encodeURIComponent(row.client_withdrawal_id));
        } catch { continue; }
        if (!result) continue;
        const status = (result.status ?? "").toUpperCase();
        if (status === "COMPLETED") await finishWalletWithdrawal(env,row,result.txHash,result.txLink);
        else if (status === "FAIL") await refundWalletWithdrawal(env,row,"xRocket сообщил FAIL по выводу.");
      }
    } catch (error) {
      console.error("Wallet USDT/TON withdrawal failed",row.withdrawal_id,error);
      await env.DB.prepare("UPDATE wallet_withdrawals SET error=?,updated_at=CURRENT_TIMESTAMP WHERE withdrawal_id=?").bind(String(error).slice(0,500),row.withdrawal_id).run();
    }
  }
}

async function processInternalExchangeOrders(env: Env, token: string): Promise<void> {
  const rows = await env.DB.prepare(
    "SELECT order_id,user_id,asset,quoted_amount,quote_price,payout_status,payout_client_id,payout_amount FROM exchange_orders WHERE status='paid_waiting_conversion' AND destination='internal' AND (payout_status IS NULL OR payout_status IN ('waiting_trading','buy_submitting','buy_pending','ready_credit')) ORDER BY created_at ASC LIMIT 20"
  ).all<{order_id:string;user_id:number;asset:string;quoted_amount:string|null;quote_price:string|null;payout_status:string|null;payout_client_id:string|null;payout_amount:string|null}>();

  for (const row of rows.results) {
    try {
      let stage = row.payout_status ?? "waiting_trading";
      let payoutAmount = row.payout_amount;
      const clientOrderId = row.payout_client_id ?? safeId("exbuy-",row.order_id);
      if (!row.quoted_amount || !Number.isFinite(Number(row.quoted_amount)) || Number(row.quoted_amount) <= 0) {
        await env.DB.prepare("UPDATE exchange_orders SET payout_status='invalid_quote',payout_error='Некорректная котировка заявки.' WHERE order_id=? AND status='paid_waiting_conversion'").bind(row.order_id).run();
        continue;
      }

      if (stage === "waiting_trading") {
        const usdtAvailable = await getAssetBalance(token,"trading","USDT");
        const requiredUsdt = row.asset === "USDT"
          ? Number(row.quoted_amount)
          : Number(row.quoted_amount) * Number(row.quote_price ?? "0") * 1.03;
        if (!Number.isFinite(requiredUsdt) || requiredUsdt <= 0 || usdtAvailable + 1e-9 < requiredUsdt) continue;

        const claimed = await env.DB.prepare(
          "UPDATE exchange_orders SET payout_status=?,payout_client_id=?,payout_error=NULL WHERE order_id=? AND status='paid_waiting_conversion' AND destination='internal' AND (payout_status IS NULL OR payout_status='waiting_trading')"
        ).bind(row.asset === "USDT" ? "ready_credit" : "buy_submitting",clientOrderId,row.order_id).run();
        if (claimed.meta.changes !== 1) continue;
        stage = row.asset === "USDT" ? "ready_credit" : "buy_submitting";
      }

      if (stage === "buy_submitting" || stage === "buy_pending") {
        let order: XrOrder | null = null;
        if (stage === "buy_submitting") {
          try {
            order = await xrGet<XrOrder>(token,"/api/v1/order?clientOrderId="+encodeURIComponent(clientOrderId));
          } catch {
            try {
              order = await xrPost<XrOrder>(token,"/api/v1/orders",{
                symbol: row.asset+"-USDT",side:"buy",type:"market",size:row.quoted_amount,
                timeInForce:"IOC",clientOrderId
              });
            } catch (error) {
              await env.DB.prepare("UPDATE exchange_orders SET payout_error=? WHERE order_id=? AND payout_status='buy_submitting'")
                .bind(String(error).slice(0,500),row.order_id).run();
              continue;
            }
          }
        } else {
          try { order = await xrGet<XrOrder>(token,"/api/v1/order?clientOrderId="+encodeURIComponent(clientOrderId)); }
          catch { continue; }
        }
        if (!order) continue;
        const status = (order.status ?? "").toLowerCase();
        if (["pending","sending","working"].includes(status)) {
          await env.DB.prepare("UPDATE exchange_orders SET payout_status='buy_pending',payout_error=NULL WHERE order_id=? AND payout_status IN ('buy_submitting','buy_pending')").bind(row.order_id).run();
          continue;
        }
        const filled = Number(order.dealSize ?? "0");
        if (!Number.isFinite(filled) || filled <= 0) {
          await env.DB.prepare("UPDATE exchange_orders SET payout_status='buy_failed',payout_error=? WHERE order_id=? AND payout_status IN ('buy_submitting','buy_pending')")
            .bind("xRocket не исполнил рыночную покупку; требуется проверка администратора.",row.order_id).run();
          await notifyAdmin(env,"⚠️ Не исполнена покупка "+row.asset+" по заявке "+row.order_id+". Проверь xRocket.");
          continue;
        }
        payoutAmount = String(filled);
        await env.DB.prepare("UPDATE exchange_orders SET payout_status='ready_credit',payout_amount=?,payout_error=NULL WHERE order_id=? AND payout_status IN ('buy_submitting','buy_pending')")
          .bind(payoutAmount,row.order_id).run();
        stage = "ready_credit";
      }

      if (stage === "ready_credit") {
        const actualAmount = row.asset === "USDT" ? row.quoted_amount : payoutAmount;
        if (!actualAmount || !Number.isFinite(Number(actualAmount)) || Number(actualAmount) <= 0) continue;
        const results = await env.DB.batch([
          env.DB.prepare("INSERT OR IGNORE INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT user_id,asset,?,'stars_exchange',order_id FROM exchange_orders WHERE order_id=? AND status='paid_waiting_conversion' AND payout_status='ready_credit'")
            .bind(actualAmount,row.order_id),
          env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='stars_exchange' AND reference_id=? AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP")
            .bind(row.order_id),
          env.DB.prepare("UPDATE exchange_orders SET status='completed',payout_amount=?,payout_status='completed',payout_error=NULL,completed_at=CURRENT_TIMESTAMP WHERE order_id=? AND status='paid_waiting_conversion' AND payout_status='ready_credit'")
            .bind(actualAmount,row.order_id)
        ]);
        if (results[2].meta.changes === 1) {
          await notifyUser(env,row.user_id,"✅ Обмен завершён! На внутренний баланс зачислено "+actualAmount+" "+row.asset+". Открыть кошелёк: /wallet");
          await notifyAdmin(env,"✅ Внутренний обмен Stars → "+row.asset+" завершён. Заявка: "+row.order_id+"; зачислено: "+actualAmount+" "+row.asset+".");
        }
      }
    } catch (error) {
      console.error("Internal Stars exchange processing failed",row.order_id,error);
      await env.DB.prepare("UPDATE exchange_orders SET payout_error=? WHERE order_id=? AND status='paid_waiting_conversion'")
        .bind(String(error).slice(0,500),row.order_id).run();
    }
  }
}

export async function runTonAuto(env: Env): Promise<void> {
  await ensureTables(env);
  let state = await env.DB.prepare("SELECT enabled,last_lt FROM ton_auto_state WHERE id=1").first<{enabled:number;last_lt:string}>();
  if (!env.XROCKET_MAINNET_API_TOKEN) return;

  await processWalletWithdrawals(env,env.XROCKET_MAINNET_API_TOKEN);
  if (state?.enabled === 2) {
    try {
      const baselineLt = await getLatestLt(env.TONCENTER_API_KEY);
      await env.DB.prepare("UPDATE ton_auto_state SET enabled=1,last_lt=?,updated_at=CURRENT_TIMESTAMP WHERE id=1 AND enabled=2").bind(baselineLt).run();
      await notifyAdmin(env,"✅ Мониторинг TON успешно инициализирован. Начальная точка: "+baselineLt+". Теперь отслеживаются новые входящие переводы.");
    } catch (error) {
      console.error("TON monitor baseline initialization is still rate limited/unavailable",error);
    }
    return;
  }
  if (!state?.enabled) return;
  await processExternalUsdtPayouts(env,env.XROCKET_MAINNET_API_TOKEN);
  const transactions = await getTonTransactions(state.last_lt, env.TONCENTER_API_KEY);
  const newer = transactions.filter(tx => tx.lt && BigInt(tx.lt) > BigInt(state.last_lt)).sort((a,b) => BigInt(a.lt!) < BigInt(b.lt!) ? -1 : 1);
  let cursor = state.last_lt;
  for (const tx of newer) {
    if (!tx.lt || !tx.hash) continue;
    const msg = tx.in_msg;
    const nano = msg?.value ?? "0";
    if (msg?.source && msg.destination && tx.account && msg.destination.toLowerCase() === tx.account.toLowerCase() && !msg.bounced && BigInt(nano) > 0n) {
      await env.DB.prepare("INSERT OR IGNORE INTO ton_auto_deposits(tx_hash,lt,amount_nano,amount_ton,status) VALUES(?,?,?,?, 'detected')")
        .bind(tx.hash,tx.lt,nano,nanoToTon(nano)).run();
    }
    cursor = tx.lt;
  }
  if (cursor !== state.last_lt) {
    await env.DB.prepare("UPDATE ton_auto_state SET last_lt=?,updated_at=CURRENT_TIMESTAMP WHERE id=1").bind(cursor).run();
  }
  const pending = await env.DB.prepare("SELECT tx_hash,amount_ton,sell_amount_ton,status FROM ton_auto_deposits WHERE status IN ('detected','transfer_pending','transfer_submitting','ready_to_sell','order_submitting') ORDER BY lt ASC LIMIT 20").all<{tx_hash:string;amount_ton:string;sell_amount_ton:string|null;status:string}>();
  for (const row of pending.results) {
    try { await processDeposit(env,env.XROCKET_MAINNET_API_TOKEN,row); }
    catch (error) {
      console.error("TON auto exchange processing failed",row.tx_hash,error);
      await env.DB.prepare("UPDATE ton_auto_deposits SET error=?,updated_at=CURRENT_TIMESTAMP WHERE tx_hash=?").bind(String(error).slice(0,500),row.tx_hash).run();
    }
  }
}

export function registerTonAutoHandlers(bot: Bot): void {
  bot.command("tonauto", async raw => {
    const ctx = raw as AppContext;
    if (!ctx.from || String(ctx.from.id) !== ctx.env.ADMIN_ID) return;
    await ensureTables(ctx.env);
    const arg = typeof ctx.match === "string" ? ctx.match.trim().toLowerCase() : "";
    if (arg === "off") {
      await ctx.env.DB.prepare("UPDATE ton_auto_state SET enabled=0,updated_at=CURRENT_TIMESTAMP WHERE id=1").run();
      await ctx.reply("Автоматический TON-обмен выключен.");
      return;
    }
    if (arg === "on") {
      if (!ctx.env.XROCKET_MAINNET_API_TOKEN) {
        await ctx.reply("Сначала добавь XROCKET_MAINNET_API_TOKEN в Cloudflare Workers → Settings → Variables and Secrets. Нужен именно Mainnet API-токен xRocket.");
        return;
      }
      const current = await ctx.env.DB.prepare("SELECT enabled,last_lt FROM ton_auto_state WHERE id=1").first<{enabled:number;last_lt:string}>();
      if (current?.enabled === 1) {
        await ctx.reply("Мониторинг TON уже включён. Повторный запуск не меняет начальную точку.");
        return;
      }
      if (current?.enabled === 2) {
        await ctx.reply("Инициализация мониторинга уже ожидает ответа TON Center. Бот будет повторять запрос автоматически примерно раз в минуту. Пока не отправляй TON.");
        return;
      }
      await ctx.env.DB.prepare("UPDATE ton_auto_state SET enabled=2,updated_at=CURRENT_TIMESTAMP WHERE id=1").run();
      await ctx.reply("Запрос на включение принят. Получаю начальную точку мониторинга; TON Center сейчас может ограничивать запросы. Бот будет автоматически повторять попытку примерно раз в минуту. Мониторинг ещё не активен — не отправляй TON, пока бот не подтвердит включение.");
      return;
    }
    const state = await ctx.env.DB.prepare("SELECT enabled,last_lt FROM ton_auto_state WHERE id=1").first<{enabled:number;last_lt:string}>();
    const totals = await ctx.env.DB.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(CAST(received_usdt AS REAL)),0) AS usdt FROM ton_auto_deposits WHERE status IN ('sold','partially_sold')").first<{count:number;usdt:number}>();
    await ctx.reply("TON auto: " + (state?.enabled === 1 ? "ВКЛЮЧЁН" : state?.enabled === 2 ? "ОЖИДАЕТ ИНИЦИАЛИЗАЦИИ" : "выключен") +
      "\nАдрес: " + TON_ADDRESS +
      "\nMainnet-токен: " + (ctx.env.XROCKET_MAINNET_API_TOKEN ? "настроен" : "не настроен") +
      "\nУспешных/частичных обменов: " + (totals?.count ?? 0) +
      "\nПолучено USDT: " + Number(totals?.usdt ?? 0).toFixed(6) +
      "\nКоманды: /tonauto on, /tonauto off");
  });
}
