import type { Env } from "../types";

export type StarsDepositQuote = {
  stars: number;
  usdCost: number;
  usdPerAsset: number;
  usdPerStar: number;
  markupPct: number;
};

function findAssetRate(data: unknown, asset: string): number | null {
  const numeric = (value: unknown): number | null => {
    const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const visit = (value: unknown, depth: number): number | null => {
    if (depth > 8 || value === null || typeof value !== "object") return null;
    if (Array.isArray(value)) {
      for (const item of value) { const found = visit(item, depth + 1); if (found) return found; }
      return null;
    }
    const row = value as Record<string, unknown>;
    const code = String(row.asset ?? row.code ?? row.symbol ?? row.currency ?? row.crypto ?? "").toUpperCase();
    if (code === asset) {
      for (const key of ["rate", "price", "usdRate", "usd_rate", "value", "usd", "currentRate"]) {
        const found = numeric(row[key]); if (found) return found;
      }
    }
    const direct = numeric(row[asset]);
    if (direct) return direct;
    for (const [key, child] of Object.entries(row)) {
      if (key.toUpperCase() === asset) {
        const directValue = numeric(child); if (directValue) return directValue;
        if (child && typeof child === "object") {
          const nested = child as Record<string, unknown>;
          for (const field of ["rate", "price", "usdRate", "usd_rate", "value", "usd"]) {
            const found = numeric(nested[field]); if (found) return found;
          }
        }
      }
    }
    for (const child of Object.values(row)) { const found = visit(child, depth + 1); if (found) return found; }
    return null;
  };
  return visit(data, 0);
}

export async function quoteStarsDeposit(env: Env, asset: "USD" | "USDT", amount: number): Promise<StarsDepositQuote> {
  const [rateRow, markupRow] = await Promise.all([
    env.DB.prepare("SELECT value FROM settings WHERE key='stars_usd_rate'").first<{value:string}>(),
    env.DB.prepare("SELECT value FROM settings WHERE key='deposit_markup_pct'").first<{value:string}>()
  ]);
  const usdPerStar = Number(rateRow?.value ?? "0.01");
  const markupPct = Number(markupRow?.value ?? "5");
  if (!Number.isFinite(usdPerStar) || usdPerStar <= 0 || !Number.isFinite(markupPct) || markupPct < 0 || markupPct > 25) {
    throw new Error("Настройки курса пополнения некорректны. Обратись к администратору.");
  }
  let usdPerAsset = 1;
  if (asset === "USDT") {
    const response = await fetch("https://exchange.api.xrocket.exchange/api/v1/rates?base=USD&assets=USDT", {
      headers: { Accept: "application/json" }
    });
    if (!response.ok) throw new Error("xRocket временно не отдаёт курс USDT. Попробуй создать счёт позже.");
    const rate = findAssetRate(await response.json(), "USDT");
    if (!rate || rate < 0.5 || rate > 1.5) throw new Error("Не удалось безопасно определить текущий курс USDT на xRocket. Счёт не создан.");
    usdPerAsset = rate;
  }
  const usdCost = amount * usdPerAsset;
  const stars = Math.ceil(usdCost * (1 + markupPct / 100) / usdPerStar);
  if (!Number.isSafeInteger(stars) || stars < 1 || stars > 1000000) {
    throw new Error("Сумма превышает лимит одного платежа Stars.");
  }
  return { stars, usdCost, usdPerAsset, usdPerStar, markupPct };
}
