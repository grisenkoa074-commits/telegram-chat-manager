import type { Env, ConnectionRow, StoredMessage, AppSettings } from "../types";

const DEFAULTS: AppSettings = {
  ai_enabled: true,
  system_prompt: "Ты вежливый и компетентный менеджер компании. Отвечай кратко, уточняй детали заказа и не выдумывай цены или условия.",
  work_start: "09:00",
  work_end: "19:00",
  timezone: "Europe/Berlin",
  schedule_mode: "away",
  away_message: "Спасибо за сообщение! Сейчас мы не в сети и ответим вам в рабочее время.",
  notify_edits: true,
  notify_deletes: true,
  leads_chat_id: ""
};

export async function isAuthorizedUser(env: Env, userId: number): Promise<boolean> {
  if (String(userId) === env.ADMIN_ID) return true;
  const row = await env.DB.prepare(
    "SELECT is_active FROM authorized_users WHERE telegram_user_id=?"
  ).bind(userId).first<{is_active:number}>();
  if (row) return row.is_active === 1;
  // Self-registration on first /start. A revoked account remains blocked because its row is retained.
  await env.DB.prepare(
    "INSERT OR IGNORE INTO authorized_users(telegram_user_id, invited_by, is_active) VALUES(?,?,1)"
  ).bind(userId, userId).run();
  return true;
}

export async function inviteUser(env: Env, userId: number, invitedBy: number): Promise<void> {
  await env.DB.prepare(`
    INSERT INTO authorized_users(telegram_user_id, invited_by, is_active)
    VALUES(?,?,1)
    ON CONFLICT(telegram_user_id) DO UPDATE SET invited_by=excluded.invited_by,
      is_active=1, updated_at=datetime('now')
  `).bind(userId, invitedBy).run();
}

export async function revokeUser(env: Env, userId: number): Promise<boolean> {
  const result = await env.DB.prepare(
    "UPDATE authorized_users SET is_active=0, updated_at=datetime('now') WHERE telegram_user_id=?"
  ).bind(userId).run();
  return result.meta.changes > 0;
}

export async function listAuthorizedUsers(env: Env): Promise<Array<{telegram_user_id:number;invited_by:number;created_at:string}>> {
  const result = await env.DB.prepare(
    "SELECT telegram_user_id, invited_by, created_at FROM authorized_users WHERE is_active=1 ORDER BY created_at"
  ).all<{telegram_user_id:number;invited_by:number;created_at:string}>();
  return result.results;
}

export async function saveConnection(env: Env, c: {
  id: string; ownerId: number; userChatId: number; enabled: boolean; rights?: unknown;
}): Promise<void> {
  await env.DB.prepare(`
    INSERT INTO connections(business_connection_id,owner_user_id,user_chat_id,is_enabled,rights_json)
    VALUES(?,?,?,?,?)
    ON CONFLICT(business_connection_id) DO UPDATE SET
      owner_user_id=excluded.owner_user_id,user_chat_id=excluded.user_chat_id,
      is_enabled=excluded.is_enabled,rights_json=excluded.rights_json,
      updated_at=datetime('now')
  `).bind(c.id,c.ownerId,c.userChatId,c.enabled ? 1 : 0,JSON.stringify(c.rights ?? {})).run();
}

export async function getConnection(env: Env, id: string): Promise<ConnectionRow | null> {
  return await env.DB.prepare("SELECT * FROM connections WHERE business_connection_id=?")
    .bind(id).first<ConnectionRow>();
}

export async function getSettings(env: Env, ownerId: number): Promise<AppSettings> {
  const rows = await env.DB.prepare("SELECT key,value FROM user_settings WHERE owner_user_id=?")
    .bind(ownerId).all<{key:string;value:string}>();
  const values = new Map<string, string>(rows.results.map(r => [r.key, r.value] as [string, string]));
  return {
    ai_enabled: values.has("ai_enabled") ? values.get("ai_enabled") === "true" : DEFAULTS.ai_enabled,
    system_prompt: values.get("system_prompt") ?? DEFAULTS.system_prompt,
    work_start: values.get("work_start") ?? DEFAULTS.work_start,
    work_end: values.get("work_end") ?? DEFAULTS.work_end,
    timezone: values.get("timezone") ?? DEFAULTS.timezone,
    schedule_mode: values.get("schedule_mode") === "ai" ? "ai" : "away",
    away_message: values.get("away_message") ?? DEFAULTS.away_message,
    notify_edits: values.get("notify_edits") !== "false",
    notify_deletes: values.get("notify_deletes") !== "false",
    leads_chat_id: values.get("leads_chat_id") ?? ""
  };
}

export async function setSetting(env: Env, ownerId: number, key: string, value: string): Promise<void> {
  await env.DB.prepare(`
    INSERT INTO user_settings(owner_user_id,key,value) VALUES(?,?,?)
    ON CONFLICT(owner_user_id,key) DO UPDATE SET value=excluded.value,updated_at=datetime('now')
  `).bind(ownerId,key,value).run();
}

export async function saveMessage(env: Env, m: {
  connectionId: string; chatId: number; messageId: number; senderId?: number;
  senderName?: string; username?: string; direction: "in"|"out"; text: string; media?: unknown;
}): Promise<void> {
  await env.DB.prepare(`
    INSERT INTO messages(business_connection_id,chat_id,message_id,sender_id,sender_name,username,direction,text,media_json)
    VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(business_connection_id,chat_id,message_id) DO UPDATE SET
      text=excluded.text,media_json=excluded.media_json
  `).bind(m.connectionId,m.chatId,m.messageId,m.senderId ?? null,m.senderName ?? null,
    m.username ?? null,m.direction,m.text,JSON.stringify(m.media ?? null)).run();
}

