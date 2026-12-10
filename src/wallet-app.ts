import type { Env } from "./types";
import { quoteStarsDeposit } from "./services/pricing";

const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta name="theme-color" content="#101827"><title>Кошелёк</title>
<style>
:root{color-scheme:dark;--bg:var(--tg-theme-bg-color,#0c1422);--panel:var(--tg-theme-secondary-bg-color,#172337);--text:var(--tg-theme-text-color,#f5f7fb);--muted:var(--tg-theme-hint-color,#91a0b5);--accent:var(--tg-theme-button-color,#4b8cff);--line:#ffffff12}
*{box-sizing:border-box}body{margin:0;padding:18px 16px 34px;min-height:100vh;background:var(--bg);background-image:radial-gradient(ellipse at 100% 0%,#4369b21c,transparent 36%);color:var(--text);font:15px -apple-system,BlinkMacSystemFont,system-ui,sans-serif}
header{display:flex;align-items:center;justify-content:space-between;margin:4px 2px 18px}.brand{display:flex;align-items:center;gap:11px}.logo{width:42px;height:42px;border-radius:15px;background:linear-gradient(145deg,#57a3ff,#6259e8);display:grid;place-items:center;font-size:21px;box-shadow:0 8px 24px #3869d944}.brand h1{font-size:19px;margin:0;font-weight:750}.sub{color:var(--muted);font-size:12px;margin-top:3px}.status{font-size:11px;color:var(--muted)}
.hero{position:relative;overflow:hidden;padding:23px;border-radius:24px;background:radial-gradient(circle at 90% 0%,#4a72d855,transparent 42%),linear-gradient(135deg,#203d68,#17284b 70%,#1d2450);border:1px solid #ffffff14;box-shadow:0 16px 40px #0003}.hero-top{display:flex;justify-content:space-between;align-items:center}.hero-label{font-size:13px;color:#c4d5ef}.pill{font-size:11px;padding:6px 9px;border-radius:30px;background:#ffffff16;color:#dce8ff}.hero-title{font-size:26px;font-weight:800;letter-spacing:-.7px;margin:16px 0 4px}.hero-note{font-size:12px;color:#c1d2ed}
.actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:14px 0 22px}.action{transition:transform .16s ease,border-color .16s ease;box-shadow:0 8px 24px #00000012;border:1px solid var(--line);border-radius:17px;padding:14px 12px;background:var(--panel);color:var(--text);text-align:left;display:flex;gap:11px;align-items:center;font:inherit;font-weight:650;min-height:66px}.action:active{transform:scale(.98)}.action .ico{width:38px;height:36px;border-radius:12px;background:#ffffff10;display:grid;place-items:center;font-size:19px}.action.primary{background:var(--accent);border-color:transparent;color:#fff}.action.primary .ico{background:#ffffff20}
.section-head{display:flex;align-items:center;justify-content:space-between;margin:21px 2px 9px}.section-head h2{font-size:16px;margin:0;font-weight:750}.link{border:0;background:none;color:var(--accent);font:inherit;font-size:12px;padding:5px}
.panel{background:linear-gradient(145deg,var(--panel),color-mix(in srgb,var(--panel) 86%,#547dff 14%));border:1px solid var(--line);border-radius:19px;padding:4px 15px}.asset-row,.history-row{display:flex;align-items:center;gap:12px;padding:13px 0;border-bottom:1px solid var(--line)}.asset-row:last-child,.history-row:last-child{border:0}.coin-icon{width:39px;height:39px;border-radius:50%;display:grid;place-items:center;background:#ffffff10;font-size:17px;font-weight:800}.asset-main{flex:1;min-width:0}.asset-name{font-weight:700}.asset-symbol{font-size:11px;color:var(--muted);margin-top:3px}.asset-amount{text-align:right;font-weight:700;font-variant-numeric:tabular-nums}.empty{padding:23px 10px;text-align:center;color:var(--muted);font-size:13px}
.sheet{display:none;position:fixed;inset:0;z-index:100;min-height:100vh;min-height:100dvh;overflow-y:auto;overscroll-behavior:contain;background:var(--bg);border:0;border-radius:0;padding:24px 18px 42px;margin:0}.sheet h3{font-size:21px;letter-spacing:-.4px}.sheet .close{float:none;display:inline-flex;align-items:center;gap:7px;margin:0 0 22px;padding:9px 13px;background:var(--panel);border:1px solid var(--line);font-size:13px;font-weight:650;color:var(--text)}.sheet .submit{box-shadow:0 8px 22px #3869d933}.sheet h3{margin:0 0 5px;font-size:17px}.sheet-desc{font-size:12px;color:var(--muted);margin-bottom:13px}.label{display:block;color:var(--muted);font-size:12px;margin:12px 0 6px}.field{width:100%;padding:13px 14px;border:1px solid var(--line);border-radius:13px;background:var(--bg);color:var(--text);font-size:15px;outline:none}.field:focus{border-color:var(--accent)}.submit{width:100%;border:0;border-radius:14px;background:var(--accent);color:white;padding:14px;font-size:15px;font-weight:750;margin-top:12px}.submit:disabled{opacity:.5}.close{float:right;border:0;background:#ffffff12;color:var(--muted);border-radius:20px;padding:5px 9px}
.notice{font-size:11px;line-height:1.5;color:var(--muted);padding:13px 4px 0}.result{font-size:12px;line-height:1.5;margin-top:10px;overflow-wrap:anywhere}.tabs{display:flex;gap:6px;padding:4px;background:var(--panel);border-radius:14px;margin:16px 0}.tab{flex:1;border:0;background:transparent;color:var(--muted);border-radius:10px;padding:10px;font:inherit;font-size:13px}.tab.active{background:#ffffff12;color:var(--text);font-weight:700}.hidden{display:none!important}
</style></head>
<body>
<header><div class="brand"><div class="logo">◈</div><div><h1>Кошелёк</h1><div class="sub">Ваши цифровые активы</div></div></div><div class="status" id="status">Загрузка…</div></header>
<section class="hero"><div class="hero-top"><div class="hero-label">Балансы</div><div class="pill" id="assetCount">— активов</div></div><div class="hero-title" id="total">Загружаем…</div><div class="hero-note">Внутренний баланс · обновляется автоматически по запросу</div></section>
<div class="actions"><button class="action primary" onclick="openSheet('deposit')"><span class="ico">＋</span><span>Пополнить</span></button><button class="action" onclick="openSheet('withdraw')"><span class="ico">↗</span><span>Вывести USDT</span></button><button class="action" onclick="openSheet('send')"><span class="ico">🎁</span><span>Отправить чек</span></button><button class="action" onclick="openSheet('addresses')"><span class="ico">▤</span><span>Адресная книга</span></button></div>
<div class="sheet" id="deposit"><button class="close" onclick="closeSheets()">← Назад</button><h3>Пополнение</h3><div class="sheet-desc">Выберите способ и валюту зачисления.</div><label class="label" for="depositMethod">Способ оплаты</label><select class="field" id="depositMethod" onchange="updateDepositAssets()"><option value="cryptobot">Crypto Bot</option><option value="stars">Telegram Stars</option></select><label class="label" for="asset">Получить на баланс</label><select class="field" id="asset"><option>USDT</option><option>TON</option><option>BTC</option><option>ETH</option><option>LTC</option><option>BNB</option><option>TRX</option><option>USDC</option></select><label class="label" for="amount">Сумма</label><input class="field" id="amount" type="number" min="0.00000001" step="any" placeholder="Например, 10"><button class="submit" id="depositSubmit" onclick="createDeposit()">Продолжить</button><div class="result" id="depositResult"></div></div>
<div class="sheet" id="withdraw"><button class="close" onclick="closeSheets()">← Назад</button><h3>Вывод USDT</h3><div class="sheet-desc">Автоматическая отправка на внешний адрес в сети TON.</div><label class="label" for="withdrawAmount">Сумма USDT</label><input class="field" id="withdrawAmount" type="number" min="0.1" step="any" placeholder="Например, 5"><label class="label" for="withdrawAddress">TON-адрес получателя</label><input class="field" id="withdrawAddress" type="text" autocomplete="off" placeholder="UQ… или EQ…"><button class="submit" id="withdrawSubmit" onclick="createWithdrawal()">Проверить и отправить заявку</button><div class="result" id="withdrawResult"></div></div>
<div class="sheet" id="send"><button class="close" onclick="closeSheets()">← Назад</button><h3>Отправить криптовалюту</h3><div class="sheet-desc">Создайте внутренний чек и отправьте код получателю. Он активирует его командой /redeem КОД.</div><label class="label" for="sendAsset">Актив</label><select class="field" id="sendAsset"><option>USDT</option><option>TON</option><option>BTC</option><option>ETH</option><option>LTC</option><option>BNB</option><option>TRX</option><option>USDC</option></select><label class="label" for="sendAmount">Сумма получателю</label><input class="field" id="sendAmount" type="number" min="0.00000001" step="any" placeholder="Например, 5"><div class="sheet-desc">Комиссия внутреннего чека — 5%. Код можно передать другому пользователю Telegram.</div><button class="submit" id="sendSubmit" onclick="createCheck()">Создать чек</button><div class="result" id="sendResult"></div></div>
<div class="sheet" id="addresses"><button class="close" onclick="closeSheets()">← Назад</button><h3>Адресная книга</h3><div class="sheet-desc">Сохранённые адреса для будущих выводов.</div><label class="label" for="addressLabel">Название</label><input class="field" id="addressLabel" placeholder="Например, мой TON-кошелёк"><label class="label" for="addressAsset">Актив и сеть</label><select class="field" id="addressAsset"><option value="USDT:TON">USDT · TON</option><option value="TON:TON">TON · TON</option></select><label class="label" for="savedAddress">Адрес</label><input class="field" id="savedAddress" placeholder="UQ… или EQ…"><button class="submit" onclick="saveAddress()">Сохранить адрес</button><div class="result" id="addressResult"></div><div class="panel" id="addressList" style="margin-top:12px"><div class="empty">Загрузка…</div></div></div>
<div class="tabs"><button class="tab active" id="tabAssets" onclick="switchTab('assets')">Активы</button><button class="tab" id="tabHistory" onclick="switchTab('history')">История</button><button class="tab" id="tabWithdrawals" onclick="switchTab('withdrawals')">Выводы</button></div>
<section id="assetsView"><div class="panel" id="balances"><div class="empty">Загрузка активов…</div></div></section>
<section id="historyView" class="hidden"><div class="panel" id="history"><div class="empty">Загрузка истории…</div></div></section>
<section id="withdrawalsView" class="hidden"><div class="panel" id="withdrawalsList"><div class="empty">Загрузка заявок…</div></div></section>
<div class="notice">Перед отправкой внимательно проверьте сеть и адрес. Сейчас автоматический вывод из этого интерфейса доступен для USDT в сети TON. Пополнение через Stars или Crypto Bot зачисляется после подтверждения платежа.</div>
<script>
(function(){
  function showBootError(message){
    var status=document.getElementById("status");
    var balances=document.getElementById("balances");
    if(status) status.textContent="Ошибка интерфейса";
    if(balances) balances.textContent="Не удалось запустить интерфейс: "+String(message||"неизвестная ошибка");
  }
  window.addEventListener("error",function(event){showBootError((event.message||"ошибка JavaScript")+(event.filename?" · "+event.filename:"")+(event.lineno?":"+event.lineno:""));});
  window.addEventListener("unhandledrejection",function(event){showBootError(event.reason&&event.reason.message||event.reason||"ошибка запроса");});
  var status=document.getElementById("status");
  if(status) status.textContent="Интерфейс запущен";
})();
</script>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<script>
var tg=(window.Telegram&&window.Telegram.WebApp)?window.Telegram.WebApp:null;if(tg){if(tg.ready)tg.ready();if(tg.expand)tg.expand();}var initData=tg&&tg.initData?tg.initData:"";
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
async function api(path,body){const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),15000);try{const r=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"tma "+initData},body:JSON.stringify(body||{}),signal:controller.signal,cache:"no-store"});const raw=await r.text();let d;try{d=JSON.parse(raw)}catch{throw new Error("Сервер вернул некорректный ответ ("+r.status+").")}if(!r.ok)throw new Error(d.error||("Ошибка API "+r.status));return d}catch(e){if(e&&e.name==="AbortError")throw new Error("Сервер не ответил за 15 секунд. Проверьте соединение и Worker.");throw e}finally{clearTimeout(timer)}}
function openSheet(id){closeSheets();document.body.style.overflow="hidden";var page=document.getElementById(id);page.style.display="block";page.scrollTop=0;if(id==="deposit")updateDepositAssets();if(id==="addresses")loadAddresses()}
function closeSheets(){document.querySelectorAll(".sheet").forEach(x=>x.style.display="none");document.body.style.overflow=""}
function switchTab(tab){for(const x of ["assets","history","withdrawals"]){document.getElementById(x+"View").classList.toggle("hidden",x!==tab);document.getElementById("tab"+x[0].toUpperCase()+x.slice(1)).classList.toggle("active",x===tab)}if(tab==="withdrawals")loadWithdrawals()}
function currencyWord(n){const v=Math.abs(Number(n))%100;const last=v%10;if(v>=11&&v<=14)return "валют";if(last===1)return "валюта";if(last>=2&&last<=4)return "валюты";return "валют"}\nfunction updateDepositAssets(){const sel=document.getElementById("asset");const stars=document.getElementById("depositMethod").value==="stars";const options=stars?["USD","USDT"]:["USDT","TON","BTC","ETH","LTC","BNB","TRX","USDC"];const old=sel.value;sel.innerHTML=options.map(x=>"<option>"+x+"</option>").join("");if(options.includes(old))sel.value=old}
const icons={USDT:"₮",TON:"💎",BTC:"₿",ETH:"◆",LTC:"Ł",BNB:"◆",TRX:"⚡",USDC:"＄",USD:"＄",STARS:"⭐"};
async function load(){try{document.getElementById("status").textContent="Обновление…";const d=await api("/api/wallet");document.getElementById("balances").innerHTML=d.balances.length?d.balances.map(x=>'<div class="asset-row"><div class="coin-icon">'+(icons[x.asset]||"◈")+'</div><div class="asset-main"><div class="asset-name">'+esc(x.asset)+'</div><div class="asset-symbol">'+(x.owner==="bot"?"Баланс бота · доступно"+(Number(x.onhold||0)>0?" · удержание "+esc(x.onhold):""):"Ваш баланс · доступно")+'</div></div><div class="asset-amount">'+Number(x.amount).toLocaleString("en-US",{maximumFractionDigits:8})+'</div></div>').join(""):'<div class="empty">Баланс пока пуст.<br>Пополните кошелёк, чтобы начать.</div>';document.getElementById("total").textContent=d.balances.length?d.balances.length+" "+currencyWord(d.balances.length):"Пока пусто";document.getElementById("assetCount").textContent=d.balances.length+" активов";document.getElementById("history").innerHTML=d.history.length?d.history.map(x=>'<div class="history-row"><div class="coin-icon">'+(icons[x.asset]||"◈")+'</div><div class="asset-main"><div class="asset-name">'+esc(x.entry_type.replace(/_/g," "))+'</div><div class="asset-symbol">'+esc(x.created_at)+'</div></div><div class="asset-amount">'+esc(x.amount)+' '+esc(x.asset)+'</div></div>').join(""):'<div class="empty">Операций пока нет.</div>';document.getElementById("status").textContent="● Актуально";}catch(e){const message=e instanceof Error?e.message:"Неизвестная ошибка";document.getElementById("status").textContent="Ошибка загрузки";document.getElementById("balances").innerHTML='<div class="empty">Не удалось загрузить активы.<br>'+esc(message)+'</div>';document.getElementById("history").innerHTML='<div class="empty">'+esc(message)+'</div>';document.getElementById("total").textContent="Ошибка загрузки";document.getElementById("assetCount").textContent="—";console.error("Wallet Mini App load failed:",e)}}
async function createCheck(){const b=document.getElementById("sendSubmit"),out=document.getElementById("sendResult");b.disabled=true;out.textContent="Создаём чек…";try{const d=await api("/api/check",{asset:document.getElementById("sendAsset").value,amount:document.getElementById("sendAmount").value});out.innerHTML="Получатель получит <b>"+esc(d.amount)+" "+esc(d.asset)+"</b><br>Комиссия: "+esc(d.fee)+" "+esc(d.asset)+"<br>Списано: "+esc(d.total)+" "+esc(d.asset)+"<br><br><b>Код:</b><br><code>"+esc(d.code)+"</code><br><button class='submit' onclick='copyText("+JSON.stringify(d.redeemCommand)+")'>Скопировать команду получения</button>";await load()}catch(e){out.textContent=e.message}finally{b.disabled=false}}
async function copyText(s){try{await navigator.clipboard.writeText(s);(tg&&tg.showAlert)&&tg.showAlert("Команда скопирована")}catch{(tg&&tg.showAlert)&&tg.showAlert(s)}}
async function loadAddresses(){try{const d=await api("/api/address-book");document.getElementById("addressList").innerHTML=d.addresses.length?d.addresses.map(x=>'<div class="history-row"><div class="asset-main"><div class="asset-name">'+esc(x.label)+' · '+esc(x.asset)+' '+esc(x.network)+'</div><div class="asset-symbol">'+esc(x.address)+'</div></div><button class="link" onclick="deleteAddress('+JSON.stringify(x.id)+')">Удалить</button></div>').join(""):'<div class="empty">Сохранённых адресов пока нет.</div>'}catch(e){document.getElementById("addressList").textContent=e.message}}
async function saveAddress(){const out=document.getElementById("addressResult");try{const [asset,network]=document.getElementById("addressAsset").value.split(":");await api("/api/address-book/save",{label:document.getElementById("addressLabel").value,asset,network,address:document.getElementById("savedAddress").value});out.textContent="Адрес сохранён.";await loadAddresses()}catch(e){out.textContent=e.message}}
async function deleteAddress(id){if(!confirm("Удалить сохранённый адрес?"))return;try{await api("/api/address-book/delete",{id});await loadAddresses()}catch(e){(tg&&tg.showAlert)&&tg.showAlert(e.message)}}
async function loadWithdrawals(){try{const d=await api("/api/withdrawals");document.getElementById("withdrawalsList").innerHTML=d.withdrawals.length?d.withdrawals.map(x=>'<div class="history-row"><div class="coin-icon">↗</div><div class="asset-main"><div class="asset-name">'+esc(x.amount)+' USDT · TON</div><div class="asset-symbol">'+esc(x.statusLabel)+'</div>'+(x.tx_hash?'<div class="asset-symbol">'+esc(x.tx_hash)+'</div>':'')+'</div></div>').join(""):'<div class="empty">Заявок на вывод пока нет.</div>'}catch(e){document.getElementById("withdrawalsList").textContent=e.message}}
async function createDeposit(){const b=document.getElementById("depositSubmit"),out=document.getElementById("depositResult");b.disabled=true;out.textContent="Создаём счёт…";try{const method=document.getElementById("depositMethod").value;const d=await api(method==="stars"?"/api/deposit-stars":"/api/deposit",{asset:document.getElementById("asset").value,amount:document.getElementById("amount").value});if(method==="stars"){out.textContent=d.message||"Счёт Stars отправлен в чат с ботом.";(tg&&tg.showAlert)&&tg.showAlert(d.message||"Откройте чат с ботом и оплатите счёт.")}else{out.innerHTML='<a href="'+esc(d.url)+'" style="color:var(--tg-theme-link-color,#60a5fa);font-weight:700">Открыть защищённый счёт на оплату</a>';(tg&&tg.openLink)&&tg.openLink(d.url)}}catch(e){out.textContent=e.message}finally{b.disabled=false}}
async function createWithdrawal(){const b=document.getElementById("withdrawSubmit"),out=document.getElementById("withdrawResult");const amount=document.getElementById("withdrawAmount").value,address=document.getElementById("withdrawAddress").value.trim();if(!confirm("Вывод "+amount+" USDT в сети TON на адрес:\\n"+address+"\\n\\nПроверьте сеть и адрес. После отправки транзакцию нельзя отменить."))return;b.disabled=true;out.textContent="Создаём заявку…";try{const d=await api("/api/withdraw",{asset:"USDT",network:"TON",amount,address});out.textContent=d.message;await load();await loadWithdrawals();switchTab("withdrawals");closeSheets()}catch(e){out.textContent=e.message}finally{b.disabled=false}}
load();
</script></body></html>`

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

async function ensureWalletSchema(env: Env): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_balances (user_id INTEGER NOT NULL, asset TEXT NOT NULL, amount TEXT NOT NULL DEFAULT '0', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,asset))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, asset TEXT NOT NULL, amount TEXT NOT NULL, entry_type TEXT NOT NULL, reference_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(entry_type,reference_id,user_id))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS crypto_deposits (invoice_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, asset TEXT NOT NULL, amount TEXT NOT NULL, payload TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending', paid_asset TEXT, paid_amount TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, paid_at TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_addresses (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, label TEXT NOT NULL, asset TEXT NOT NULL, network TEXT NOT NULL, address TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,asset,network,address))"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_withdrawals (withdrawal_id TEXT PRIMARY KEY,user_id INTEGER NOT NULL,asset TEXT NOT NULL,network TEXT NOT NULL,address TEXT NOT NULL,amount TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',client_withdrawal_id TEXT NOT NULL UNIQUE,xrocket_withdrawal_id TEXT,tx_hash TEXT,error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,completed_at TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS internal_checks (check_id TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE,creator_id INTEGER NOT NULL,redeemed_by INTEGER,asset TEXT NOT NULL,amount TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,redeemed_at TEXT)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS internal_check_fees (check_id TEXT PRIMARY KEY,fee_amount TEXT NOT NULL DEFAULT '0')"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS stars_deposits (payload TEXT PRIMARY KEY,user_id INTEGER NOT NULL,asset TEXT NOT NULL CHECK(asset IN ('USD','USDT')),amount TEXT NOT NULL,stars_amount INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',telegram_payment_charge_id TEXT UNIQUE,quoted_usd_rate TEXT,markup_pct TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,paid_at TEXT)")
  ]);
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

// The home screen includes live bot balances from Crypto Pay and Telegram Stars.
export async function handleWalletAppRequest(request:Request,env:Env):Promise<Response>{
  const url=new URL(request.url);
  if(url.pathname==="/app"&&request.method==="GET")return new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
  if(!["/api/wallet","/api/deposit","/api/deposit-stars","/api/withdraw","/api/withdrawals","/api/address-book","/api/address-book/save","/api/address-book/delete","/api/check"].includes(url.pathname))return json({error:"Not found"},404);
  if(request.method!=="POST")return json({error:"Method not allowed"},405);
  const userId=await authorizedUser(request,env);
  if(!userId)return json({error:"Не удалось проверить Telegram. Откройте Mini App из меню бота."},401);
  try { await ensureWalletSchema(env); } catch (error) { console.error("Wallet schema initialization failed", error); return json({error:"Не удалось подготовить таблицы кошелька в базе данных. Проверьте D1."},503); }
  if(url.pathname==="/api/address-book"){
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_addresses (id TEXT PRIMARY KEY,user_id INTEGER NOT NULL,label TEXT NOT NULL,asset TEXT NOT NULL,network TEXT NOT NULL,address TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,asset,network,address))").run();
    const rows=await env.DB.prepare("SELECT id,label,asset,network,address FROM wallet_addresses WHERE user_id=? ORDER BY created_at DESC LIMIT 50").bind(userId).all<{id:string;label:string;asset:string;network:string;address:string}>();
    return json({addresses:rows.results});
  }
  if(url.pathname==="/api/address-book/save"){
    try{
      const body=await request.json() as {label?:string;asset?:string;network?:string;address?:string};
      const label=String(body.label||"").trim().slice(0,40),asset=String(body.asset||"").toUpperCase(),network=String(body.network||"").toUpperCase(),address=String(body.address||"").trim();
      if(!label||!["USDT","TON"].includes(asset)||network!=="TON"||!/^(?:[EU]Q[A-Za-z0-9_-]{46}|0:[0-9a-fA-F]{64})$/.test(address))return json({error:"Проверьте название, актив и TON-адрес."},400);
      await env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_addresses (id TEXT PRIMARY KEY,user_id INTEGER NOT NULL,label TEXT NOT NULL,asset TEXT NOT NULL,network TEXT NOT NULL,address TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,asset,network,address))").run();
      const id=crypto.randomUUID();
      await env.DB.prepare("INSERT INTO wallet_addresses(id,user_id,label,asset,network,address) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,asset,network,address) DO UPDATE SET label=excluded.label").bind(id,userId,label,asset,network,address).run();
      return json({ok:true});
    }catch(e){return json({error:e instanceof Error?e.message:"Не удалось сохранить адрес."},500);}
  }
  if(url.pathname==="/api/address-book/delete"){
    const body=await request.json() as {id?:string};
    await env.DB.prepare("DELETE FROM wallet_addresses WHERE id=? AND user_id=?").bind(String(body.id||""),userId).run();
    return json({ok:true});
  }
  if(url.pathname==="/api/check"){
    try{
      const body=await request.json() as {asset?:string;amount?:string};
      const asset=String(body.asset||"").toUpperCase(),amount=String(body.amount||"");
      if(!["USDT","TON","BTC","ETH","LTC","BNB","TRX","USDC"].includes(asset)||!/^\d+(?:\.\d{1,8})?$/.test(amount)||!Number.isFinite(Number(amount))||Number(amount)<=0||Number(amount)>1000000)return json({error:"Проверьте актив и сумму."},400);
      const fee=Math.ceil(Number(amount)*0.05*1e8)/1e8,total=Number(amount)+fee;
      const amountText=Number(amount).toFixed(8).replace(/0+$/,"").replace(/\.$/,""),feeText=fee.toFixed(8).replace(/0+$/,"").replace(/\.$/,""),totalText=total.toFixed(8).replace(/0+$/,"").replace(/\.$/,"");
      const code=crypto.randomUUID().replace(/-/g,""),id=crypto.randomUUID();
      await env.DB.batch([
        env.DB.prepare("UPDATE wallet_balances SET amount=CAST(amount AS REAL)-CAST(? AS REAL),updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND asset=? AND CAST(amount AS REAL)>=CAST(? AS REAL)").bind(totalText,userId,asset,totalText),
        env.DB.prepare("INSERT INTO internal_checks(check_id,code,creator_id,asset,amount,status) SELECT ?,?,?,?,?,'active' WHERE changes()=1").bind(id,code,userId,asset,amountText),
        env.DB.prepare("INSERT INTO internal_check_fees(check_id,fee_amount) SELECT ?,? WHERE EXISTS(SELECT 1 FROM internal_checks WHERE check_id=?)").bind(id,feeText,id),
        env.DB.prepare("INSERT INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT ?,?,?, 'check_lock', ? WHERE EXISTS(SELECT 1 FROM internal_checks WHERE check_id=?)").bind(userId,asset,"-"+amountText,id,id),
        env.DB.prepare("INSERT INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT ?,?,?,'commission_paid',? WHERE EXISTS(SELECT 1 FROM internal_checks WHERE check_id=?)").bind(userId,asset,"-"+feeText,id,id),
        env.DB.prepare("INSERT INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT 0,?,?,'commission',? WHERE EXISTS(SELECT 1 FROM internal_checks WHERE check_id=?)").bind(asset,feeText,id,id),
        env.DB.prepare("INSERT INTO wallet_balances(user_id,asset,amount) SELECT user_id,asset,amount FROM wallet_ledger WHERE entry_type='commission' AND reference_id=? AND changes()=1 ON CONFLICT(user_id,asset) DO UPDATE SET amount=CAST(wallet_balances.amount AS REAL)+CAST(excluded.amount AS REAL),updated_at=CURRENT_TIMESTAMP").bind(id)
      ]);
      const exists=await env.DB.prepare("SELECT code FROM internal_checks WHERE check_id=?").bind(id).first<{code:string}>();
      if(!exists)return json({error:"Недостаточно средств с учётом комиссии 5%."},409);
      return json({ok:true,code,asset,amount:amountText,fee:feeText,total:totalText,redeemCommand:"/redeem "+code});
    }catch(e){return json({error:e instanceof Error?e.message:"Не удалось создать чек."},500);}
  }
  if(url.pathname==="/api/withdrawals"){
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_withdrawals (withdrawal_id TEXT PRIMARY KEY,user_id INTEGER NOT NULL,asset TEXT NOT NULL,network TEXT NOT NULL,address TEXT NOT NULL,amount TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',client_withdrawal_id TEXT NOT NULL UNIQUE,xrocket_withdrawal_id TEXT,tx_hash TEXT,error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,completed_at TEXT)").run();
    const rows=await env.DB.prepare("SELECT amount,status,tx_hash FROM wallet_withdrawals WHERE user_id=? ORDER BY created_at DESC LIMIT 20").bind(userId).all<{amount:string;status:string;tx_hash:string|null}>();
    const labels:Record<string,string>={queued:"В очереди",waiting_funds:"Ожидает ликвидность",withdrawal_submitting:"Отправляется в сеть",completed:"Завершён",failed:"Отклонён — средства возвращены"};
    return json({withdrawals:rows.results.map(x=>({...x,statusLabel:labels[x.status]||"В обработке"}))});
  }
  if(url.pathname==="/api/withdraw"){
    try{
      const body=await request.json() as {asset?:string;network?:string;amount?:string;address?:string};
      const amount=String(body.amount||"");
      const address=String(body.address||"").trim();
      if((body.asset||"").toUpperCase()!=="USDT"||(body.network||"").toUpperCase()!=="TON"||!/^(?:[EU]Q[A-Za-z0-9_-]{46}|0:[0-9a-fA-F]{64})$/.test(address)||!/^\d+(?:\.\d{1,8})?$/.test(amount)||!Number.isFinite(Number(amount))||Number(amount)<0.1||Number(amount)>100000)return json({error:"Укажите сумму от 0.1 до 100000 USDT и корректный адрес TON."},400);
      await env.DB.prepare("CREATE TABLE IF NOT EXISTS wallet_withdrawals (withdrawal_id TEXT PRIMARY KEY,user_id INTEGER NOT NULL,asset TEXT NOT NULL,network TEXT NOT NULL,address TEXT NOT NULL,amount TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',client_withdrawal_id TEXT NOT NULL UNIQUE,xrocket_withdrawal_id TEXT,tx_hash TEXT,error TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,completed_at TEXT)").run();
      const id=crypto.randomUUID();
      const amountText=Number(amount).toFixed(8).replace(/0+$/,"").replace(/\.$/,"");
      await env.DB.batch([
        env.DB.prepare("UPDATE wallet_balances SET amount=CAST(amount AS REAL)-CAST(? AS REAL),updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND asset='USDT' AND CAST(amount AS REAL)>=CAST(? AS REAL)").bind(amountText,userId,amountText),
        env.DB.prepare("INSERT INTO wallet_withdrawals(withdrawal_id,user_id,asset,network,address,amount,status,client_withdrawal_id) SELECT ?,?,'USDT','TON',?,?,'queued',? WHERE changes()=1").bind(id,userId,address,amountText,"walletout-"+id.replace(/-/g,"")),
        env.DB.prepare("INSERT INTO wallet_ledger(user_id,asset,amount,entry_type,reference_id) SELECT ?,'USDT',?,'withdrawal_lock',? WHERE EXISTS(SELECT 1 FROM wallet_withdrawals WHERE withdrawal_id=?)").bind(userId,"-"+amountText,id,id)
      ]);
      const row=await env.DB.prepare("SELECT withdrawal_id FROM wallet_withdrawals WHERE withdrawal_id=?").bind(id).first();
      if(!row)return json({error:"Недостаточно доступного USDT. Баланс не изменён."},409);
      return json({ok:true,message:"Заявка создана. Средства зарезервированы; выплата будет отправлена автоматически после проверки доступности средств и комиссии на xRocket."});
    }catch(e){return json({error:e instanceof Error?e.message:"Не удалось создать заявку на вывод."},500);}
  }
  if(url.pathname==="/api/wallet"){
    const [balances,history,botBalances,starsResponse]=await Promise.allSettled([
      env.DB.prepare("SELECT asset,amount FROM wallet_balances WHERE user_id=? AND CAST(amount AS REAL)>0 ORDER BY asset").bind(userId).all<{asset:string;amount:string}>(),
      env.DB.prepare("SELECT asset,amount,entry_type,created_at FROM wallet_ledger WHERE user_id=? ORDER BY id DESC LIMIT 15").bind(userId).all<{asset:string;amount:string;entry_type:string;created_at:string}>(),
      cryptoPay<Array<{currency_code:string;available:string;onhold:string}>>(env,"getBalance",{}),
      fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/getMyStarBalance",{method:"POST"})
    ]);
    const merged:Array<{asset:string;amount:string;owner:"bot"|"user";onhold?:string}>=[];
    if(botBalances.status==="fulfilled")for(const item of botBalances.value){const available=Number(item.available),onhold=Number(item.onhold);if(Number.isFinite(available)&&Number.isFinite(onhold)&&(available!==0||onhold!==0))merged.push({asset:item.currency_code,amount:item.available,owner:"bot",onhold:item.onhold});}
    if(starsResponse.status==="fulfilled"){try{const data=await starsResponse.value.json() as {ok:boolean;result?:{amount:number;nanostar_amount?:number}};if(data.ok&&data.result)merged.push({asset:"STARS",amount:String(Number(data.result.amount)+(Number(data.result.nanostar_amount||0)/1e9)),owner:"bot"});}catch(error){console.error("Could not read bot Stars balance",error);}}
    if(balances.status==="fulfilled")for(const item of balances.value.results)merged.push({...item,owner:"user"});
    if(balances.status!=="fulfilled")return json({error:"Не удалось загрузить баланс пользователя."},503);
    return json({balances:merged,history:history.status==="fulfilled"?history.value.results:[]});
  }
  if(url.pathname==="/api/deposit-stars"){
    let payload="";
    try{
      const body=await request.json() as {asset?:string;amount?:string};
      const asset=(body.asset||"").toUpperCase();
      const amount=String(body.amount||"");
      if(!["USD","USDT"].includes(asset)||!/^\d+(?:\.\d{1,8})?$/.test(amount)||!Number.isFinite(Number(amount))||Number(amount)<=0||Number(amount)>100000)return json({error:"Для пополнения Stars выберите USD или USDT и укажите корректную сумму."},400);
      let quote;
      try { quote=await quoteStarsDeposit(env,asset as "USD"|"USDT",Number(amount)); }
      catch(e) { return json({error:e instanceof Error?e.message:"Не удалось рассчитать курс пополнения."},503); }
      const stars=quote.stars;
      payload="walletdeposit:"+userId+":"+crypto.randomUUID();
      await env.DB.prepare("INSERT INTO stars_deposits(payload,user_id,asset,amount,stars_amount,status) VALUES(?,?,?,?,?,'pending')").bind(payload,userId,asset,amount,stars).run();
      const telegramResponse=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/sendInvoice",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:userId,title:"Пополнение внутреннего баланса",description:"Пополнение баланса: "+amount+" "+asset+". Оплата в Telegram Stars.",payload,currency:"XTR",prices:[{label:"Пополнение на "+amount+" "+asset,amount:stars}],provider_token:""})});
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
