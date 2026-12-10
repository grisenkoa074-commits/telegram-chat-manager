import type { Context } from "grammy";

export interface Env {
  DB: D1Database;
  BOT_TOKEN: string;
  ADMIN_ID: string;
  WEBHOOK_SECRET: string;
  CRYPTO_PAY_TOKEN?: string;
  XROCKET_API_TOKEN?: string;
  XROCKET_MAINNET_API_TOKEN?: string;
  TONCENTER_API_KEY?: string;
  LEADS_CHAT_ID?: string;
}

export type AppContext = Context & {
  env: Env;
  executionCtx: ExecutionContext;
};

export interface ConnectionRow {
  business_connection_id: string;
  owner_user_id: number;
  user_chat_id: number;
  is_enabled: number;
  rights_json: string | null;
}

export interface StoredMessage {
  id: number;
  business_connection_id: string;
  chat_id: number;
  message_id: number;
  sender_id: number | null;
  sender_name: string | null;
  username: string | null;
  direction: "in" | "out";
  text: string;
  created_at: string;
}

export interface AppSettings {
  notify_edits: boolean;
  notify_deletes: boolean;
  leads_chat_id: string;
}
