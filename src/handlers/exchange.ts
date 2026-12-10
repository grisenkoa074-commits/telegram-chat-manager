import { InlineKeyboard } from "grammy";
import type { Bot } from "grammy";
import type { AppContext } from "../types";

const ASSETS = ["USDT","TON","BTC","ETH","LTC","BNB","TRX","USDC"] as const;
type ExchangeAsset = typeof ASSETS[number];

function isAdmin(ctx: AppContext): boolean {
  return Boolean(ctx.from && String(ctx.from.id) === ctx.env.ADMIN_ID);
}
function validStars(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount >= 1 && amount <= 1000000 ? amount : null;
}
type OrderBookResponse = { asks?: Array<[string, string]>; result?: { asks?: Array<[string, string]> } };
type TradeFeesResponse = { fees?: Array<{ symbol?: string; standard?: { taker?: string } }> };

async function getExchangeQuote(ctx: AppContext, asset: ExchangeAsset, stars: number): Promise<{ amount: string; usdValue: number; price: number; markupPct: number } | null> {
  const rateRow = await ctx.env.DB.prepare("SELECT value FROM settings WHERE key='stars_usd_rate'").first<{ value: string }>();
  const usdPerStar = Number(rateRow?.value ?? "0.01");
  const markupRow = await ctx.env.DB.prepare("SELECT value FROM settings WHERE key='exchange_markup_pct'").first<{ value: string }>();
  const markupPct = Number(markupRow?.value ?? "2");
  if (!Number.isFinite(usdPerStar) || usdPerStar <= 0 || !Number.isFinite(markupPct) || markupPct < 0 || markupPct > 25) return null;
  const usdValue = stars * usdPerStar;
  const spendableUsd = usdValue / (1 + markupPct / 100);
  if (asset === "USDT") return { amount: spendableUsd.toFixed(8).replace(/0+$/, "").replace(/\.$/, ""), usdValue, price: 1, markupPct };
  const symbol = asset + "-USDT";
  const [bookResponse, feeResponse] = await Promise.all([
    fetch("https://exchange.api.xrocket.exchange/api/v1/orderbook?symbol=" + encodeURIComponent(symbol) + "&depth=100", { headers: { Accept: "application/json" } }),
    fetch("https://exchange.api.xrocket.exchange/api/v1/trade-fees?symbols=" + encodeURIComponent(symbol), { headers: { Accept: "application/json" } })
  ]);
  if (!feeResponse.ok) throw new Error("xRocket trade fees HTTP " + feeResponse.status);
  const feeData = await feeResponse.json() as TradeFeesResponse;
  const takerFee = Number(feeData.fees?.find(item => item.symbol === symbol)?.standard?.taker);
  if (!Number.isFinite(takerFee) || takerFee < 0 || takerFee > 0.1) return null;
  if (!bookResponse.ok) throw new Error("xRocket orderbook HTTP " + bookResponse.status);
  const data = await bookResponse.json() as OrderBookResponse;
  const asks = data.asks ?? data.result?.asks ?? [];
  if (!asks.length) return null;
  const tradeBudget = spendableUsd / (1 + takerFee);
  let remainingUsd = tradeBudget, received = 0, totalCost = 0;
  for (const [priceText, sizeText] of asks) {
    const price = Number(priceText), size = Number(sizeText);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size <= 0) continue;
    const used = Math.min(remainingUsd, price * size);
    received += used / price; totalCost += used; remainingUsd -= used;
    if (remainingUsd <= 1e-10) break;
  }
  if (remainingUsd > 1e-8 || received <= 0) return null;
  return { amount: received.toFixed(8).replace(/0+$/, "").replace(/\.$/, ""), usdValue, price: totalCost / received, markupPct };
}
async function createExchangeInvoice(ctx: AppContext, asset: ExchangeAsset, stars: number, destination: "internal"|"external", address: string|null): Promise<void> {
  if (!ctx.from || !ctx.chat) return;
  const quote = await getExchangeQuote(ctx, asset, stars).catch(() => null);
  if (!quote) { await ctx.reply("Не удалось обновить котировку xRocket. Заявка не создана — попробуй позже."); return; }
  const orderId = crypto.randomUUID();
  const payload = `exchange:${ctx.from.id}:${orderId}`;
  await ctx.env.DB.prepare("INSERT INTO exchange_orders(order_id,payload,user_id,asset,stars_amount,destination,address,quoted_amount,quote_price,markup_pct,status) VALUES(?,?,?,?,?,?,?,?,?,?, 'pending_payment')")
    .bind(orderId,payload,ctx.from.id,asset,stars,destination,address,quote.amount,String(quote.price),String(quote.markupPct)).run();
  await ctx.env.DB.prepare("DELETE FROM exchange_drafts WHERE user_id=?").bind(ctx.from.id).run();
  const destinationText = destination === "internal" ? "внутренний баланс бота" : "внешний кошелёк";
  try {
    await ctx.api.sendInvoice(ctx.chat.id,"Обмен Telegram Stars → "+asset,
      `Заявка на обмен ${stars} Stars в ${asset}. Расчётная сумма: ${quote.amount} ${asset}. Маржа сервиса: ${quote.markupPct}%. Получение: ${destinationText}. Комиссия taker xRocket учтена по опубликованной ставке; изменение стакана может повлиять на фактическую сумму. Зачисление после конвертации Stars владельцем сервиса.`,
      payload,"XTR",[{label:`Заявка на обмен в ${asset}`,amount:stars}],{provider_token:""});
  } catch (error) {
    await ctx.env.DB.prepare("UPDATE exchange_orders SET status='invoice_error' WHERE order_id=? AND status='pending_payment'").bind(orderId).run();
    console.error("Could not create exchange invoice",error);
    await ctx.reply("Не удалось создать счёт Stars. Попробуй начать заново: /exchange");
  }
}

