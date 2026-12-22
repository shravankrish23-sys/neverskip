-- NeverSkip D1 SQLite Schema

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL UNIQUE,
  name TEXT,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'HOT', 'FOLLOW_UP', 'CONVERTED', 'COLD', 'SPAM')),
  last_call_type TEXT CHECK (last_call_type IN ('MISSED', 'RECEIVED')),
  last_call_at TEXT,
  last_msg_sent_at TEXT,
  followup_due_at TEXT,
  has_replied INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  wa_message_id TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('OUTBOUND', 'INBOUND')),
  body TEXT,
  template_name TEXT,
  delivery_status TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slot TEXT NOT NULL UNIQUE CHECK (slot IN ('MISSED_CALL', 'RECEIVED_CALL', 'FOLLOW_UP')),
  wa_template_name TEXT NOT NULL DEFAULT '',
  language_code TEXT NOT NULL DEFAULT 'en',
  custom_variable TEXT,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Seed default settings
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('cooldown_days', '7'),
  ('followup_hours', '4'),
  ('whatsapp_api_version', 'v27.0');

-- Seed default template slots (inactive until configured with a Meta-approved template name)
INSERT OR IGNORE INTO templates (slot, wa_template_name, language_code, custom_variable, is_active) VALUES
  ('MISSED_CALL', '', 'en', NULL, 0),
  ('RECEIVED_CALL', '', 'en', NULL, 0),
  ('FOLLOW_UP', '', 'en', NULL, 0);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
CREATE INDEX IF NOT EXISTS idx_leads_followup_due ON leads(followup_due_at);
CREATE INDEX IF NOT EXISTS idx_messages_lead_id ON messages(lead_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_wa_id ON messages(wa_message_id);
