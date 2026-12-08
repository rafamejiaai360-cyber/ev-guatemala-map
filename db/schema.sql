-- EV Guatemala Map — Cloudflare D1 schema
-- Base de datos de producción. Fuente de verdad para estaciones, usuarios,
-- reseñas y fotos. Notion es espejo editorial (sincroniza DESDE aquí).
-- Especificación completa y reglas de integridad: docs/plan-migracion-d1.md

-- ============================================================
-- ESTACIONES
-- ============================================================
CREATE TABLE IF NOT EXISTS stations (
  id TEXT PRIMARY KEY,                 -- ej. 'gt-z1-hilton'
  type TEXT NOT NULL DEFAULT 'public', -- public | residential (pin verde | pin azul, futuro)
  name TEXT NOT NULL,
  address TEXT,
  zone TEXT,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',       -- active | maintenance | offline | closed
  network TEXT,
  access TEXT NOT NULL DEFAULT 'public',       -- public | semi-public | private
  connectors TEXT NOT NULL DEFAULT '[]',       -- JSON: [{type, power_kw, level}]
  adapters TEXT,                               -- JSON: ["CCS2"] conectores de auto que cargan con adaptador prestado; NULL = ninguno
  notes TEXT,                                  -- notas para usuarios (visibles para todos)
  verification_log TEXT,                       -- historial "[Verificado por: correo, fecha] · ..." (solo admin)
  price_per_kwh REAL,                          -- precio en Q por kWh; NULL = no informado, 0 = gratis
  source TEXT,                                 -- Manual | Semilla verificada | OCM | etc
  google_maps_url TEXT,
  owner_email TEXT REFERENCES users(email),    -- dueño (residenciales, futuro)
  submitted_by TEXT,                           -- email de quien propuso la estación
  approval_status TEXT NOT NULL DEFAULT 'active',  -- active | pending | rejected
  -- ---- Campos DERIVADOS del historial (caché; los recalcula el Worker) ----
  verification_status TEXT NOT NULL DEFAULT 'pending', -- pending | verified | stale | flagged
  last_confirmed_at TEXT,                      -- última confirmación "funciona" de un usuario
  confirm_count INTEGER NOT NULL DEFAULT 0,    -- confirmaciones positivas acumuladas
  open_reports INTEGER NOT NULL DEFAULT 0,     -- reportes de problema sin resolver
  rating_avg REAL,
  rating_count INTEGER NOT NULL DEFAULT 0,
  -- --------------------------------------------------------------------
  notion_page_id TEXT,                         -- referencia al espejo editorial en Notion
  status_note TEXT,                            -- nota corta del dueño ("Vuelve el lunes")
  status_updated_at TEXT,                      -- última vez que alguien publicó el estado
  status_source TEXT,                          -- owner | admin (quién lo publicó)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stations_status ON stations(status, approval_status);
CREATE INDEX IF NOT EXISTS idx_stations_zone ON stations(zone);
CREATE INDEX IF NOT EXISTS idx_stations_type ON stations(type);

-- ============================================================
-- HISTORIAL DE EVENTOS — el "libro de actas". INMUTABLE:
-- solo se insertan filas; jamás UPDATE ni DELETE sobre esta tabla.
-- ============================================================
CREATE TABLE IF NOT EXISTS station_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  station_id TEXT NOT NULL,            -- sin FK estricta: el evento sobrevive aunque la estación se archive
  event_type TEXT NOT NULL,
    -- created | updated | confirmed_ok | reported_issue | reported_closed
    -- report_resolved | proposal_submitted | proposal_approved
    -- proposal_rejected | status_changed | archived | restored | owner_assigned
    -- report_detail (detalle opcional de un reporte de un toque, oct 2026)
  actor_email TEXT,                    -- quién lo hizo (NULL = sistema)
  actor_role TEXT,                     -- user | admin | system | anonymous (rol AL MOMENTO del evento)
  payload TEXT NOT NULL DEFAULT '{}',  -- JSON con el detalle del evento
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_station ON station_events(station_id, created_at);
CREATE INDEX IF NOT EXISTS idx_events_actor ON station_events(actor_email);
CREATE INDEX IF NOT EXISTS idx_events_type ON station_events(event_type, created_at);

-- ============================================================
-- PROPUESTAS DE CORRECCIÓN — cola de moderación.
-- Las ediciones de usuarios NUNCA tocan `stations` directamente.
-- ============================================================
CREATE TABLE IF NOT EXISTS station_proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  station_id TEXT NOT NULL REFERENCES stations(id),
  submitted_by TEXT NOT NULL,          -- email del usuario
  changes TEXT NOT NULL,               -- JSON: [{"field":"address","current":"...","proposed":"..."}]
  comment TEXT,                        -- justificación del usuario
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | rejected
  reviewed_by TEXT,                    -- admin que resolvió
  reviewed_at TEXT,
  review_note TEXT,                    -- razón del rechazo / nota interna
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_proposals_status ON station_proposals(status, created_at);
CREATE INDEX IF NOT EXISTS idx_proposals_station ON station_proposals(station_id);

-- ============================================================
-- USUARIOS (migran desde KV, prefijo "user:")
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  phone TEXT,                                  -- agregado 14 jul 2026; declarado, sin verificar
  vehicle_id TEXT,                             -- "Mi auto" (oct 2026); id del catálogo de vehículos
  saved_station_ids TEXT,                      -- "Guardadas" (oct 2026); JSON ["id", ...]
  my_adapters TEXT,                            -- "Mis adaptadores" (oct 2026); JSON ["GBT", ...] conectores de estación
  role TEXT NOT NULL DEFAULT 'user',           -- admin | user (ampliable: moderator, owner)
  account_status TEXT NOT NULL DEFAULT 'active', -- active | disabled
  subscription_status TEXT NOT NULL DEFAULT 'free', -- free | active | expired | cancelled
  subscription_end TEXT,
  contributions_count INTEGER NOT NULL DEFAULT 0, -- derivado del historial
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT,
  -- Verificación de identidad (oct 2026, ver identity_submissions). En bases
  -- ya existentes requieren ALTER TABLE manual: docs/migracion-identidad.sql
  identity_status TEXT NOT NULL DEFAULT 'none', -- none | pending | verified | rejected
  identity_plate TEXT,                          -- placa revisada por el admin (sin guion)
  identity_verified_at TEXT,
  identity_note TEXT                            -- motivo de rechazo / aviso al usuario
);

