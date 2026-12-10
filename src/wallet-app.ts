import type { Env } from "./types";

const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta name="theme-color" content="#111827"><title>Кошелёк</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
:root{color-scheme:dark;--bg:var(--tg-theme-bg-color,#111827);--card:var(--tg-theme-secondary-bg-color,#1f2937);--text:var(--tg-theme-text-color,#f9fafb);--muted:var(--tg-theme-hint-color,#9ca3af);--accent:var(--tg-theme-button-color,#3b82f6)}
*{box-sizing:border-box}body{margin:0;padding:20px;background:var(--bg);color:var(--text);font:16px system-ui,-apple-system,sans-serif}.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px}.eyebrow{font-size:12px;color:var(--muted);letter-spacing:.08em}.hero{background:linear-gradient(135deg,#243b63,#172554);padding:22px;border-radius:22px;margin-bottom:18px}.hero .value{font-size:32px;font-weight:750;margin:8px 0}.muted{color:var(--muted);font-size:13px}.actions{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:16px 0}.btn{border:0;border-radius:14px;padding:14px;background:var(--accent);color:white;font-weight:650;font-size:15px}.btn.secondary{background:var(--card);color:var(--text)}.card{background:var(--card);border-radius:18px;padding:16px;margin:12px 0}.row{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:11px 0;border-bottom:1px solid #ffffff12}.row:last-child{border:0}.coin{font-weight:650}.amount{font-variant-numeric:tabular-nums;text-align:right}.section{font-size:15px;font-weight:700;margin:22px 2px 8px}.field{width:100%;padding:13px;border:1px solid #ffffff22;border-radius:12px;background:var(--bg);color:var(--text);font-size:16px;margin:7px 0 12px}#deposit{display:none}.notice{padding:12px;border-radius:12px;background:#f59e0b20;color:#fbbf24;font-size:13px;margin-top:12px}button:disabled{opacity:.55}
</style></head>
<body>
<div class="top"><div><div class="eyebrow">TELEGRAM CRYPTO WALLET</div><h2 style="margin:3px 0">Мой кошелёк</h2></div><div id="status" class="muted">Загрузка…</div></div>
<div class="hero"><div class="muted">Ваш внутренний баланс</div><div class="value" id="total">—</div><div class="muted">Активы хранятся на балансе сервиса</div></div>
<div class="actions"><button class="btn" onclick="showDeposit()">＋ Пополнить</button><button class="btn secondary" onclick="load()">↻ Обновить</button></div>
<div id="deposit" class="card"><b>Пополнение баланса</b><label class="muted" for="depositMethod">Способ оплаты</label><select class="field" id="depositMethod" onchange="updateDepositAssets()"><option value="cryptobot">В Crypto Bot</option><option value="stars">Telegram Stars</option></select><label class="muted" for="asset">Валюта зачисления</label><select class="field" id="asset"><option>USDT</option><option>TON</option><option>BTC</option><option>ETH</option><option>LTC</option><option>BNB</option><option>TRX</option><option>USDC</option></select><label class="muted" for="amount">Сумма</label><input class="field" id="amount" type="number" min="0.00000001" step="any" placeholder="Например, 10"><button class="btn" style="width:100%" onclick="createDeposit()">Создать счёт</button><div id="depositResult"></div></div>
<div class="section">Мои активы</div><div class="card" id="balances"><div class="muted">Загрузка баланса…</div></div>
<div class="section">Последние операции</div><div class="card" id="history"><div class="muted">Загрузка истории…</div></div>
<div class="notice">Crypto Bot: баланс зачисляется после подтверждения оплаты. Telegram Stars: выберите USD или USDT, затем оплатите счёт в чате с ботом. Не отправляйте средства на адреса, не показанные в счёте.</div>
<script>
const tg=window.Telegram?.WebApp;tg?.ready();tg?.expand();
const initData=tg?.initData||"";
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
async function api(path,body){const r=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"tma "+initData},body:JSON.stringify(body||{})});const d=await r.json();if(!r.ok)throw new Error(d.error||"Ошибка запроса");return d}
function showDeposit(){document.getElementById("deposit").style.display="block";updateDepositAssets();document.getElementById("deposit").scrollIntoView({behavior:"smooth"})}
function updateDepositAssets(){const sel=document.getElementById("asset");const stars=document.getElementById("depositMethod").value==="stars";const options=stars?["USD","USDT"]:["USDT","TON","BTC","ETH","LTC","BNB","TRX","USDC"];const old=sel.value;sel.innerHTML=options.map(x=>"<option>"+x+"</option>").join("");if(options.includes(old))sel.value=old;document.getElementById("depositResult").textContent=stars?"Оплата Stars зачисляет USD или USDT на внутренний баланс.":"Оплата проходит через Crypto Bot."}
async function load(){try{document.getElementById("status").textContent="Обновление…";const d=await api("/api/wallet");document.getElementById("balances").innerHTML=d.balances.length?d.balances.map(x=>'<div class="row"><div class="coin">'+esc(x.asset)+'</div><div class="amount">'+esc(x.amount)+'</div></div>').join(""):'<div class="muted">Пока нет средств. Пополните баланс.</div>';document.getElementById("total").textContent=d.balances.length?d.balances.map(x=>Number(x.amount).toLocaleString("en-US",{maximumFractionDigits:8})+" "+x.asset).join(" · "):"0";document.getElementById("history").innerHTML=d.history.length?d.history.map(x=>'<div class="row"><div><b>'+esc(x.entry_type)+'</b><div class="muted">'+esc(x.created_at)+'</div></div><div class="amount">'+esc(x.amount)+' '+esc(x.asset)+'</div></div>').join(""):'<div class="muted">Операций пока нет.</div>';document.getElementById("status").textContent="Обновлено"}catch(e){document.getElementById("status").textContent="Ошибка";document.getElementById("balances").textContent=e.message}}
async function createDeposit(){const button=document.querySelector("#deposit button");const out=document.getElementById("depositResult");const method=document.getElementById("depositMethod").value;button.disabled=true;out.textContent="Создаём счёт…";try{if(method==="stars"){const d=await api("/api/deposit-stars",{asset:document.getElementById("asset").value,amount:document.getElementById("amount").value});out.textContent=d.message||"Счёт Stars отправлен в чат с ботом. Открой Telegram и оплати его.";}else{const d=await api("/api/deposit",{asset:document.getElementById("asset").value,amount:document.getElementById("amount").value});out.innerHTML='<a href="'+esc(d.url)+'" target="_blank" style="color:var(--tg-theme-link-color,#60a5fa);font-weight:700">Перейти к оплате</a>';tg?.openLink(d.url)}}catch(e){out.textContent=e.message}finally{button.disabled=false}}
load();
</script></body></html>`;

async function verifyInitData(initData: string, botToken: string): Promise<Record<string,string> | null> {
  if (!initData || initData.length > 8192) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  const authDate = Number(params.get("auth_date"));
  if (!hash || !Number.isFinite(authDate) || Date.now()/1000-authDate > 86400 || authDate > Date.now()/1000+60) return null;
  const pairs = [...params.entries()].filter(([k])=>k!=="hash").sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+"="+v);
  const encoder = new TextEncoder();
  const hmac = async (keyBytes: Uint8Array, data: string) => {
    const keyBuffer = new ArrayBuffer(keyBytes.byteLength);
    new Uint8Array(keyBuffer).set(keyBytes);
    const key = await crypto.subtle.importKey("raw",keyBuffer,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode(data)));
  };
  const secret = await hmac(encoder.encode("WebAppData"),botToken);
  const digest = await hmac(secret,pairs.join("\n"));
  const expected = [...digest].map(b=>b.toString(16).padStart(2,"0")).join("");
  if (expected.length!==hash.length) return null;
  let diff=0;for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^hash.toLowerCase().charCodeAt(i);
  if(diff!==0)return null;
  return Object.fromEntries(params.entries());
}

async function authorizedUser(request: Request, env: Env): Promise<number | null> {
  const auth=request.headers.get("Authorization")||"";
  if(!auth.startsWith("tma "))return null;
  const data=await verifyInitData(auth.slice(4),env.BOT_TOKEN);
  if(!data?.user)return null;
  try {
    const user=JSON.parse(data.user) as {id?:number};
    if(!Number.isSafeInteger(user.id))return null;
    // Доступ к кошельку открыт всем пользователям бота; проверяем только подлинную подпись Telegram.
    return user.id as number;
  }catch{return null;}
}

function json(data: unknown,status=200): Response {
  return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
}
type CryptoResponse<T>={ok:boolean;result?:T;error?:{name?:string}};
async function cryptoPay<T>(env:Env,method:string,params:Record<string,unknown>):Promise<T>{
  if(!env.CRYPTO_PAY_TOKEN)throw new Error("Crypto Pay не настроен.");
  const r=await fetch("https://pay.crypt.bot/api/"+method,{method:"POST",headers:{"Content-Type":"application/json","Crypto-Pay-API-Token":env.CRYPTO_PAY_TOKEN},body:JSON.stringify(params)});
  const d=await r.json() as CryptoResponse<T>;
  if(!r.ok||!d.ok||!d.result)throw new Error(d.error?.name||"Ошибка Crypto Pay");
  return d.result;
}

export async function handleWalletAppRequest(request:Request,env:Env):Promise<Response>{
  const url=new URL(request.url);
  if(url.pathname==="/app"&&request.method==="GET")return new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
  if(url.pathname!=="/api/wallet"&&url.pathname!=="/api/deposit"&&url.pathname!=="/api/deposit-stars")return json({error:"Not found"},404);
  if(request.method!=="POST")return json({error:"Method not allowed"},405);
  const userId=await authorizedUser(request,env);
  if(!userId)return json({error:"Не удалось проверить Telegram. Откройте Mini App из меню бота."},401);
  if(url.pathname==="/api/wallet"){
    const [balances,history]=await Promise.all([
      env.DB.prepare("SELECT asset,amount FROM wallet_balances WHERE user_id=? AND CAST(amount AS REAL)>0 ORDER BY asset").bind(userId).all<{asset:string;amount:string}>(),
      env.DB.prepare("SELECT asset,amount,entry_type,created_at FROM wallet_ledger WHERE user_id=? ORDER BY id DESC LIMIT 15").bind(userId).all<{asset:string;amount:string;entry_type:string;created_at:string}>()
    ]);
    return json({balances:balances.results,history:history.results});
  }
  if(url.pathname==="/api/deposit-stars"){
    let payload="";
    try{
      const body=await request.json() as {asset?:string;amount?:string};
      const asset=(body.asset||"").toUpperCase();
      const amount=String(body.amount||"");
      if(!["USD","USDT"].includes(asset)||!/^\\d+(?:\\.\\d{1,8})?$/.test(amount)||!Number.isFinite(Number(amount))||Number(amount)<=0||Number(amount)>100000)return json({error:"Для пополнения Stars выберите USD или USDT и укажите корректную сумму."},400);
      const rateRow=await env.DB.prepare("SELECT value FROM settings WHERE key='stars_usd_rate'").first<{value:string}>();
      const usdPerStar=Number(rateRow?.value??"0.01");
      if(!Number.isFinite(usdPerStar)||usdPerStar<=0)return json({error:"Курс Stars пока не настроен."},503);
      const stars=Math.ceil(Number(amount)/usdPerStar);
      if(!Number.isSafeInteger(stars)||stars<1||stars>1000000)return json({error:"Сумма превышает лимит одного платежа Stars."},400);
      payload="walletdeposit:"+userId+":"+crypto.randomUUID();
      await env.DB.prepare("INSERT INTO stars_deposits(payload,user_id,asset,amount,stars_amount,status) VALUES(?,?,?,?,?,'pending')").bind(payload,userId,asset,amount,stars).run();
      const telegramResponse=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/sendInvoice",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:userId,title:"Пополнение внутреннего баланса",description:"Зачисление "+amount+" "+asset+". Курс: 1 Star = "+usdPerStar.toFixed(4)+" USD.",payload,currency:"XTR",prices:[{label:"Пополнение на "+amount+" "+asset,amount:stars}],provider_token:""})});
      const telegramData=await telegramResponse.json() as {ok:boolean;description?:string};
      if(!telegramResponse.ok||!telegramData.ok)throw new Error(telegramData.description||"Telegram не смог отправить счёт.");
      return json({ok:true,message:"Счёт на "+stars+" Stars отправлен в чат с ботом. Открой Telegram и оплати его."});
    }catch(e){
      if(payload)await env.DB.prepare("UPDATE stars_deposits SET status='failed' WHERE payload=? AND status='pending'").bind(payload).run();
      return json({error:e instanceof Error?e.message:"Не удалось создать счёт Stars."},502);
    }
  }
  try{
    const body=await request.json() as {asset?:string;amount?:string};
    const asset=(body.asset||"").toUpperCase();
    const amount=String(body.amount||"");
    if(!["USDT","TON","BTC","ETH","LTC","BNB","TRX","USDC"].includes(asset)||!/^\d+(?:\.\d{1,8})?$/.test(amount)||!Number.isFinite(Number(amount))||Number(amount)<=0)return json({error:"Проверьте валюту и сумму."},400);
    const payload="deposit:"+userId+":"+crypto.randomUUID();
    const invoice=await cryptoPay<{invoice_id:number;pay_url:string;bot_invoice_url?:string;mini_app_invoice_url?:string}>(env,"createInvoice",{asset,amount,payload,description:"Пополнение баланса Telegram Wallet",allow_comments:false,allow_anonymous:false});
    const paymentUrl=invoice.bot_invoice_url||invoice.pay_url||invoice.mini_app_invoice_url;
    if(!paymentUrl)return json({error:"Crypto Pay не вернул ссылку."},502);
    await env.DB.prepare("INSERT INTO crypto_deposits(invoice_id,user_id,asset,amount,payload,status) VALUES(?,?,?,?,?,'pending')").bind(invoice.invoice_id,userId,asset,amount,payload).run();
    return json({url:paymentUrl,invoice_id:invoice.invoice_id});
  }catch(e){return json({error:e instanceof Error?e.message:"Не удалось создать счёт."},502);}
}
