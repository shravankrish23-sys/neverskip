import type { MessageDirection, SettingRow, TemplateRow, TemplateSlot } from "../types";

export const DEFAULT_SETTINGS: Record<string, string> = {
  cooldown_days: "7",
  followup_hours: "4",
  whatsapp_api_version: "v27.0",
};

export async function getSettingsMap(db: D1Database): Promise<Record<string, string>> {
  const { results } = await db.prepare("SELECT key, value FROM settings").all<SettingRow>();
  const map: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const row of results) {
    map[row.key] = row.value;
  }
  return map;
}

export async function getActiveTemplate(
  db: D1Database,
  slot: TemplateSlot
): Promise<TemplateRow | null> {
  const row = await db
    .prepare(
      "SELECT id, slot, wa_template_name, language_code, custom_variable, is_active FROM templates WHERE slot = ? AND is_active = 1 AND trim(wa_template_name) != ''"
    )
    .bind(slot)
    .first<TemplateRow>();
  return row ?? null;
}

export async function insertMessage(
  db: D1Database,
  params: {
    leadId: number;
    waMessageId: string | null;
    direction: MessageDirection;
    body: string | null;
    templateName: string | null;
    deliveryStatus: string | null;
    createdAt: string;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO messages (lead_id, wa_message_id, direction, body, template_name, delivery_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.leadId,
      params.waMessageId,
      params.direction,
      params.body,
      params.templateName,
      params.deliveryStatus,
      params.createdAt
    )
    .run();
}