export function registerExchangeHandlers(bot: Bot): void {
  bot.command("exchangemarkup", async raw => {
    const ctx = raw as AppContext;
    if (!isAdmin(ctx)) return;
    const value = typeof ctx.match === "string" ? ctx.match.trim() : "";
    if (!value) {
      const row = await ctx.env.DB.prepare("SELECT value FROM settings WHERE key='exchange_markup_pct'").first<{value:string}>();
      await ctx.reply("Текущая маржа: " + (row?.value ?? "2") + "%. Изменить: /exchangemarkup 2");
      return;
    }
    const pct = Number(value);
    if (!Number.isFinite(pct) || pct < 0 || pct > 25 || !/^\d+(?:\.\d{1,2})?$/.test(value)) {
      await ctx.reply("Укажи маржу от 0 до 25%. Например: /exchangemarkup 2");
      return;
    }
    await ctx.env.DB.prepare("INSERT INTO settings(key,value) VALUES('exchange_markup_pct',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(String(pct)).run();
    await ctx.reply("Маржа обмена установлена: " + pct + "%.");
  });

  bot.command("xrocketstatus", async raw => {
    const ctx = raw as AppContext;
    if (!isAdmin(ctx)) return;
    if (!ctx.env.XROCKET_API_TOKEN) {
      await ctx.reply("❌ Не найден секрет XROCKET_API_TOKEN в Cloudflare. Проверь имя секрета.");
      return;
    }
    try {
      const response = await fetch("https://exchange.api.testnet.xrocket.exchange/api/v1/accounts/trading/balances", {
        method: "GET",
        headers: { "Accept": "application/json", "Authorization": `Bearer ${ctx.env.XROCKET_API_TOKEN}` }
      });
      const body = await response.text();
      if (!response.ok) {
        console.error("xRocket Testnet API returned", response.status, body.slice(0, 500));
        await ctx.reply(`❌ xRocket Testnet отклонил запрос. HTTP ${response.status}. Проверь, что токен именно от @xrocket_testnet_bot и секрет сохранён без пробелов.`);
        return;
      }
      let formatted = body;
      try { formatted = JSON.stringify(JSON.parse(body), null, 2); } catch { /* keep raw response */ }
      await ctx.reply("✅ Подключение к xRocket Testnet работает. Получен ответ балансов (только чтение):\\n\\n" + formatted.slice(0, 3000));
    } catch (error) {
      console.error("xRocket Testnet connection failed", error);
      await ctx.reply("❌ Не удалось связаться с xRocket Testnet. Попробуй позже.");
    }
  });
  bot.command("exchange", async raw => {
    const ctx=raw as AppContext;
    if(ctx.chat?.type!=="private"||!ctx.from)return;
    await ctx.env.DB.prepare("INSERT INTO exchange_drafts(user_id,stage) VALUES(?,'asset') ON CONFLICT(user_id) DO UPDATE SET asset=NULL,stage='asset',stars_amount=NULL,destination=NULL,address=NULL,updated_at=CURRENT_TIMESTAMP")
      .bind(ctx.from.id).run();
    const keyboard=new InlineKeyboard();
    for(const a of ASSETS) keyboard.text(a,"exchange:asset:"+a).row();
    await ctx.reply("🔄 ОБМЕН STARS НА КРИПТОВАЛЮТУ\n\nВыбери криптовалюту, которую хочешь получить:",{reply_markup:keyboard});
  });

  bot.callbackQuery(/^exchange:asset:(USDT|TON|BTC|ETH|LTC|BNB|TRX|USDC)$/,async raw=>{
    const ctx=raw as AppContext;
    await ctx.answerCallbackQuery();
    if(ctx.chat?.type!=="private"||!ctx.from)return;
    const selected=(ctx.callbackQuery?.data ?? "").split(":")[2] as ExchangeAsset;
    if(!ASSETS.includes(selected)){await ctx.reply("Неизвестная криптовалюта. Начни заново: /exchange");return;}
    await ctx.env.DB.prepare("INSERT INTO exchange_drafts(user_id,asset,stage) VALUES(?,?,'amount') ON CONFLICT(user_id) DO UPDATE SET asset=excluded.asset,stage='amount',stars_amount=NULL,destination=NULL,address=NULL,updated_at=CURRENT_TIMESTAMP")
      .bind(ctx.from.id,selected).run();
    await ctx.reply(`Выбрано: ${selected}.\n\nОтправь следующим сообщением целое количество Stars для обмена (например, 500). Минимум — 1 Star.`);
  });

  bot.callbackQuery(/^exchange:destination:(internal|external)$/,async raw=>{
    const ctx=raw as AppContext;
    await ctx.answerCallbackQuery();
    if(ctx.chat?.type!=="private"||!ctx.from)return;
    const draft=await ctx.env.DB.prepare("SELECT asset,stars_amount,stage FROM exchange_drafts WHERE user_id=?")
      .bind(ctx.from.id).first<{asset:ExchangeAsset;stars_amount:number;stage:string}>();
    if(!draft||draft.stage!=="destination"||!ASSETS.includes(draft.asset)){
      await ctx.reply("Заявка устарела. Начни заново: /exchange");return;
    }
    const destinationValue=(ctx.callbackQuery?.data ?? "").split(":")[2];
    if(destinationValue!=="internal"&&destinationValue!=="external"){await ctx.reply("Неизвестный способ получения. Начни заново: /exchange");return;}
    const destination=destinationValue;
    if(destination==="external"){
      if(draft.asset!=="USDT"){await ctx.reply("Автоматический внешний вывод сейчас поддерживается только для USDT в сети TON. Выбери USDT или получи другой актив на внутренний баланс.");return;}
      await ctx.env.DB.prepare("UPDATE exchange_drafts SET stage='address',destination='external',updated_at=CURRENT_TIMESTAMP WHERE user_id=?").bind(ctx.from.id).run();
      await ctx.reply(`Отправь адрес внешнего кошелька для ${draft.asset}. Укажи адрес в правильной сети. Проверь его внимательно: после отправки транзакцию обычно нельзя отменить.`);
      return;
    }
    await createExchangeInvoice(ctx,draft.asset,draft.stars_amount,"internal",null);
  });

  bot.on("message:text",async (raw,next)=>{
    const ctx=raw as AppContext;
    const messageText=ctx.message?.text;
    if(ctx.chat?.type!=="private"||!ctx.from||!messageText||messageText.startsWith("/")){await next();return;}
    const draft=await ctx.env.DB.prepare("SELECT asset,stage,stars_amount,destination FROM exchange_drafts WHERE user_id=?")
      .bind(ctx.from.id).first<{asset:ExchangeAsset|null;stage:string;stars_amount:number|null;destination:string|null}>();
    if(!draft){await next();return;}
    if(draft.stage==="amount"){
      const amount=validStars(messageText.trim());
      if(!amount){await ctx.reply("Нужно отправить целое число Stars от 1 до 1 000 000. Например: 500.");return;}
      if(!draft.asset||!ASSETS.includes(draft.asset)){await ctx.reply("Выбор криптовалюты потерян. Начни заново: /exchange");return;}
      let quote: { amount: string; usdValue: number; price: number; markupPct: number } | null;
      try {
        quote = await getExchangeQuote(ctx, draft.asset, amount);
      } catch (error) {
        console.error("Could not fetch xRocket market quote", error);
        await ctx.reply("Не удалось получить текущий курс xRocket. Попробуй ещё раз через минуту.");
        return;
      }
      if (!quote) {
        await ctx.reply(`Сейчас xRocket не предоставляет котировку для ${draft.asset}/USDT. Выбери другой актив командой /exchange.`);
        return;
      }
      await ctx.env.DB.prepare("UPDATE exchange_drafts SET stars_amount=?,stage='destination',updated_at=CURRENT_TIMESTAMP WHERE user_id=?")
        .bind(amount,ctx.from.id).run();
      const keyboard=new InlineKeyboard()
        .text("👛 На внутренний баланс","exchange:destination:internal").row()
        .text("📤 На внешний кошелёк","exchange:destination:external");
      const rateText = draft.asset === "USDT"
        ? "Цена USDT принята за 1 USD (ориентир)"
        : `Средняя цена покупки по стакану: ${quote.price.toFixed(8)} USDT`;
      await ctx.reply(`📊 ПРЕДВАРИТЕЛЬНЫЙ РАСЧЁТ\n\nОплата: ${amount} Stars\nКурс Stars: 1 Star = ${(quote.usdValue / amount).toFixed(4)} USD\nСтоимость: ≈ ${quote.usdValue.toFixed(4)} USD\n${rateText}\n\nОриентировочно к получению с маржой ${quote.markupPct}%: ${quote.amount} ${draft.asset}\n\nКуда зачислить ${draft.asset}?\n\nВажно: расчёт учитывает уровни ASK в стакане, комиссию taker xRocket и маржу сервиса. Изменение стакана может повлиять на фактическую сумму; итог подтверждается после конвертации.`,{reply_markup:keyboard});
      return;
    }
    if(draft.stage==="address"){
      const address=messageText.trim();
      if(!/^(?:[EU]Q[A-Za-z0-9_-]{46}|0:[0-9a-fA-F]{64})$/.test(address)){
        await ctx.reply("Нужен корректный Mainnet TON-адрес (EQ… или UQ…, 48 символов) либо raw-адрес 0:… из 64 hex-символов. Проверь сеть TON.");return;
      }
      if(!draft.asset||!draft.stars_amount){await ctx.reply("Заявка устарела. Начни заново: /exchange");return;}
      await createExchangeInvoice(ctx,draft.asset,draft.stars_amount,"external",address);
      return;
    }
    await next();
  });

  bot.command("myexchanges",async raw=>{
    const ctx=raw as AppContext;
    if(ctx.chat?.type!=="private"||!ctx.from)return;
    const rows=await ctx.env.DB.prepare("SELECT order_id,asset,stars_amount,destination,status,payout_amount,quoted_amount,payout_status,payout_error,payout_tx_hash,created_at FROM exchange_orders WHERE user_id=? ORDER BY created_at DESC LIMIT 10")
      .bind(ctx.from.id).all<{order_id:string;asset:string;stars_amount:number;destination:string;status:string;payout_amount:string|null;quoted_amount:string|null;payout_status:string|null;payout_error:string|null;payout_tx_hash:string|null;created_at:string}>();
    if(!rows.results.length){await ctx.reply("У тебя пока нет заявок на обмен. Создать: /exchange");return;}
    const labels:Record<string,string>={pending_payment:"ожидает оплаты",paid_waiting_conversion:"🧊 оплачена — ожидает конвертации/выплаты",completed:"завершена",invoice_error:"ошибка создания счёта"};
    await ctx.reply("📋 ТВОИ ЗАЯВКИ\n\n"+rows.results.map(r=>`#${r.order_id.slice(0,8)} · ${r.stars_amount} Stars → ${r.asset}\nПолучение: ${r.destination==="internal"?"внутренний баланс":"внешний кошелёк"}\nОриентир: ${r.quoted_amount??'уточняется'} ${r.asset}\nСтатус: ${labels[r.status]??r.status}${r.payout_status?"\nВыплата: "+r.payout_status:""}${r.payout_error?"\nПричина: "+r.payout_error:""}${r.payout_amount?"\nСумма выплаты: "+r.payout_amount+" "+r.asset:""}${r.payout_tx_hash?"\nХэш: "+r.payout_tx_hash:""}`).join("\n\n"));
  });

  bot.command("exchangeorders",async raw=>{
    const ctx=raw as AppContext;
    if(!isAdmin(ctx))return;
    const rows=await ctx.env.DB.prepare("SELECT order_id,user_id,asset,stars_amount,destination,address,quoted_amount,markup_pct,status,payout_status,payout_error,payout_tx_hash,created_at FROM exchange_orders WHERE status IN ('paid_waiting_conversion','pending_payment') ORDER BY created_at ASC LIMIT 30")
      .all<{order_id:string;user_id:number;asset:string;stars_amount:number;destination:string;address:string|null;quoted_amount:string|null;markup_pct:string|null;status:string;payout_status:string|null;payout_error:string|null;payout_tx_hash:string|null;created_at:string}>();
    if(!rows.results.length){await ctx.reply("Активных заявок на обмен нет.");return;}
    await ctx.reply("🔄 ЗАЯВКИ НА ОБМЕН\n\n"+rows.results.map(r=>[`#${r.order_id.slice(0,8)} · ${r.status}`,`Пользователь: ${r.user_id}`,`Оплачено: ${r.stars_amount} Stars → ${r.asset}`,`Расчёт: ${r.quoted_amount??'не сохранён'} ${r.asset} (маржа ${r.markup_pct??'—'}%)`,`Получение: ${r.destination==="internal"?"внутренний баланс":"внешний кошелёк"}`,r.address?`Адрес: ${r.address}`:"",r.status==="pending_payment"?"Ожидает оплаты":r.destination==="external"&&r.asset==="USDT"?`Автовыплата: ${r.payout_status??"ожидает обработки"}${r.payout_error?" · "+r.payout_error:""}${r.payout_tx_hash?" · TX "+r.payout_tx_hash:""}`:`Автозачисление: ${r.payout_status??"ожидает ликвидности TON → USDT"}${r.payout_error?" · "+r.payout_error:""}`].filter(Boolean).join("\n")).join("\n\n"));
  });

  bot.command("exchangecomplete",async raw=>{
    const ctx=raw as AppContext;
    if(!isAdmin(ctx))return;
    const parts=(typeof ctx.match==="string"?ctx.match:"").trim().split(/\s+/);
    const shortId=parts[0]??"", amount=parts[1]??"";
    if(!/^[a-f0-9]{8}$/i.test(shortId)||!/^\d+(?:\.\d{1,8})?$/.test(amount)||Number(amount)<=0){
      await ctx.reply("Формат: /exchangecomplete ID СУММА\nПример: /exchangecomplete 12ab34cd 9.5");return;
    }
    const order=await ctx.env.DB.prepare("SELECT order_id,user_id,asset,destination,status FROM exchange_orders WHERE substr(order_id,1,8)=? COLLATE NOCASE")
      .bind(shortId).first<{order_id:string;user_id:number;asset:string;destination:string;status:string}>();
    if(!order||order.status!=="paid_waiting_conversion"){await ctx.reply("Оплаченная активная заявка с таким ID не найдена.");return;}
    if(order.destination==="external"&&order.asset==="USDT"){await ctx.reply("Эта заявка обрабатывается автоматически. Не закрывай её вручную. Проверить состояние: /myexchanges.");return;}
    let updatedChanges=0;
    if(order.destination==="internal"){
      const results=await ctx.env.DB.batch([
        ctx.env.DB.prepare("UPDATE exchange_orders SET status='completed',payout_amount=?,completed_at=CURRENT_TIMESTAMP WHERE order_id=? AND status='paid_waiting_conversion'").bind(amount,order.order_id),
        ctx.env.DB.prepare("INSERT OR IGNORE INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT user_id,asset,?,'stars_exchange',order_id FROM exchange_orders WHERE order_id=? AND status='completed' AND changes()=1").bind(amount,order.order_id),
        ctx.env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='stars_exchange' AND reference_id=? AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP").bind(order.order_id)
      ]);
      updatedChanges=results[0].meta.changes;
    }else{
      const updated=await ctx.env.DB.prepare("UPDATE exchange_orders SET status='completed',payout_amount=?,completed_at=CURRENT_TIMESTAMP WHERE order_id=? AND status='paid_waiting_conversion'")
        .bind(amount,order.order_id).run();
      updatedChanges=updated.meta.changes;
    }
    if(updatedChanges!==1){await ctx.reply("Заявка уже обработана.");return;}
    if(order.destination==="internal"){
      await ctx.reply(`✅ Заявка #${shortId} завершена. На внутренний баланс пользователя зачислено ${amount} ${order.asset}.`);
      await ctx.api.sendMessage(order.user_id,`✅ Обмен завершён! На твой внутренний баланс зачислено ${amount} ${order.asset}. Проверить: /wallet`);
    }else{
      await ctx.reply(`Заявка #${shortId} отмечена завершённой. Убедись, что ${amount} ${order.asset} действительно отправлены на внешний адрес, прежде чем закрывать заявку.`);
      await ctx.api.sendMessage(order.user_id,`✅ Заявка на обмен #${shortId} отмечена завершённой. Сумма: ${amount} ${order.asset}. Проверь внешний кошелёк.`);
    }
  });
}
