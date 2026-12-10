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

async function processDeposit(env: Env, token: string, row: {tx_hash:string; amount_ton:string; status:string}): Promise<void> {
  const transferClientId = safeId("tonfund-", row.tx_hash);
  const orderClientId = safeId("tonsell-", row.tx_hash);

  if (row.status === "detected" || row.status === "transfer_pending" || row.status === "transfer_submitting") {
    let transfer: { transferId?: string; status?: string } | null = null;
    if (row.status === "detected") {
      const balances = await xrGet<XrBalance[] | { balances?: XrBalance[] }>(token, "/api/v1/accounts/funding/balances");
      const list = Array.isArray(balances) ? balances : balances.balances ?? [];
      const ton = list.find(item => item.asset === "TON");
      if (!ton || Number(ton.available) + 1e-9 < Number(row.amount_ton)) return;
      await env.DB.prepare("UPDATE ton_auto_deposits SET status='transfer_submitting',updated_at=CURRENT_TIMESTAMP WHERE tx_hash=? AND status='detected'").bind(row.tx_hash).run();
      try {
        transfer = await xrPost(token, "/api/v1/accounts/transfers", {
          asset: "TON", amount: row.amount_ton, from: "funding", to: "trading", clientTransferId: transferClientId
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
          symbol: "TON-USDT", side: "sell", type: "market", size: row.amount_ton,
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
    const partial = sold + 1e-9 < Number(row.amount_ton);
    await env.DB.prepare("UPDATE ton_auto_deposits SET status=?,order_id=?,sold_ton=?,received_usdt=?,error=?,updated_at=CURRENT_TIMESTAMP WHERE tx_hash=?")
      .bind(partial ? "partially_sold" : "sold",order.id ?? null,String(sold),String(received),partial ? "Частичное исполнение; остаток TON на Trading." : null,row.tx_hash).run();
    await notifyAdmin(env,(partial ? "⚠️ Частично обменяно TON → USDT." : "✅ Автообмен TON → USDT завершён.") +
      "\nПолучено: " + received + " USDT\nПродано: " + sold + " TON\nTX: " + row.tx_hash);
  }
}

export async function runTonAuto(env: Env): Promise<void> {
  await ensureTables(env);
  const state = await env.DB.prepare("SELECT enabled,last_lt FROM ton_auto_state WHERE id=1").first<{enabled:number;last_lt:string}>();
  if (!state?.enabled || !env.XROCKET_MAINNET_API_TOKEN) return;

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
  const pending = await env.DB.prepare("SELECT tx_hash,amount_ton,status FROM ton_auto_deposits WHERE status IN ('detected','transfer_pending','transfer_submitting','ready_to_sell','order_submitting') ORDER BY lt ASC LIMIT 20").all<{tx_hash:string;amount_ton:string;status:string}>();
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
      try {
        const lastLt = await getLatestLt(ctx.env.TONCENTER_API_KEY);
        await ctx.env.DB.prepare("UPDATE ton_auto_state SET enabled=1,last_lt=?,updated_at=CURRENT_TIMESTAMP WHERE id=1").bind(lastLt).run();
        await ctx.reply("Автоматический мониторинг включён. Текущая история адреса зафиксирована как исходная точка; новые входящие TON будут автоматически конвертироваться в USDT.");
      } catch (error) {
        await ctx.reply("Не удалось включить мониторинг TON: " + String(error).slice(0,300));
      }
      return;
    }
    const state = await ctx.env.DB.prepare("SELECT enabled,last_lt FROM ton_auto_state WHERE id=1").first<{enabled:number;last_lt:string}>();
    const totals = await ctx.env.DB.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(CAST(received_usdt AS REAL)),0) AS usdt FROM ton_auto_deposits WHERE status IN ('sold','partially_sold')").first<{count:number;usdt:number}>();
    await ctx.reply("TON auto: " + (state?.enabled ? "ВКЛЮЧЁН" : "выключен") +
      "\nАдрес: " + TON_ADDRESS +
      "\nMainnet-токен: " + (ctx.env.XROCKET_MAINNET_API_TOKEN ? "настроен" : "не настроен") +
      "\nУспешных/частичных обменов: " + (totals?.count ?? 0) +
      "\nПолучено USDT: " + Number(totals?.usdt ?? 0).toFixed(6) +
      "\nКоманды: /tonauto on, /tonauto off");
  });
}