-- ============================================================
-- RESEÑAS (migran desde Notion "EV Reseñas GT")
-- ============================================================
CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL REFERENCES stations(id),
  author TEXT,
  user_email TEXT REFERENCES users(email),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  status TEXT NOT NULL DEFAULT 'visible',      -- visible | hidden (moderación, sin borrar)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reviews_station ON reviews(station_id);

-- ============================================================
-- FOTOS (índice; el binario sigue en KV/R2)
-- ============================================================
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL REFERENCES stations(id),
  kv_key TEXT NOT NULL,
  uploaded_by TEXT,
  status TEXT NOT NULL DEFAULT 'visible',      -- visible | hidden
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_photos_station ON photos(station_id);

-- ============================================================
-- SOLICITUDES DE USO — estaciones residenciales (fase piloto).
-- El admin media el primer contacto entre dueño y solicitante.
-- ============================================================
CREATE TABLE IF NOT EXISTS station_requests (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL REFERENCES stations(id),
  requester_name TEXT NOT NULL,
  requester_phone TEXT NOT NULL,
  vehicle TEXT,
  preferred_date TEXT,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pending',      -- pending | shared | declined
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  requester_email TEXT,                        -- oct 2026 (ALTER manual en bases existentes)
  plate TEXT                                   -- placa verificada del solicitante
);
CREATE INDEX IF NOT EXISTS idx_requests_station ON station_requests(station_id);
CREATE INDEX IF NOT EXISTS idx_requests_status ON station_requests(status, created_at);

-- ============================================================
-- VERIFICACIÓN DE IDENTIDAD (oct 2026) — requisito para pedir un cargador
-- en casa. El conductor sube DPI (frente y reverso), selfie con el DPI y
-- foto del carro con la placa. Los binarios viven en KV bajo "private/"
-- (nunca los sirve /api/photo): las 3 fotos del DPI se guardan con
-- expiración de 7 días y el admin las borra antes con "Descargar y borrar"
-- (se las lleva a su nube privada). La foto del carro se queda en la app.
-- Aquí solo queda el registro: nunca el número de DPI ni las imágenes.
-- ============================================================
CREATE TABLE IF NOT EXISTS identity_submissions (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL REFERENCES users(email),
  plate TEXT NOT NULL,                          -- normalizada, sin guion (ej. P123ABC)
  status TEXT NOT NULL DEFAULT 'pending',       -- pending | verified | rejected | expired
  files_status TEXT NOT NULL DEFAULT 'stored',  -- stored | deleted (por el admin) | expired (7 días)
  expires_at TEXT NOT NULL,                     -- cuándo se borran solas las fotos del DPI
  warned_at TEXT,                               -- aviso de "vencen mañana" ya enviado
  reviewed_by TEXT,
  reviewed_at TEXT,
  review_note TEXT,
  files_deleted_at TEXT,
  files_deleted_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_identity_user ON identity_submissions(user_email, created_at);
CREATE INDEX IF NOT EXISTS idx_identity_files ON identity_submissions(files_status, expires_at);

-- ============================================================
-- ACEPTACIÓN DEL AVISO / TÉRMINOS (oct 2026) — prueba de que cada persona
-- aceptó el aviso de responsabilidad, en qué momento y qué versión.
-- context: register | request_use | host_station | identity
-- ref: id de la estación o de la verificación, según el contexto.
-- ============================================================
CREATE TABLE IF NOT EXISTS terms_acceptances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  context TEXT NOT NULL,
  ref TEXT,
  version TEXT NOT NULL,
  accepted_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_terms_user ON terms_acceptances(user_email, accepted_at);

-- ============================================================
-- VISITAS — contador simple de aperturas de la app, solo para el admin.
-- Cada fila es únicamente un timestamp más país/departamento/ciudad
-- aproximados: sin IP, sin user-agent, sin identificador de usuario, y SIN
-- coordenadas exactas — solo el nombre del lugar ya resuelto. Por defecto
-- vienen de los metadatos que Cloudflare ya adjunta a cada request; si el
-- visitante acepta el permiso de ubicación del navegador (opcional, nunca
-- bloquea la carga del mapa), se resuelven en el Worker vía geocodificación
-- inversa (Nominatim) a partir de sus coordenadas, que nunca se guardan.
-- country/city agregados 19 ago 2026, region agregada el mismo día (poco
-- después), geo_source agregada el mismo día (aún más tarde) — en bases ya
-- existentes (prod/staging) requieren ALTER TABLE manual, ver CLAUDE.md.
-- ============================================================
CREATE TABLE IF NOT EXISTS page_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  country TEXT,                                -- código de país (ej. 'GT'), aproximado
  city TEXT,                                    -- ciudad aproximada
  region TEXT,                                  -- departamento (o estado/provincia fuera de GT), aproximado
  geo_source TEXT                                -- 'gps' (permiso del navegador) | 'ip' (metadatos de Cloudflare)
);
CREATE INDEX IF NOT EXISTS idx_page_views_created ON page_views(created_at);