export async function getHistory(env: Env, connectionId: string, chatId: number): Promise<StoredMessage[]> {
  const rows = await env.DB.prepare(`
    SELECT * FROM messages WHERE business_connection_id=? AND chat_id=?
    ORDER BY id DESC LIMIT 10
  `).bind(connectionId,chatId).all<StoredMessage>();
  return rows.results.reverse();
}

export async function getMessage(env: Env, connectionId: string, chatId: number, messageId: number): Promise<StoredMessage | null> {
  return await env.DB.prepare(`
    SELECT * FROM messages WHERE business_connection_id=? AND chat_id=? AND message_id=?
  `).bind(connectionId,chatId,messageId).first<StoredMessage>();
}

export async function updateMessageText(env: Env, connectionId: string, chatId: number, messageId: number, text: string): Promise<void> {
  await env.DB.prepare(`
    UPDATE messages SET text=?,edited_at=datetime('now')
    WHERE business_connection_id=? AND chat_id=? AND message_id=?
  `).bind(text,connectionId,chatId,messageId).run();
}

export async function deletedMessages(env: Env, connectionId: string, chatId: number, ids: number[]): Promise<StoredMessage[]> {
  if (!ids.length) return [];
  const placeholders = ids.map(() => "?").join(",");
  const rows = await env.DB.prepare(`
    SELECT * FROM messages WHERE business_connection_id=? AND chat_id=? AND message_id IN (${placeholders})
  `).bind(connectionId,chatId,...ids).all<StoredMessage>();
  return rows.results;
}

export async function isPaused(env: Env, connectionId: string, chatId: number): Promise<boolean> {
  const row = await env.DB.prepare(`
    SELECT ai_paused FROM chat_controls WHERE business_connection_id=? AND chat_id=?
  `).bind(connectionId,chatId).first<{ai_paused:number}>();
  return row?.ai_paused === 1;
}

export async function setPaused(env: Env, connectionId: string, chatId: number, paused: boolean): Promise<void> {
  await env.DB.prepare(`
    INSERT INTO chat_controls(business_connection_id,chat_id,ai_paused) VALUES(?,?,?)
    ON CONFLICT(business_connection_id,chat_id) DO UPDATE SET ai_paused=excluded.ai_paused,updated_at=datetime('now')
  `).bind(connectionId,chatId,paused ? 1 : 0).run();
}

export async function findTemplate(env: Env, ownerId: number, command: string): Promise<{text:string;media_type:string|null;file_id:string|null}|null> {
  return await env.DB.prepare("SELECT text,media_type,file_id FROM user_templates WHERE owner_user_id=? AND command=?")
    .bind(ownerId,command).first<{text:string;media_type:string|null;file_id:string|null}>();
}

export async function listTemplates(env: Env, ownerId: number): Promise<Array<{command:string;text:string}>> {
  const r = await env.DB.prepare("SELECT command,text FROM user_templates WHERE owner_user_id=? ORDER BY command")
    .bind(ownerId).all<{command:string;text:string}>();
  return r.results;
}

export async function upsertTemplate(env: Env, ownerId: number, command: string, text: string, mediaType?: string, fileId?: string): Promise<void> {
  await env.DB.prepare(`
    INSERT INTO user_templates(owner_user_id,command,text,media_type,file_id) VALUES(?,?,?,?,?)
    ON CONFLICT(owner_user_id,command) DO UPDATE SET text=excluded.text,media_type=excluded.media_type,file_id=excluded.file_id
  `).bind(ownerId,command,text,mediaType ?? null,fileId ?? null).run();
}

export async function deleteTemplate(env: Env, ownerId: number, command: string): Promise<void> {
  await env.DB.prepare("DELETE FROM user_templates WHERE owner_user_id=? AND command=?").bind(ownerId,command).run();
}

export async function setAdminState(env: Env, adminId: number, state: string | null, payload = ""): Promise<void> {
  if (!state) {
    await env.DB.prepare("DELETE FROM admin_state WHERE admin_id=?").bind(adminId).run();
    return;
  }
  await env.DB.prepare(`
    INSERT INTO admin_state(admin_id,state,payload) VALUES(?,?,?)
    ON CONFLICT(admin_id) DO UPDATE SET state=excluded.state,payload=excluded.payload,updated_at=datetime('now')
  `).bind(adminId,state,payload).run();
}

export async function getAdminState(env: Env, adminId: number): Promise<{state:string;payload:string}|null> {
  return await env.DB.prepare("SELECT state,payload FROM admin_state WHERE admin_id=?")
    .bind(adminId).first<{state:string;payload:string}>();
}

export async function saveLead(env: Env, connectionId: string, chatId: number, name: string, username: string, summary: string): Promise<void> {
  await env.DB.prepare(`
    INSERT INTO leads(business_connection_id,chat_id,customer_name,username,summary) VALUES(?,?,?,?,?)
    ON CONFLICT(business_connection_id,chat_id) DO UPDATE SET
      customer_name=excluded.customer_name,username=excluded.username,summary=excluded.summary,created_at=datetime('now')
  `).bind(connectionId,chatId,name,username,summary).run();
}
