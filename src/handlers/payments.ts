import type { Bot } from "grammy";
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
    const premium = /^premium:(\d+):[0-9a-f-]{36}$/i.exec(query.invoice_payload);
    if (premium) {
      const valid = Number(premium[1])===query.from.id && query.currency==="XTR" && query.total_amount===PREMIUM_STARS;
      if (!valid) { await ctx.answerPreCheckoutQuery(false,"Счёт недействителен. Открой меню и создай новый."); return; }
      await ctx.answerPreCheckoutQuery(true);
      return;
    }
    const exchange = await ctx.env.DB.prepare("SELECT user_id,stars_amount,status FROM exchange_orders WHERE payload=?")
      .bind(query.invoice_payload).first<{user_id:number;stars_amount:number;status:string}>();
    if (exchange) {
      const validExchange = exchange.user_id===query.from.id && exchange.status==="pending_payment" && query.currency==="XTR" && query.total_amount===exchange.stars_amount;
      if (!validExchange) { await ctx.answerPreCheckoutQuery(false,"Заявка на обмен недействительна. Создай новую через /exchange."); return; }
      await ctx.answerPreCheckoutQuery(true);
      return;
    }
    const deposit = await ctx.env.DB.prepare("SELECT user_id,stars_amount,status FROM stars_deposits WHERE payload=?")
      .bind(query.invoice_payload).first<{user_id:number;stars_amount:number;status:string}>();
    const validDeposit = Boolean(deposit && deposit.user_id===query.from.id && deposit.status==="pending" && query.currency==="XTR" && query.total_amount===deposit.stars_amount);
    if (!validDeposit) { await ctx.answerPreCheckoutQuery(false,"Счёт пополнения недействителен или уже использован. Создай новый: /depositstars"); return; }
    await ctx.answerPreCheckoutQuery(true);
  });

  bot.on("message:successful_payment", async rawCtx => {
    const ctx = rawCtx as AppContext;
    const payment = ctx.message?.successful_payment;
    if (!payment || !ctx.from) return;
    const deposit = await ctx.env.DB.prepare("SELECT user_id,asset,amount,stars_amount,status FROM stars_deposits WHERE payload=?")
      .bind(payment.invoice_payload).first<{user_id:number;asset:string;amount:string;stars_amount:number;status:string}>();
    if (deposit) {
      if (deposit.user_id!==ctx.from.id || deposit.status!=="pending" || payment.currency!=="XTR" || payment.total_amount!==deposit.stars_amount) {
        console.error("Unexpected wallet Stars payment", {userId:ctx.from.id,payload:payment.invoice_payload});
        return;
      }
      await ctx.env.DB.batch([
        ctx.env.DB.prepare("UPDATE stars_deposits SET status='paid',telegram_payment_charge_id=?,paid_at=CURRENT_TIMESTAMP WHERE payload=? AND user_id=? AND status='pending' AND stars_amount=?")
          .bind(payment.telegram_payment_charge_id,payment.invoice_payload,ctx.from.id,payment.total_amount),
        ctx.env.DB.prepare("INSERT OR IGNORE INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT user_id,asset,amount,'stars_deposit',telegram_payment_charge_id FROM stars_deposits WHERE payload=? AND status='paid' AND telegram_payment_charge_id=? AND changes()=1")
          .bind(payment.invoice_payload,payment.telegram_payment_charge_id),
        ctx.env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='stars_deposit' AND reference_id=? AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP")
          .bind(payment.telegram_payment_charge_id)
      ]);
      await ctx.reply("✅ Оплата Stars прошла! На внутренний баланс зачислено "+deposit.amount+" "+deposit.asset+". Проверить: /wallet");
      try { await ctx.api.sendMessage(Number(ctx.env.ADMIN_ID),["💳 ПОПОЛНЕНИЕ БАЛАНСА ЧЕРЕЗ TELEGRAM STARS", "Сумма: "+deposit.amount+" "+deposit.asset, "Оплачено: "+payment.total_amount+" Stars", "Пользователь: "+ctx.from.first_name, "Telegram ID: "+ctx.from.id].join("\n")); }
      catch(error) { console.error("Could not notify about Stars deposit",error); }
      return;
    }
    const exchange = await ctx.env.DB.prepare("SELECT order_id,user_id,asset,stars_amount,destination,address,quoted_amount,status FROM exchange_orders WHERE payload=?")
      .bind(payment.invoice_payload).first<{order_id:string;user_id:number;asset:string;stars_amount:number;destination:string;address:string|null;quoted_amount:string|null;status:string}>();
    if (exchange) {
      if (exchange.user_id!==ctx.from.id || exchange.status!=="pending_payment" || payment.currency!=="XTR" || payment.total_amount!==exchange.stars_amount) {
        console.error("Unexpected exchange Stars payment", {userId:ctx.from.id,payload:payment.invoice_payload});
        return;
      }
      const updated = await ctx.env.DB.prepare("UPDATE exchange_orders SET status='paid_waiting_conversion',telegram_payment_charge_id=?,paid_at=CURRENT_TIMESTAMP WHERE order_id=? AND user_id=? AND status='pending_payment' AND stars_amount=?")
        .bind(payment.telegram_payment_charge_id,exchange.order_id,ctx.from.id,payment.total_amount).run();
      if (updated.meta.changes!==1) {
        await ctx.reply("⭐ Этот платёж уже зарегистрирован. Проверить заявку: /myexchanges");
        return;
      }
      await ctx.reply("✅ Оплата Stars получена. Заявка #"+exchange.order_id.slice(0,8)+" принята.\n\n🧊 Сумма "+(exchange.quoted_amount??"") +" "+exchange.asset+" зарезервирована по предварительной котировке. Сначала владелец сервиса должен вручную вывести Stars в TON на адрес сервиса через Fragment. После поступления TON система автоматически обменяет его на USDT и купит выбранный актив на xRocket. До завершения покупки это не доступный баланс.\n\nСтатус: /myexchanges");
      try {
        await ctx.api.sendMessage(Number(ctx.env.ADMIN_ID),[
          "🔄 НОВАЯ ЗАЯВКА НА ОБМЕН STARS",
          "Заявка: "+exchange.order_id.slice(0,8),
          "Получено: "+payment.total_amount+" Stars",
          "Актив: "+exchange.asset,
          "Получатель: "+(exchange.destination==="internal"?"внутренний баланс":"внешний кошелёк"),
          exchange.address ? "Адрес: "+exchange.address : "",
          "Пользователь: "+ctx.from.first_name+(ctx.from.username?" @"+ctx.from.username:""),
          "Telegram ID: "+ctx.from.id,
          "Charge ID: "+payment.telegram_payment_charge_id
        ].filter(Boolean).join("\n"));
      } catch(error) { console.error("Could not notify admin about exchange order",error); }
      return;
    }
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
