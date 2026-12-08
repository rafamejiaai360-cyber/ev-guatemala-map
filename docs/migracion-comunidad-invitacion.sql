-- Invitación a la comunidad: vistas y "Ahora no" (8 dic 2026).
-- Seguro de re-correr (IF NOT EXISTS). Aplicar en staging y prod.
CREATE TABLE IF NOT EXISTS community_prompt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_community_prompt_created ON community_prompt(created_at);