-- ============================================================
-- VEHÍCULOS (oct 2026) — catálogo de "Mi vehículo" editable desde el panel.
-- La lista base sigue en src/data/vehicles.ts; una fila aquí con el mismo id
-- la reemplaza (o la oculta con status='hidden'), y una fila con id nuevo la
-- agrega. Las fotos las sube solo el admin (binario en KV, como las de
-- estaciones). verified=1 solo cuando el admin confirmó el dato con una
-- fuente oficial (ficha técnica de la agencia), igual que con ubicaciones.
-- ============================================================
CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY,
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  year TEXT NOT NULL,
  range_km INTEGER NOT NULL,
  battery_kwh REAL,
  connectors TEXT,                             -- JSON: ["CCS2","Type2"]; NULL = sin confirmar
  adapter_note TEXT,
  photo_key TEXT,                              -- clave en KV (PHOTOS); se sirve en /api/photo/:key
  verified INTEGER NOT NULL DEFAULT 0,         -- 1 = confirmado por admin con fuente oficial
  source TEXT,                                 -- fuente o nota de verificación
  status TEXT NOT NULL DEFAULT 'visible',      -- visible | hidden
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Propuestas de usuarios: auto nuevo (vehicle_id NULL) o corrección de uno
-- existente (vehicle_id = id del catálogo). Nada se borra: se aprueba o rechaza.
CREATE TABLE IF NOT EXISTS vehicle_proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id TEXT,
  data TEXT NOT NULL,                          -- JSON: {brand, model, year, range_km, battery_kwh, connectors}
  source TEXT,                                 -- enlace a ficha técnica o nota del usuario
  submitted_by TEXT NOT NULL,                  -- email
  status TEXT NOT NULL DEFAULT 'pending',      -- pending | approved | rejected
  reviewed_by TEXT,
  reviewed_at TEXT,
  review_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vehicle_proposals_status ON vehicle_proposals(status, created_at);
CREATE INDEX IF NOT EXISTS idx_vehicle_proposals_user ON vehicle_proposals(submitted_by, created_at);

-- ============================================================
-- METADATOS DE SINCRONIZACIÓN Y RESPALDO (observabilidad)
-- ============================================================
CREATE TABLE IF NOT EXISTS ops_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  op TEXT NOT NULL,                    -- backup_r2 | sync_notion | recalc_derived
  ok INTEGER NOT NULL,                 -- 1 éxito / 0 falló
  detail TEXT,                         -- JSON: conteos, error, duración
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================
-- Comunidad de WhatsApp (6 dic 2026): cada visita a /comunidad (enlaces de
-- la app, QR, videos, mensajes compartidos) antes de redirigir a WhatsApp.
-- Solo fecha y de dónde vino el enlace: sin IP ni nada que identifique.
-- ============================================================
CREATE TABLE IF NOT EXISTS community_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  source TEXT NOT NULL                          -- perfil | actividad | invitacion | registro | contacto | compartir | qr | video | enlace
);
CREATE INDEX IF NOT EXISTS idx_community_clicks_created ON community_clicks(created_at);

-- ============================================================
-- Invitación a la comunidad (8 dic 2026): cuántas veces se VIO la hoja
-- "Únete a la comunidad" y cuántas tocaron "Ahora no". Solo fecha y tipo.
-- ============================================================
CREATE TABLE IF NOT EXISTS community_prompt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL                            -- shown | dismissed
);
CREATE INDEX IF NOT EXISTS idx_community_prompt_created ON community_prompt(created_at);
