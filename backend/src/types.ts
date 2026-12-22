export interface Bindings {
  DB: D1Database;
  WHATSAPP_TOKEN: string;
  WHATSAPP_PHONE_ID: string;
  WEBHOOK_VERIFY_TOKEN: string;
  APP_API_KEY: string;
}

export type LeadStatus = "NEW" | "HOT" | "FOLLOW_UP" | "CONVERTED" | "COLD" | "SPAM";
export type CallType = "MISSED" | "RECEIVED";
export type TemplateSlot = "MISSED_CALL" | "RECEIVED_CALL" | "FOLLOW_UP";
export type MessageDirection = "OUTBOUND" | "INBOUND";

export interface LeadRow {
  id: number;
  phone: string;
  name: string | null;
  status: LeadStatus;
  last_call_type: CallType | null;
  last_call_at: string | null;
  last_msg_sent_at: string | null;
  followup_due_at: string | null;
  has_replied: number;
  created_at: string;
}

export interface MessageRow {
  id: number;
  lead_id: number;
  wa_message_id: string | null;
  direction: MessageDirection;
  body: string | null;
  template_name: string | null;
  delivery_status: string | null;
  created_at: string;
}

export interface TemplateRow {
  id: number;
  slot: TemplateSlot;
  wa_template_name: string;
  language_code: string;
  custom_variable: string | null;
  is_active: number;
}

export interface SettingRow {
  key: string;
  value: string;
}
