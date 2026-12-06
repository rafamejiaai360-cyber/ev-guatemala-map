-- Comunidad de WhatsApp: contador de clics en /comunidad (6 dic 2026).
-- Seguro de re-correr (IF NOT EXISTS). Aplicar en staging y en prod.
CREATE TABLE IF NOT EXISTS community_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_community_clicks_created ON community_clicks(created_at);
