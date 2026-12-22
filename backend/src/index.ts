import { Hono } from "hono";
import { cors } from "hono/cors";
import { getActiveTemplate, getSettingsMap, insertMessage } from "./lib/db";
import { normalizePhoneE164 } from "./lib/phone";
import { sendWhatsAppTemplate, sendWhatsAppText } from "./lib/whatsapp";
import type {
  Bindings,
  CallType,
  LeadRow,
  LeadStatus,
  MessageRow,
  TemplateRow,
  TemplateSlot,
} from "./types";

const app = new Hono<{ Bindings: Bindings }>();

const VALID_UPDATE_STATUSES: ReadonlySet<string> = new Set([
  "HOT",
  "CONVERTED",
  "COLD",
  "SPAM",
]);

const VALID_SLOTS: ReadonlySet<string> = new Set([
  "MISSED_CALL",
  "RECEIVED_CALL",
  "FOLLOW_UP",
]);

app.use("*", cors());

// Simple header auth (x-api-key) for all /api/* routes except /api/health
app.use("/api/*", async (c, next) => {
  if (c.req.path === "/api/health") {
    return next();
  }

  const configuredKey = c.env.APP_API_KEY;
  const providedKey = c.req.header("x-api-key");

  if (!configuredKey || providedKey !== configuredKey) {
    return c.json({ ok: false, error: "Unauthorized" }, 401);
  }

  return next();
});

// 1. Health Check
app.get("/api/health", async (c) => {
  try {
    await c.env.DB.prepare("SELECT 1").first();
    return c.json({ ok: true, db: "connected" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Database error";
    return c.json({ ok: false, db: "disconnected", error: message }, 500);
  }
});

// 2. Call Event -> WhatsApp Trigger
app.post("/api/call-event", async (c) => {
  const payload = await c.req
    .json<{ phone?: string; name?: string; call_type?: string }>()
    .catch(() => null);

  if (!payload?.phone || !payload?.call_type) {
    return c.json({ ok: false, error: "phone and call_type are required" }, 400);
  }

  const callType = payload.call_type.toUpperCase();
  if (callType !== "MISSED" && callType !== "RECEIVED") {
    return c.json({ ok: false, error: "call_type must be MISSED or RECEIVED" }, 400);
  }

  const phone = normalizePhoneE164(payload.phone);
  if (!phone) {
    return c.json({ ok: false, error: "Invalid phone number" }, 400);
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const leadName = payload.name?.trim() || null;

  const existingLead = await c.env.DB.prepare("SELECT * FROM leads WHERE phone = ?")
    .bind(phone)
    .first<LeadRow>();

  if (existingLead?.status === "SPAM") {
    return c.json({ ok: true, skipped: true, reason: "lead_marked_spam", phone });
  }

  const settings = await getSettingsMap(c.env.DB);
  const cooldownDays = Number.parseFloat(settings.cooldown_days || "7");
  const followupHours = Number.parseFloat(settings.followup_hours || "4");
  const apiVersion = settings.whatsapp_api_version || "v27.0";

  if (existingLead?.last_msg_sent_at && Number.isFinite(cooldownDays) && cooldownDays > 0) {
    const lastSentMs = Date.parse(existingLead.last_msg_sent_at);
    const cooldownMs = cooldownDays * 24 * 60 * 60 * 1000;
    if (!Number.isNaN(lastSentMs) && now.getTime() - lastSentMs < cooldownMs) {
      await c.env.DB.prepare(
        "UPDATE leads SET last_call_type = ?, last_call_at = ?, name = COALESCE(?, name) WHERE id = ?"
      )
        .bind(callType, nowIso, leadName, existingLead.id)
        .run();

      return c.json({
        ok: true,
        skipped: true,
        reason: "cooldown_active",
        phone,
        lead_id: existingLead.id,
      });
    }
  }

  const slot: TemplateSlot = callType === "MISSED" ? "MISSED_CALL" : "RECEIVED_CALL";
  const template = await getActiveTemplate(c.env.DB, slot);

  if (!template) {
    return c.json(
      { ok: false, error: `No active WhatsApp template configured for ${slot}` },
      400
    );
  }

  const sendResult = await sendWhatsAppTemplate({
    token: c.env.WHATSAPP_TOKEN,
    phoneId: c.env.WHATSAPP_PHONE_ID,
    apiVersion,
    to: phone,
    templateName: template.wa_template_name,
    languageCode: template.language_code,
    customVariable: template.custom_variable,
  });

  if (!sendResult.ok) {
    return c.json(
      { ok: false, error: sendResult.error ?? "Failed to send WhatsApp template" },
      502
    );
  }

  const followupDueIso = new Date(
    now.getTime() + (Number.isFinite(followupHours) ? followupHours : 4) * 60 * 60 * 1000
  ).toISOString();

  await c.env.DB.prepare(
    `INSERT INTO leads (phone, name, status, last_call_type, last_call_at, last_msg_sent_at, followup_due_at, created_at)
     VALUES (?, ?, 'NEW', ?, ?, ?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET
       name = COALESCE(excluded.name, leads.name),
       last_call_type = excluded.last_call_type,
       last_call_at = excluded.last_call_at,
       last_msg_sent_at = excluded.last_msg_sent_at,
       followup_due_at = excluded.followup_due_at`
  )
    .bind(
      phone,
      leadName,
      callType as CallType,
      nowIso,
      nowIso,
      followupDueIso,
      nowIso
    )
    .run();

  const savedLead = await c.env.DB.prepare("SELECT id FROM leads WHERE phone = ?")
    .bind(phone)
    .first<{ id: number }>();

  if (savedLead) {
    await insertMessage(c.env.DB, {
      leadId: savedLead.id,
      waMessageId: sendResult.messageId,
      direction: "OUTBOUND",
      body: `[Template: ${template.wa_template_name}]`,
      templateName: template.wa_template_name,
      deliveryStatus: "sent",
      createdAt: nowIso,
    });
  }

  return c.json({
    ok: true,
    skipped: false,
    lead_id: savedLead?.id ?? null,
    phone,
    wa_message_id: sendResult.messageId,
    followup_due_at: followupDueIso,
  });
});

// 3a. Meta Webhook Verification
app.get("/webhook/whatsapp", (c) => {
  const { searchParams } = new URL(c.req.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token")?.trim();
  const challenge = searchParams.get("hub.challenge");
  const expectedToken = c.env.WEBHOOK_VERIFY_TOKEN?.trim();
  const tokenMatched = Boolean(expectedToken && token && token === expectedToken);

  console.log(
    JSON.stringify({
      route: "/webhook/whatsapp",
      method: c.req.method,
      mode,
      tokenMatched,
      hasChallenge: Boolean(challenge),
    })
  );

  if (mode === "subscribe" && tokenMatched) {
    return c.text(challenge ?? "", 200);
  }

  return c.text("Forbidden", 403);
});

// 3b. Meta Webhook Incoming Messages & Status Updates
app.post("/webhook/whatsapp", async (c) => {
  const payload = await c.req
    .json<{
      entry?: Array<{
        changes?: Array<{
          value?: {
            contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
            messages?: Array<{
              id?: string;
              from?: string;
              type?: string;
              text?: { body?: string };
            }>;
            statuses?: Array<{
              id?: string;
              status?: string;
            }>;
          };
        }>;
      }>;
    }>()
    .catch(() => null);

  if (!payload?.entry) {
    return c.json({ ok: true });
  }

  const nowIso = new Date().toISOString();

  for (const entry of payload.entry) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      if (!value) continue;

      // Update delivery statuses for outbound messages
      for (const st of value.statuses ?? []) {
        if (st.id && st.status) {
          await c.env.DB.prepare(
            "UPDATE messages SET delivery_status = ? WHERE wa_message_id = ?"
          )
            .bind(st.status, st.id)
            .run();
        }
      }

      const contactNameMap = new Map<string, string>();
      for (const contact of value.contacts ?? []) {
        if (contact.wa_id && contact.profile?.name) {
          contactNameMap.set(contact.wa_id, contact.profile.name);
        }
      }

      // Process inbound customer replies
      for (const msg of value.messages ?? []) {
        if (!msg.from) continue;

        const normalizedPhone = normalizePhoneE164(msg.from);
        if (!normalizedPhone) continue;

        const body =
          msg.text?.body ?? (msg.type ? `[${msg.type}]` : "[unsupported message]");
        const contactName = contactNameMap.get(msg.from) ?? null;

        await c.env.DB.prepare(
          `INSERT INTO leads (phone, name, status, has_replied, created_at)
           VALUES (?, ?, 'HOT', 1, ?)
           ON CONFLICT(phone) DO UPDATE SET
             name = COALESCE(leads.name, excluded.name),
             has_replied = 1,
             status = 'HOT'`
        )
          .bind(normalizedPhone, contactName, nowIso)
          .run();

        const lead = await c.env.DB.prepare("SELECT id FROM leads WHERE phone = ?")
          .bind(normalizedPhone)
          .first<{ id: number }>();

        if (lead) {
          await insertMessage(c.env.DB, {
            leadId: lead.id,
            waMessageId: msg.id ?? null,
            direction: "INBOUND",
            body,
            templateName: null,
            deliveryStatus: "received",
            createdAt: nowIso,
          });
        }
      }
    }
  }

  return c.json({ ok: true });
});

// 4. Dashboard Counts
app.get("/api/dashboard", async (c) => {
  const start = c.req.query("start");
  const end = c.req.query("end");
  const nowIso = new Date().toISOString();

  const msgConditions = ["direction = 'OUTBOUND'"];
  const msgParams: string[] = [];
  if (start) {
    msgConditions.push("created_at >= ?");
    msgParams.push(start);
  }
  if (end) {
    msgConditions.push("created_at <= ?");
    msgParams.push(end);
  }

  const totalSentRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS count FROM messages WHERE ${msgConditions.join(" AND ")}`
  )
    .bind(...msgParams)
    .first<{ count: number }>();

  const leadDateConditions: string[] = ["status != 'SPAM'"];
  const leadDateParams: string[] = [];
  if (start) {
    leadDateConditions.push("created_at >= ?");
    leadDateParams.push(start);
  }
  if (end) {
    leadDateConditions.push("created_at <= ?");
    leadDateParams.push(end);
  }

  const countsRow = await c.env.DB.prepare(
    `SELECT
       SUM(CASE WHEN followup_due_at IS NOT NULL AND followup_due_at <= ? AND status IN ('NEW', 'FOLLOW_UP') THEN 1 ELSE 0 END) AS followup_due,
       SUM(CASE WHEN status = 'HOT' THEN 1 ELSE 0 END) AS hot,
       SUM(CASE WHEN status = 'CONVERTED' THEN 1 ELSE 0 END) AS converted,
       SUM(CASE WHEN status = 'COLD' THEN 1 ELSE 0 END) AS cold
     FROM leads
     WHERE ${leadDateConditions.join(" AND ")}`
  )
    .bind(nowIso, ...leadDateParams)
    .first<{
      followup_due: number | null;
      hot: number | null;
      converted: number | null;
      cold: number | null;
    }>();

  return c.json({
    ok: true,
    total_sent: totalSentRow?.count ?? 0,
    followup_due: countsRow?.followup_due ?? 0,
    hot: countsRow?.hot ?? 0,
    converted: countsRow?.converted ?? 0,
    cold: countsRow?.cold ?? 0,
  });
});

// 5. Leads List with Latest Message Snippet
app.get("/api/leads", async (c) => {
  const tab = c.req.query("tab") || "all";
  const statusFilter = c.req.query("status");
  const nowIso = new Date().toISOString();

  const conditions: string[] = ["l.status != 'SPAM'"];
  const params: string[] = [];

  if (tab === "followup") {
    conditions.push("l.followup_due_at IS NOT NULL");
    conditions.push("l.followup_due_at <= ?");
    params.push(nowIso);
    conditions.push("l.status IN ('NEW', 'FOLLOW_UP')");
  }

  if (statusFilter) {
    conditions.push("l.status = ?");
    params.push(statusFilter.toUpperCase());
  }

  const orderBy =
    tab === "followup"
      ? "l.followup_due_at ASC"
      : "COALESCE(m.created_at, l.last_call_at, l.created_at) DESC";

  const { results } = await c.env.DB.prepare(
    `SELECT
       l.*,
       m.body AS latest_message_body,
       m.direction AS latest_message_direction,
       m.created_at AS latest_message_at
     FROM leads l
     LEFT JOIN messages m ON m.id = (
       SELECT m2.id
       FROM messages m2
       WHERE m2.lead_id = l.id
       ORDER BY m2.created_at DESC, m2.id DESC
       LIMIT 1
     )
     WHERE ${conditions.join(" AND ")}
     ORDER BY ${orderBy}`
  )
    .bind(...params)
    .all();

  return c.json({ ok: true, leads: results });
});

// 6. Lead Chat History
app.get("/api/leads/:id/messages", async (c) => {
  const leadId = Number.parseInt(c.req.param("id"), 10);
  if (Number.isNaN(leadId)) {
    return c.json({ ok: false, error: "Invalid lead id" }, 400);
  }

  const lead = await c.env.DB.prepare("SELECT * FROM leads WHERE id = ?")
    .bind(leadId)
    .first<LeadRow>();

  if (!lead) {
    return c.json({ ok: false, error: "Lead not found" }, 404);
  }

  const { results } = await c.env.DB.prepare(
    "SELECT * FROM messages WHERE lead_id = ? ORDER BY created_at ASC, id ASC"
  )
    .bind(leadId)
    .all<MessageRow>();

  return c.json({ ok: true, lead, messages: results });
});

// 7. Send Follow-up Message (Template or Free-Form Text)
app.post("/api/leads/:id/followup", async (c) => {
  const leadId = Number.parseInt(c.req.param("id"), 10);
  if (Number.isNaN(leadId)) {
    return c.json({ ok: false, error: "Invalid lead id" }, 400);
  }

  const lead = await c.env.DB.prepare("SELECT * FROM leads WHERE id = ?")
    .bind(leadId)
    .first<LeadRow>();

  if (!lead) {
    return c.json({ ok: false, error: "Lead not found" }, 404);
  }

  const payload = await c.req
    .json<{ body?: string }>()
    .catch((): { body?: string } => ({}));
  const freeText = payload?.body?.trim();

  const settings = await getSettingsMap(c.env.DB);
  const apiVersion = settings.whatsapp_api_version || "v27.0";
  const nowIso = new Date().toISOString();

  let sendResult;
  let loggedBody: string;
  let templateName: string | null = null;

  if (freeText) {
    sendResult = await sendWhatsAppText({
      token: c.env.WHATSAPP_TOKEN,
      phoneId: c.env.WHATSAPP_PHONE_ID,
      apiVersion,
      to: lead.phone,
      body: freeText,
    });
    loggedBody = freeText;
  } else {
    const template = await getActiveTemplate(c.env.DB, "FOLLOW_UP");
    if (!template) {
      return c.json(
        { ok: false, error: "No active WhatsApp template configured for FOLLOW_UP" },
        400
      );
    }

    sendResult = await sendWhatsAppTemplate({
      token: c.env.WHATSAPP_TOKEN,
      phoneId: c.env.WHATSAPP_PHONE_ID,
      apiVersion,
      to: lead.phone,
      templateName: template.wa_template_name,
      languageCode: template.language_code,
      customVariable: template.custom_variable,
    });
    templateName = template.wa_template_name;
    loggedBody = `[Template: ${template.wa_template_name}]`;
  }

  if (!sendResult.ok) {
    return c.json(
      { ok: false, error: sendResult.error ?? "Failed to send follow-up message" },
      502
    );
  }

  await insertMessage(c.env.DB, {
    leadId: lead.id,
    waMessageId: sendResult.messageId,
    direction: "OUTBOUND",
    body: loggedBody,
    templateName,
    deliveryStatus: "sent",
    createdAt: nowIso,
  });

  const nextStatus: LeadStatus = lead.status === "NEW" ? "FOLLOW_UP" : lead.status;
  await c.env.DB.prepare(
    "UPDATE leads SET last_msg_sent_at = ?, status = ? WHERE id = ?"
  )
    .bind(nowIso, nextStatus, lead.id)
    .run();

  return c.json({
    ok: true,
    wa_message_id: sendResult.messageId,
    lead_id: lead.id,
    status: nextStatus,
  });
});

// 8. Update Lead Status
app.patch("/api/leads/:id/status", async (c) => {
  const leadId = Number.parseInt(c.req.param("id"), 10);
  if (Number.isNaN(leadId)) {
    return c.json({ ok: false, error: "Invalid lead id" }, 400);
  }

  const payload = await c.req.json<{ status?: string }>().catch(() => null);
  const nextStatus = payload?.status?.toUpperCase();

  if (!nextStatus || !VALID_UPDATE_STATUSES.has(nextStatus)) {
    return c.json(
      { ok: false, error: "status must be one of HOT, CONVERTED, COLD, SPAM" },
      400
    );
  }

  const result = await c.env.DB.prepare("UPDATE leads SET status = ? WHERE id = ?")
    .bind(nextStatus, leadId)
    .run();

  if ((result.meta.changes ?? 0) === 0) {
    return c.json({ ok: false, error: "Lead not found" }, 404);
  }

  return c.json({ ok: true, id: leadId, status: nextStatus });
});

// 9a. Read Settings & Templates
app.get("/api/settings", async (c) => {
  const settings = await getSettingsMap(c.env.DB);
  const { results: templates } = await c.env.DB.prepare(
    "SELECT id, slot, wa_template_name, language_code, custom_variable, is_active FROM templates ORDER BY id ASC"
  ).all<TemplateRow>();

  return c.json({ ok: true, settings, templates });
});

// 9b. Update Settings & Templates
app.put("/api/settings", async (c) => {
  const payload = await c.req
    .json<{
      settings?: Record<string, string>;
      templates?: Array<{
        slot: string;
        wa_template_name: string;
        language_code?: string;
        custom_variable?: string | null;
        is_active?: number | boolean;
      }>;
    }>()
    .catch(() => null);

  if (!payload) {
    return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
  }

  if (payload.settings) {
    for (const [key, value] of Object.entries(payload.settings)) {
      await c.env.DB.prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
        .bind(key, String(value))
        .run();
    }
  }

  if (payload.templates) {
    for (const tpl of payload.templates) {
      const slot = tpl.slot?.toUpperCase();
      if (!slot || !VALID_SLOTS.has(slot)) {
        return c.json(
          {
            ok: false,
            error: `Invalid template slot: ${tpl.slot}. Must be MISSED_CALL, RECEIVED_CALL, or FOLLOW_UP`,
          },
          400
        );
      }

      const isActive =
        tpl.is_active === undefined ? 1 : tpl.is_active ? 1 : 0;

      await c.env.DB.prepare(
        `INSERT INTO templates (slot, wa_template_name, language_code, custom_variable, is_active)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(slot) DO UPDATE SET
           wa_template_name = excluded.wa_template_name,
           language_code = excluded.language_code,
           custom_variable = excluded.custom_variable,
           is_active = excluded.is_active`
      )
        .bind(
          slot,
          tpl.wa_template_name ?? "",
          tpl.language_code ?? "en",
          tpl.custom_variable ?? null,
          isActive
        )
        .run();
    }
  }

  const settings = await getSettingsMap(c.env.DB);
  const { results: templates } = await c.env.DB.prepare(
    "SELECT id, slot, wa_template_name, language_code, custom_variable, is_active FROM templates ORDER BY id ASC"
  ).all<TemplateRow>();

  return c.json({ ok: true, settings, templates });
});

export default app;
