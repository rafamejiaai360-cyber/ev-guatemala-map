export interface Env {
  ASSETS: Fetcher;
  NOTION_TOKEN: string;
  NOTION_REVIEWS_DB_ID: string;
  NOTION_STATIONS_DB_ID: string;
  PHOTOS?: KVNamespace;
  DB?: D1Database;
  BACKUPS?: R2Bucket;
  OCM_API_KEY?: string;
  ADMIN_PASSWORD?: string;
  JWT_SECRET?: string;
  ADMIN_EMAIL?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  /** Llave de openrouteservice (planificador de viaje). Sin ella, el
   *  planificador responde "aún no está activado". */
  ORS_API_KEY?: string;
}

const NOTION_API = 'https://api.notion.com/v1';

function notionHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'Notion-Version': '2022-06-28',
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });
}

function apiError(msg: string, status = 400): Response {
  return json({ error: msg }, status);
}

// ─── Notificaciones al admin (Telegram) ───────────────────────────────────────
// Aviso push cuando algo queda pendiente de aprobación (alta o corrección de
// usuario no-admin). Se probó primero con ntfy.sh y falló de forma
// consistente (429/522) — su límite por IP se dispara con las IPs de salida
// compartidas de Cloudflare Workers. Telegram no tiene ese problema (auth
// por token de bot, no por IP). Sin TELEGRAM_BOT_TOKEN/CHAT_ID configurados,
// no hace nada — nunca bloquea ni afecta la operación que la dispara.
// Llamar siempre vía ctx.waitUntil() para no retrasar la respuesta.
async function notifyAdmin(env: Env, title: string, message: string): Promise<void> {
  // Cada intento deja rastro en ops_log (op='notify_telegram') para poder
  // comprobar si los avisos llegan — fetch no lanza error ante 401/400, así
  // que sin esto un token mal puesto fallaba en silencio. Solo se guarda el
  // título y el resultado, nunca el texto (lleva nombres de usuarios).
  const log = async (ok: boolean, detail: Record<string, unknown>) => {
    if (!env.DB) return;
    await env.DB.prepare("INSERT INTO ops_log (op, ok, detail) VALUES ('notify_telegram', ?, ?)")
      .bind(ok ? 1 : 0, JSON.stringify({ title, ...detail })).run().catch(() => undefined);
  };
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    await log(false, { error: 'sin TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID' });
    return;
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: env.TELEGRAM_CHAT_ID,
        text: `⚡ ${title}\n${message}`,
      }),
    });
    if (res.ok) await log(true, {});
    else {
      const body = await res.json().catch(() => ({})) as { description?: string };
      await log(false, { status: res.status, error: body.description ?? null });
    }
  } catch (e) {
    // No es crítico: nunca bloquea la operación que lo dispara.
    await log(false, { error: e instanceof Error ? e.message : String(e) });
  }
}

// ─── Notion types ─────────────────────────────────────────────────────────────

interface NotionPage {
  id: string;
  created_time: string;
  properties: Record<string, NotionProp>;
}

interface NotionProp {
  number?: number | null;
  rich_text?: { text: { content: string } }[];
  title?: { text: { content: string } }[];
  files?: NotionFile[];
  select?: { name: string } | null;
  url?: string | null;
}

interface NotionFile {
  name?: string;
  type?: string;
  file?: { url: string };
  external?: { url: string };
}

function richText(prop: NotionProp | undefined): string {
  return prop?.rich_text?.[0]?.text?.content ?? '';
}

function verificationFromSelect(name: string | undefined): 'pending' | 'verified' | 'error' {
  if (name === 'Verificado') return 'verified';
  if (name === 'Erróneo') return 'error';
  return 'pending';
}

function pageToReview(page: NotionPage) {
  return {
    id: page.id,
    stationId: richText(page.properties['Station ID']),
    stationName: richText(page.properties['Nombre Estación']),
    rating: page.properties['Rating']?.number ?? 0,
    text: richText(page.properties['Reseña']),
    author: richText(page.properties['Autor']) || 'Anónimo',
    date: page.created_time,
  };
}

// ─── Capa de datos D1 ─────────────────────────────────────────────────────────
// D1 es la fuente de verdad (docs/plan-migracion-d1.md). Reglas:
// 1. station_events es inmutable: solo INSERT, nunca UPDATE/DELETE.
// 2. Los usuarios no editan `stations` directamente: proponen → admin aprueba.
// 3. Nada se borra físicamente: rejected/closed/hidden + evento.
// 4. Toda escritura multi-tabla va en env.DB.batch() (atómico).
// 5. Notion es espejo: syncStationToNotion() en segundo plano vía ctx.waitUntil.

type EventType =
  | 'created' | 'updated' | 'confirmed_ok' | 'reported_issue' | 'reported_closed'
  | 'report_resolved' | 'proposal_submitted' | 'proposal_approved'
  | 'proposal_rejected' | 'status_changed' | 'archived' | 'restored' | 'owner_assigned'
  | 'report_detail' | 'report_visibility' | 'followup';

function eventStmt(
  db: D1Database,
  stationId: string,
  type: EventType,
  actor: UserRecord | null,
  payload: Record<string, unknown> = {},
  anonRole = 'system', // sin actor: 'system', o 'anonymous' para un visitante sin cuenta
): D1PreparedStatement {
  return db.prepare(
    'INSERT INTO station_events (station_id, event_type, actor_email, actor_role, payload) VALUES (?, ?, ?, ?, ?)'
  ).bind(stationId, type, actor?.email ?? null, actor ? actor.role : anonRole, JSON.stringify(payload));
}

interface FullStationRow {
  id: string;
  type: string;
  name: string;
  address: string | null;
  zone: string | null;
  lat: number;
  lng: number;
  status: string;
  network: string | null;
  access: string;
  connectors: string;
  adapters: string | null;
  notes: string | null;
  verification_log: string | null;
  price_per_kwh: number | null;
  source: string | null;
  google_maps_url: string | null;
  submitted_by: string | null;
  owner_email: string | null;
  approval_status: string;
  verification_status: string;
  notion_page_id: string | null;
  open_reports?: number;
  last_confirmed_at?: string | null;
}

async function getStation(db: D1Database, stationId: string): Promise<FullStationRow | null> {
  return db.prepare('SELECT * FROM stations WHERE id = ?').bind(stationId).first<FullStationRow>();
}

// Adaptadores que presta la estación (oct 2026): lista de conectores de AUTO
// que también pueden cargar ahí gracias a un adaptador (ej. Naves z.15 tiene
// GB/T y CCS1 y presta adaptador para CCS2). Se guarda como JSON en
// stations.adapters; NULL = la estación no reportó adaptadores.
const STATION_CONNECTORS = ['CCS2', 'CCS1', 'CHAdeMO', 'Type2', 'J1772', 'GBT'];
function sanitizeAdapters(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return Array.from(new Set(v.filter((c): c is string => typeof c === 'string' && STATION_CONNECTORS.includes(c))));
}
function adaptersToDb(list: string[]): string | null {
  return list.length ? JSON.stringify(list) : null;
}
function parseAdapters(raw: string | null | undefined): string[] {
  try { return sanitizeAdapters(JSON.parse(raw || '[]')); } catch { return []; }
}

// Notas para usuarios vs. historial de verificación (oct 2026). Antes el
// historial ("[Verificado en sitio por: correo, fecha]") se pegaba al final
// de `notes`, así que las notas no se podían mostrar sin exponer correos.
// Ahora el historial va a `verification_log` (solo admin) y `notes` queda
// como texto para usuarios. Las filas viejas aún traen los "[...]" dentro de
// `notes`: splitNotes() los separa al leer, y al editar las notas se mueven
// a verification_log (ver buildStationUpdate) — nada se pierde.
const HISTORY_RE = /\[[^\]]*\]/g;
function splitNotes(raw: string | null | undefined): { text: string; history: string[] } {
  const s = raw ?? '';
  const history = s.match(HISTORY_RE) ?? [];
  const text = s.replace(HISTORY_RE, ' ')
    .split('·').map((p) => p.trim()).filter(Boolean).join(' · ');
  return { text, history };
}
function joinHistory(...parts: (string | null | undefined | string[])[]): string {
  return parts.flat().map((p) => (p ?? '').trim()).filter(Boolean).join(' · ');
}
// Texto que escribe un usuario: sin corchetes (se reservan al historial) y
// con tope de largo.
function cleanNotesInput(v: string): string {
  return v.replace(/\[/g, '(').replace(/\]/g, ')').trim().slice(0, 1000);
}

// Precio por kWh en quetzales (oct 2026). Opcional: null = no informado,
// 0 = gratis. Devuelve undefined si el valor no es válido.
function parsePrice(v: unknown): number | null | undefined {
  if (v === null || v === '') return null;
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100) return undefined;
  return Math.round(n * 100) / 100;
}

// ─── Espejo D1 → Notion (solo lectura para humanos) ──────────────────────────

function stationToNotionProperties(s: FullStationRow): Record<string, unknown> {
  const estado = s.approval_status === 'pending' ? 'Pendiente'
    : s.approval_status === 'rejected' ? 'Rechazado' : 'Activo';
  const verificacion = s.verification_status === 'verified' ? 'Verificado'
    : s.verification_status === 'flagged' ? 'Erróneo' : 'Pendiente';
  return {
    'Nombre': { title: [{ text: { content: s.name } }] },
    'Station ID': { rich_text: [{ text: { content: s.id } }] },
    'Latitud': { number: s.lat },
    'Longitud': { number: s.lng },
    'Zona': { rich_text: [{ text: { content: s.zone ?? 'Guatemala' } }] },
    'Red': { rich_text: [{ text: { content: s.network ?? 'Desconocido' } }] },
    'Dirección': { rich_text: [{ text: { content: s.address ?? '' } }] },
    'Conectores': { rich_text: [{ text: { content: s.adapters ? `${s.connectors} · Adaptador para: ${parseAdapters(s.adapters).join(', ')}` : s.connectors } }] },
    'Acceso': { rich_text: [{ text: { content: s.access } }] },
    'Fuente': { rich_text: [{ text: { content: s.source || 'Manual' } }] },
    'Notas': (() => {
      const content = joinHistory(
        s.notes,
        s.price_per_kwh != null ? (s.price_per_kwh === 0 ? 'Precio: gratis' : `Precio: Q${s.price_per_kwh}/kWh`) : null,
        s.verification_log,
      );
      return { rich_text: content ? [{ text: { content: content.slice(0, 1900) } }] : [] };
    })(),
    'Google Maps': { url: s.google_maps_url || `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}` },
    'Estado': { select: { name: estado } },
    'Verificacion': { select: { name: verificacion } },
  };
}

// Sincroniza una estación de D1 hacia su página espejo en Notion, con
// reintentos (rate limits 429). Corre en segundo plano: si Notion falla, la
// app no se entera — el dato ya está seguro en D1. Deja rastro en ops_log.
async function syncStationToNotion(env: Env, stationId: string): Promise<void> {
  if (!env.DB || !env.NOTION_TOKEN) return;
  let ok = false;
  let detail = '';
  try {
    const s = await getStation(env.DB, stationId);
    if (!s) return;
    const properties = stationToNotionProperties(s);

    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, 1200 * attempt));
      try {
        if (s.notion_page_id) {
          const res = await fetch(`${NOTION_API}/pages/${s.notion_page_id}`, {
            method: 'PATCH',
            headers: notionHeaders(env.NOTION_TOKEN),
            body: JSON.stringify({ properties }),
          });
          ok = res.ok;
          if (!ok) detail = `PATCH HTTP ${res.status}`;
        } else {
          const res = await fetch(`${NOTION_API}/pages`, {
            method: 'POST',
            headers: notionHeaders(env.NOTION_TOKEN),
            body: JSON.stringify({ parent: { database_id: env.NOTION_STATIONS_DB_ID }, properties }),
          });
          if (res.ok) {
            const page = await res.json() as { id: string };
            await env.DB.prepare('UPDATE stations SET notion_page_id = ? WHERE id = ?').bind(page.id, stationId).run();
            ok = true;
          } else {
            detail = `POST HTTP ${res.status}`;
          }
        }
      } catch (e) {
        detail = String(e);
      }
    }
  } catch (e) {
    detail = String(e);
  }
  try {
    await env.DB.prepare('INSERT INTO ops_log (op, ok, detail) VALUES (?, ?, ?)')
      .bind('sync_notion', ok ? 1 : 0, JSON.stringify({ stationId, ...(detail ? { detail } : {}) })).run();
  } catch {}
}

// ─── Mantenimiento nocturno (cron): frescura + respaldo a R2 ─────────────────

async function logOp(db: D1Database, op: string, ok: boolean, detail: unknown): Promise<void> {
  try {
    await db.prepare('INSERT INTO ops_log (op, ok, detail) VALUES (?, ?, ?)')
      .bind(op, ok ? 1 : 0, JSON.stringify(detail)).run();
  } catch {}
}

// Una estación "verificada" envejece a "stale" si nadie la confirma en 90 días.
// Honestidad automática: el mapa nunca presume verificaciones viejas.
async function recalcFreshness(env: Env): Promise<void> {
  if (!env.DB) return;
  try {
    const res = await env.DB.prepare(
      `UPDATE stations SET verification_status = 'stale', updated_at = datetime('now')
        WHERE verification_status = 'verified'
          AND (last_confirmed_at IS NULL OR last_confirmed_at < datetime('now', '-90 days'))`
    ).run();
    const marked = res.meta.changes ?? 0;
    if (marked > 0) invalidateStationsCache();
    await logOp(env.DB, 'recalc_derived', true, { stale_marked: marked });
  } catch (e) {
    await logOp(env.DB, 'recalc_derived', false, { error: String(e) });
  }
}

// identity_submissions y terms_acceptances: solo registros (quién, placa,
// fechas, versión aceptada) — las fotos del DPI nunca se respaldan a R2,
// para que "borrar" signifique borrar de verdad.
const BACKUP_TABLES = ['stations', 'station_events', 'station_proposals', 'users', 'reviews', 'photos', 'ops_log', 'identity_submissions', 'terms_acceptances'];

// Retención: 30 respaldos diarios + los del día 1 de cada mes por 12 meses.
async function applyBackupRetention(bucket: R2Bucket): Promise<number> {
  const keysByDay = new Map<string, string[]>();
  let cursor: string | undefined;
  do {
    const listed = await bucket.list({ prefix: 'backups/', cursor });
    for (const obj of listed.objects) {
      const day = obj.key.split('/')[1];
      if (!day) continue;
      if (!keysByDay.has(day)) keysByDay.set(day, []);
      keysByDay.get(day)!.push(obj.key);
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);

  let deleted = 0;
  const now = Date.now();
  for (const [day, keys] of keysByDay) {
    const ageDays = (now - Date.parse(day)) / 86_400_000;
    if (isNaN(ageDays)) continue;
    const isMonthly = day.endsWith('-01');
    if (ageDays <= 30 || (isMonthly && ageDays <= 366)) continue;
    for (const key of keys) {
      await bucket.delete(key);
      deleted++;
    }
  }
  return deleted;
}

// El respaldo de la tabla `photos` (arriba, vía BACKUP_TABLES) solo guarda el
// índice — qué foto existe, de qué estación — no el archivo en sí, que vive
// en KV. Esto copia cada binario visible a R2 para que un respaldo realmente
// permita recuperar las fotos, no solo el registro de que existieron.
async function backupPhotoFiles(db: D1Database, photos: KVNamespace, backups: R2Bucket, day: string): Promise<{ copied: number; failed: number }> {
  const { results } = await db.prepare(
    "SELECT id, kv_key FROM photos WHERE status = 'visible'"
  ).all<{ id: string; kv_key: string }>();

  let copied = 0, failed = 0;
  for (const p of results) {
    try {
      const obj = await photos.getWithMetadata<{ contentType: string }>(p.kv_key, { type: 'arrayBuffer' });
      if (!obj.value) { failed++; continue; }
      await backups.put(`backups/${day}/photo-files/${p.id}`, obj.value, {
        httpMetadata: { contentType: obj.metadata?.contentType ?? 'image/jpeg' },
      });
      copied++;
    } catch {
      failed++;
    }
  }
  return { copied, failed };
}

async function runBackup(env: Env): Promise<void> {
  if (!env.DB) return;
  if (!env.BACKUPS) {
    await logOp(env.DB, 'backup_r2', false, { error: 'binding BACKUPS ausente (¿R2 habilitado?)' });
    return;
  }
  const day = new Date().toISOString().slice(0, 10);
  const counts: Record<string, number> = {};
  try {
    for (const table of BACKUP_TABLES) {
      const { results } = await env.DB.prepare(`SELECT * FROM ${table}`).all();
      counts[table] = results.length;
      await env.BACKUPS.put(`backups/${day}/${table}.json`, JSON.stringify(results), {
        httpMetadata: { contentType: 'application/json' },
      });
    }
    const photoFiles = env.PHOTOS ? await backupPhotoFiles(env.DB, env.PHOTOS, env.BACKUPS, day) : { copied: 0, failed: 0 };
    const purged = await applyBackupRetention(env.BACKUPS);
    await logOp(env.DB, 'backup_r2', true, { day, counts, photoFiles, purged });
  } catch (e) {
    await logOp(env.DB, 'backup_r2', false, { day, counts, error: String(e) });
  }
}

async function runNightlyMaintenance(env: Env): Promise<void> {
  await recalcFreshness(env);
  await runBackup(env);
  await runIdentityMaintenance(env);
}

// ─── Geo helpers ──────────────────────────────────────────────────────────────

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isNearExisting(lat: number, lng: number, existing: { lat: number; lng: number }[], thresholdKm = 0.4): boolean {
  return existing.some(e => haversineKm(lat, lng, e.lat, e.lng) < thresholdKm);
}

async function getAllStationCoords(env: Env): Promise<{ lat: number; lng: number; stationId: string }[]> {
  // Coordenadas de todas las estaciones no rechazadas en D1 (para deduplicar
  // candidatos del scan contra lo ya registrado, incluidas las pendientes).
  if (!env.DB) return [];
  const { results } = await env.DB.prepare(
    "SELECT id, lat, lng FROM stations WHERE approval_status != 'rejected'"
  ).all<{ id: string; lat: number; lng: number }>();
  return results.map(r => ({ lat: r.lat, lng: r.lng, stationId: r.id }));
}

// ─── Scan types ───────────────────────────────────────────────────────────────

interface OCMConnection {
  ConnectionType?: { ID?: number; FormalName?: string } | null;
  PowerKW?: number | null;
}

interface OCMStationRaw {
  ID: number;
  AddressInfo: {
    Title: string;
    AddressLine1?: string | null;
    Town?: string | null;
    Latitude: number;
    Longitude: number;
  };
  StatusType?: { ID: number; IsOperational: boolean | null } | null;
  Connections?: OCMConnection[] | null;
  OperatorInfo?: { Title?: string } | null;
}

export interface StationCandidate {
  id: string;
  name: string;
  address: string;
  zone: string;
  lat: number;
  lng: number;
  network: string;
  status: string;
  connectors: Array<{ type: string; power_kw: number; level: string }>;
  source: string;
  sourceId: string;
}

// ─── OCM helpers ──────────────────────────────────────────────────────────────

const CONN_MAP: Record<number, string> = {
  1: 'J1772', 2: 'CHAdeMO', 3: 'GBT',
  25: 'Type2', 30: 'Type2',
  32: 'CCS1', 33: 'CCS2',
};

function ocmConnType(conn: OCMConnection): string {
  const id = conn.ConnectionType?.ID;
  if (id && CONN_MAP[id]) return CONN_MAP[id];
  const name = conn.ConnectionType?.FormalName ?? '';
  if (name.includes('CHAdeMO')) return 'CHAdeMO';
  if (name.includes('CCS') && name.includes('2')) return 'CCS2';
  if (name.includes('CCS') && name.includes('1')) return 'CCS1';
  if (name.includes('J1772')) return 'J1772';
  if (name.includes('GB/T')) return 'GBT';
  return 'Type2';
}

function ocmStatusToLocal(s: OCMStationRaw): string {
  const op = s.StatusType?.IsOperational;
  const id = s.StatusType?.ID ?? 0;
  if (op === true || id === 10 || id === 50) return 'active';
  if (op === false || id === 100 || id === 200) return 'offline';
  if (id === 75 || id === 20 || id === 30) return 'maintenance';
  return 'active';
}

function mapOCMConnectors(conns: OCMConnection[]): Array<{ type: string; power_kw: number; level: string }> {
  const result = conns
    .filter(c => c.ConnectionType)
    .slice(0, 4)
    .map(c => ({
      type: ocmConnType(c),
      power_kw: c.PowerKW ?? 7.4,
      level: (c.PowerKW ?? 0) > 22 ? 'DC' : 'L2',
    }));
  return result.length > 0 ? result : [{ type: 'Type2', power_kw: 7.4, level: 'L2' }];
}

// ─── Scan handlers ────────────────────────────────────────────────────────────

async function scanOCM(
  existing: { lat: number; lng: number }[],
  apiKey?: string,
): Promise<{ candidates: StationCandidate[]; scraped: boolean; error?: string }> {
  try {
    const url = new URL('https://api.openchargemap.io/v3/poi/');
    url.searchParams.set('output', 'json');
    url.searchParams.set('countrycode', 'GT');
    url.searchParams.set('maxresults', '500');
    url.searchParams.set('compact', 'false');
    url.searchParams.set('verbose', 'false');
    url.searchParams.set('includecomments', 'false');

    const headers: Record<string, string> = {
      'User-Agent': 'EV-Guatemala-Map/1.0 (community charger map; contact: admin@evgt.app)',
    };
    if (apiKey) headers['X-API-Key'] = apiKey;

    const res = await fetch(url.toString(), { headers });
    if (!res.ok) {
      return { candidates: [], scraped: false, error: `OCM respondió con error ${res.status}` };
    }

    const stations = await res.json() as OCMStationRaw[];
    const candidates: StationCandidate[] = stations
      .filter(s => !isNearExisting(s.AddressInfo.Latitude, s.AddressInfo.Longitude, existing))
      .map(s => ({
        id: `ocm-${s.ID}`,
        name: s.AddressInfo.Title,
        address: [s.AddressInfo.AddressLine1, s.AddressInfo.Town].filter(Boolean).join(', '),
        zone: s.AddressInfo.Town ?? 'Guatemala',
        lat: s.AddressInfo.Latitude,
        lng: s.AddressInfo.Longitude,
        network: s.OperatorInfo?.Title ?? 'Desconocido',
        status: ocmStatusToLocal(s),
        connectors: mapOCMConnectors(s.Connections ?? []),
        source: 'OCM',
        sourceId: String(s.ID),
      }));

    return { candidates, scraped: true };
  } catch (e) {
    return { candidates: [], scraped: false, error: String(e) };
  }
}

async function scanElectronPower(
  existing: { lat: number; lng: number }[],
): Promise<{ candidates: StationCandidate[]; scraped: boolean; error?: string }> {
  try {
    const res = await fetch('https://electronpower.com/red-de-carga/', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; EV-Guatemala-Map/1.0)',
        'Accept': 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { candidates: [], scraped: false, error: `HTTP ${res.status}` };

    const html = await res.text();

    // Look for coordinate patterns in embedded JSON/JS (lat/lng)
    const candidates: StationCandidate[] = [];
    const seen = new Set<string>();

    // Pattern: {"lat": 14.xxx, ... "lng": -90.xxx ...} or similar variations
    const patterns = [
      /["']?lat(?:itude)?["']?\s*[=:]\s*(-?\d{1,2}\.\d{3,8})[^;,\n]*?["']?l(?:ng|on|ongitude)["']?\s*[=:]\s*(-?\d{2,3}\.\d{3,8})/gi,
      /["']?l(?:ng|on|ongitude)["']?\s*[=:]\s*(-?\d{2,3}\.\d{3,8})[^;,\n]*?["']?lat(?:itude)?["']?\s*[=:]\s*(-?\d{1,2}\.\d{3,8})/gi,
    ];

    for (const pattern of patterns) {
      const isLatFirst = pattern.source.startsWith('["\'');
      for (const match of html.matchAll(pattern)) {
        let lat: number, lng: number;
        if (isLatFirst) {
          lat = parseFloat(match[1]);
          lng = parseFloat(match[2]);
        } else {
          lng = parseFloat(match[1]);
          lat = parseFloat(match[2]);
        }
        // Guatemala bounding box
        if (lat < 13.7 || lat > 17.9 || lng < -92.3 || lng > -88.2) continue;
        const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (isNearExisting(lat, lng, existing)) continue;
        candidates.push({
          id: `ep-${lat.toFixed(4)}x${lng.toFixed(4)}`.replace('-', 'n'),
          name: 'Cargador Electron Power',
          address: '',
          zone: 'Guatemala',
          lat, lng,
          network: 'Electron Power',
          status: 'active',
          connectors: [{ type: 'CCS2', power_kw: 50, level: 'DC' }],
          source: 'Electron Power',
          sourceId: key,
        });
      }
    }

    return { candidates, scraped: true };
  } catch (e) {
    return { candidates: [], scraped: false, error: 'Página usa renderizado dinámico (JavaScript). Verifica manualmente.' };
  }
}

async function handleGetScan(env: Env): Promise<Response> {
  // Load all existing station coords from D1 (source of truth)
  const existing = await getAllStationCoords(env);

  // Scan sources in parallel
  const [ocmResult, epResult] = await Promise.all([
    scanOCM(existing, env.OCM_API_KEY),
    scanElectronPower(existing),
  ]);

  return json({
    sources: [
      {
        id: 'ocm',
        name: 'OpenChargeMap',
        url: 'https://openchargemap.org/site/poi/list#!?country=GT',
        description: 'Base de datos global de cargadores, colaborativa y de código abierto',
        ...ocmResult,
      },
      {
        id: 'electron-power',
        name: 'Electron Power',
        url: 'https://electronpower.com/red-de-carga/',
        description: 'Red de carga eléctrica de Guatemala',
        ...epResult,
      },
    ],
    existingCount: existing.length,
    scannedAt: new Date().toISOString(),
    manualSources: [
      { name: 'BAC Ruta Eléctrica', url: 'https://www.baccredomatic.com/es-gt/personas/landing/ruta-electrica', description: 'Red de BAC en Guatemala' },
      { name: 'PlugShare', url: 'https://www.plugshare.com/?latitude=14.64&longitude=-90.51&zoomLevel=10', description: 'Mapa global colaborativo' },
      { name: 'AMEGUA', url: 'https://www.amegua.org/cargadores-elctricos', description: 'Asociación Movilidad Eléctrica Guatemala' },
    ],
  });
}

async function handlePostStation(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await request.json() as {
    id: string; name: string; address?: string;
    zone?: string; lat: number; lng: number;
    network?: string; status?: string; type?: string;
    connectors?: Array<{ type: string; power_kw: number; level: string }>;
    adapters?: string[];
    access?: string; source?: string; notes?: string; pricePerKwh?: number | string | null; acceptedTerms?: boolean;
  };

  if (!body.id || !body.name || body.lat == null || body.lng == null) {
    return apiError('id, name, lat y lng son requeridos');
  }

  if (!env.DB) return apiError('Base de datos no configurada', 503);

  // Check who is submitting
  const requester = await getUserFromToken(request, env);
  const isAdmin = requester?.role === 'admin';
  const submittedBy = requester?.email ?? '';
  const type = body.type === 'residential' ? 'residential' : 'public';

  // Las estaciones residenciales exigen cuenta: sin dueño identificado no hay
  // a quién enlazar la propiedad (owner_email) ni a quién contactar/pagar
  // más adelante. Las públicas mantienen el flujo anónimo existente.
  if (type === 'residential' && !requester) {
    return apiError('Debes iniciar sesión para agregar una estación residencial', 401);
  }
  // El dueño acepta el aviso de anfitrión (la app solo pone en contacto;
  // las condiciones de cada carga las acuerdan él y el conductor).
  if (type === 'residential' && !isAdmin && body.acceptedTerms !== true) {
    return apiError('Debes aceptar el aviso para anfitriones antes de publicar tu cargador');
  }

  // Ensure no duplicate by checking ID
  const existing = await getStation(env.DB, body.id);
  if (existing) return apiError('Esta estación ya existe en la base de datos', 409);

  if (typeof body.lat !== 'number' || body.lat < 13 || body.lat > 18) return apiError('lat fuera de rango para Guatemala');
  if (typeof body.lng !== 'number' || body.lng < -93 || body.lng > -88) return apiError('lng fuera de rango para Guatemala');

  // Admins publish directly; logged-in users create a pending proposal;
  // anonymous users also publish directly (no account to validate against) —
  // solo aplica a públicas, ya que residenciales exige cuenta arriba.
  const isPending = !isAdmin && !!submittedBy;
  const access = ['public', 'semi-public', 'private'].includes(body.access ?? '') ? body.access! : 'public';
  const ownerEmail = type === 'residential' ? requester!.email : null;
  const price = parsePrice(body.pricePerKwh ?? null);
  if (price === undefined) return apiError('Precio por kWh no válido (entre 0 y 100 quetzales)');
  const notes = typeof body.notes === 'string' ? cleanNotesInput(body.notes) : '';

  if (type === 'residential' && !isAdmin) await recordTermsAcceptance(env, requester!.email, 'host_station', body.id);

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO stations (id, type, name, address, zone, lat, lng, status, network, access,
         connectors, adapters, notes, price_per_kwh, source, google_maps_url, submitted_by, owner_email, approval_status, verification_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
    ).bind(
      body.id, type, body.name, body.address ?? '', body.zone ?? 'Guatemala', body.lat, body.lng,
      body.network ?? 'Desconocido', access, JSON.stringify(withoutFaults(body.connectors)),
      adaptersToDb(sanitizeAdapters(body.adapters).filter(a => !(body.connectors ?? []).some(c => c.type === a))),
      notes || null, price, body.source ?? 'Manual',
      `https://www.google.com/maps/search/?api=1&query=${body.lat},${body.lng}`,
      submittedBy || null, ownerEmail, isPending ? 'pending' : 'active',
    ),
    eventStmt(env.DB, body.id, 'created', requester, {
      source: body.source ?? 'Manual', type,
      approval_status: isPending ? 'pending' : 'active',
    }),
  ]);

  invalidateStationsCache();
  ctx.waitUntil(syncStationToNotion(env, body.id));
  if (isPending) {
    ctx.waitUntil(notifyAdmin(env, 'Nueva estación pendiente',
      `${body.name} (${type === 'residential' ? 'residencial' : 'pública'}) — propuesta por ${submittedBy}`));
  }
  return json({ ok: true, pending: isPending }, 201);
}

function parseConnectors(raw: string | null): unknown[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {}
  return [{ type: 'Type2', power_kw: 7.4, level: 'L2' }];
}

// ─── Falla por conector (dic 2026) ───────────────────────────────────────────
// Un conector dañado lleva `out: true` dentro de `connectors` (sin columna
// nueva). Solo lo cambia el admin al revisar reportes; ni las altas ni las
// ediciones pueden ponerlo, y una edición de conectores conserva las marcas.
interface StoredConnector { type?: string; out?: boolean; [k: string]: unknown }
const CONNECTOR_NAME: Record<string, string> = { Type2: 'Tipo 2', GBT: 'GB/T' };

function readConnectors(raw: string | null): StoredConnector[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((c) => c && typeof c === 'object') : [];
  } catch { return []; }
}

function withoutFaults(list: unknown): StoredConnector[] {
  return (Array.isArray(list) ? list : []).map((c) => {
    const plain = { ...(c as StoredConnector) };
    delete plain.out;
    return plain;
  });
}

// "CHAdeMO", o "J1772 (1)" / "J1772 (2)" si hay repetidos.
function connectorLabels(list: StoredConnector[]): string[] {
  return list.map((c, i) => {
    const name = CONNECTOR_NAME[c.type ?? ''] ?? c.type ?? 'Conector';
    if (list.filter((x) => x.type === c.type).length < 2) return name;
    return `${name} (${list.slice(0, i + 1).filter((x) => x.type === c.type).length})`;
  });
}

// Marcas coherentes con el estado: Activa no lleva ninguna, y "parcialmente"
// no puede tenerlas todas.
function faultsForStatus(list: StoredConnector[], status: string): StoredConnector[] {
  const contradicts = status === 'active' || (status === 'partial' && list.every((c) => c.out));
  return contradicts && list.some((c) => c.out) ? withoutFaults(list) : list;
}

// Lista editada + las marcas de falla que ya tenía cada conector (por tipo y
// orden entre los del mismo tipo).
function keepFaults(current: StoredConnector[], edited: unknown): StoredConnector[] {
  const seen: Record<string, number> = {};
  return withoutFaults(edited).map((c) => {
    const type = c.type ?? '';
    const n = seen[type] = (seen[type] ?? 0) + 1;
    return current.filter((x) => x.type === type)[n - 1]?.out ? { ...c, out: true } : c;
  });
}

async function handleGetPendingStations(request: Request, env: Env): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);

  // Estaciones nuevas esperando aprobación
  const pendingNew = await env.DB.prepare(
    "SELECT * FROM stations WHERE approval_status = 'pending' ORDER BY created_at"
  ).all<FullStationRow & { created_at: string }>();

  // Propuestas de corrección sobre estaciones activas
  const proposals = await env.DB.prepare(
    `SELECT p.id AS proposal_id, p.station_id, p.submitted_by, p.changes, p.comment,
            p.created_at AS proposal_created_at, s.*
       FROM station_proposals p JOIN stations s ON s.id = p.station_id
      WHERE p.status = 'pending'
      ORDER BY p.created_at`
  ).all<FullStationRow & { proposal_id: number; station_id: string; submitted_by: string; changes: string; comment: string | null; proposal_created_at: string }>();

  const results: unknown[] = [];

  for (const s of pendingNew.results) {
    results.push({
      notionId: s.notion_page_id,
      id: s.id,
      type: s.type === 'residential' ? 'residential' : 'public',
      name: s.name,
      address: s.address ?? '',
      zone: s.zone || 'Guatemala',
      lat: s.lat,
      lng: s.lng,
      connectors: parseConnectors(s.connectors),
      adapters: parseAdapters(s.adapters),
      network: s.network || 'Desconocido',
      access: s.access || 'public',
      submittedBy: s.submitted_by || 'anónimo',
      createdAt: s.created_at,
      kind: 'new',
      status: s.status || 'active',
      notes: splitNotes(s.notes).text,
      pricePerKwh: s.price_per_kwh ?? null,
      // Evidencia de quien la investigó (solo admin ve esta lista).
      verificationLog: joinHistory(s.verification_log, splitNotes(s.notes).history) || null,
    });
  }

  for (const p of proposals.results) {
    let changes: Record<string, unknown> = {};
    try { changes = JSON.parse(p.changes) as Record<string, unknown>; } catch {}
    const { verification, lat: propLat, lng: propLng, ...fieldChanges } = changes as {
      verification?: string; lat?: number; lng?: number; [k: string]: unknown;
    };
    results.push({
      notionId: p.notion_page_id,
      proposalId: p.proposal_id,
      id: p.station_id,
      type: p.type === 'residential' ? 'residential' : 'public',
      name: p.name,
      address: p.address ?? '',
      zone: p.zone || 'Guatemala',
      lat: p.lat,
      lng: p.lng,
      connectors: parseConnectors(p.connectors),
      adapters: parseAdapters(p.adapters),
      network: p.network || 'Desconocido',
      access: p.access || 'public',
      submittedBy: p.submitted_by || 'anónimo',
      createdAt: p.proposal_created_at,
      kind: 'correction',
      notes: splitNotes(p.notes).text,
      pricePerKwh: p.price_per_kwh ?? null,
      proposedLat: propLat ?? null,
      proposedLng: propLng ?? null,
      proposedVerification: verification === 'verified' ? 'verified' : verification === 'error' ? 'error' : 'pending',
      proposedChanges: Object.keys(fieldChanges).length > 0 ? fieldChanges : null,
    });
  }

  return json(results);
}

// Campos editables de una estación que una propuesta puede tocar.
const EDITABLE_FIELDS = ['name', 'address', 'zone', 'network', 'access', 'status', 'type', 'connectors', 'adapters', 'lat', 'lng', 'notes', 'pricePerKwh'] as const;

// Construye los UPDATE de estación a partir de cambios normalizados,
// registrando old→new para el evento. Devuelve fragmentos SET y valores.
function buildStationUpdate(
  current: FullStationRow,
  changes: Record<string, unknown>,
  appendLog?: string,
): { sets: string[]; values: unknown[]; diff: { field: string; old: unknown; new: unknown }[]; next: FullStationRow } {
  const next: FullStationRow = { ...current };
  let log = current.verification_log ?? '';
  const sets: string[] = [];
  const values: unknown[] = [];
  const diff: { field: string; old: unknown; new: unknown }[] = [];
  const columnFor: Record<string, string> = {
    name: 'name', address: 'address', zone: 'zone', network: 'network', type: 'type',
    access: 'access', status: 'status', lat: 'lat', lng: 'lng', pricePerKwh: 'price_per_kwh',
  };
  for (const field of EDITABLE_FIELDS) {
    if (!(field in changes)) continue;
    let newVal: unknown = changes[field];
    let oldVal: unknown = (current as unknown as Record<string, unknown>)[field];
    if (field === 'connectors') continue; // abajo: depende también del estado
    if (field === 'adapters') {
      newVal = adaptersToDb(sanitizeAdapters(changes.adapters));
      oldVal = adaptersToDb(parseAdapters(current.adapters));
      if (newVal === oldVal) continue;
      sets.push('adapters = ?');
      values.push(newVal);
      diff.push({ field, old: oldVal, new: newVal });
      continue;
    }
    if (field === 'notes') {
      // Se compara y guarda solo el texto para usuarios; si la fila aún trae
      // historial viejo dentro de `notes`, pasa a verification_log.
      const old = splitNotes(current.notes);
      newVal = cleanNotesInput(String(changes.notes ?? ''));
      if (newVal === old.text) continue;
      sets.push('notes = ?');
      values.push(newVal || null);
      next.notes = (newVal as string) || null;
      if (old.history.length) log = joinHistory(old.history, log);
      diff.push({ field, old: old.text, new: newVal });
      continue;
    }
    if (field === 'pricePerKwh') oldVal = current.price_per_kwh ?? null;
    if (newVal === oldVal) continue;
    sets.push(`${columnFor[field]} = ?`);
    values.push(newVal as string | number | null);
    (next as unknown as Record<string, unknown>)[columnFor[field]] = newVal;
    diff.push({ field, old: oldVal, new: newVal });
  }
  const oldPlugs = readConnectors(current.connectors);
  const newPlugs = faultsForStatus('connectors' in changes ? keepFaults(oldPlugs, changes.connectors) : oldPlugs, next.status);
  if (JSON.stringify(newPlugs) !== JSON.stringify(oldPlugs)) {
    next.connectors = JSON.stringify(newPlugs);
    sets.push('connectors = ?');
    values.push(next.connectors);
    diff.push({ field: 'connectors', old: current.connectors, new: next.connectors });
  }
  if (diff.some((d) => d.field === 'adapters')) next.adapters = adaptersToDb(sanitizeAdapters(changes.adapters));
  if (appendLog) log = joinHistory(log, appendLog);
  if (log !== (current.verification_log ?? '')) {
    sets.push('verification_log = ?');
    values.push(log || null);
    next.verification_log = log || null;
  }
  // Cambio de estado hecho por el admin (edición directa o propuesta
  // aprobada): queda registrado como suyo y borra la nota del dueño.
  if (diff.some((d) => d.field === 'status')) {
    sets.push("status_updated_at = datetime('now')", "status_source = 'admin'", 'status_note = NULL');
  }
  if (typeof changes.lat === 'number' && typeof changes.lng === 'number') {
    sets.push('google_maps_url = ?');
    values.push(`https://www.google.com/maps/search/?api=1&query=${changes.lat},${changes.lng}`);
  }
  return { sets, values, diff, next };
}

async function handleStationApprove(stationId: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);

  const station = await getStation(env.DB, stationId);
  if (!station) return apiError('Estación no encontrada', 404);

  // Ubicación ajustada por el admin al revisar en el mapa (oct 2026):
  // opcional, { lat, lng } en el cuerpo. Sin cuerpo se aprueba tal cual.
  let adjust: { lat: number; lng: number } | null = null;
  try {
    const body = await request.json() as { lat?: unknown; lng?: unknown };
    if (body && (body.lat !== undefined || body.lng !== undefined)) {
      if (typeof body.lat !== 'number' || body.lat < 13 || body.lat > 18 ||
          typeof body.lng !== 'number' || body.lng < -93 || body.lng > -88) {
        return apiError('Ubicación ajustada fuera de Guatemala');
      }
      adjust = { lat: body.lat, lng: body.lng };
    }
  } catch { /* sin cuerpo: aprobar sin ajuste */ }
  const ADJUST_NOTE = `[Ubicación ajustada por admin al aprobar: ${requester.email}]`;

  // Caso 1: estación nueva pendiente → publicarla
  if (station.approval_status === 'pending') {
    const fix = adjust ? buildStationUpdate(station, adjust, ADJUST_NOTE) : null;
    const sets = ["approval_status = 'active'", ...(fix && fix.diff.length ? fix.sets : []), "updated_at = datetime('now')"];
    const values = fix && fix.diff.length ? fix.values : [];
    await env.DB.batch([
      env.DB.prepare(`UPDATE stations SET ${sets.join(', ')} WHERE id = ?`).bind(...values, stationId),
      eventStmt(env.DB, stationId, 'proposal_approved', requester, {
        kind: 'new_station', ...(fix && fix.diff.length ? { adjusted_location: fix.diff } : {}),
      }),
    ]);
    invalidateStationsCache();
    ctx.waitUntil(syncStationToNotion(env, stationId));
    return json({ ok: true });
  }

  // Caso 2: propuestas de corrección pendientes → aplicarlas todas
  const pending = await env.DB.prepare(
    "SELECT * FROM station_proposals WHERE station_id = ? AND status = 'pending' ORDER BY created_at"
  ).bind(stationId).all<{ id: number; submitted_by: string; changes: string }>();

  if (pending.results.length === 0) {
    return apiError('No hay ninguna propuesta pendiente para esta estación');
  }

  const today = new Date().toISOString().slice(0, 10);
  const stmts: D1PreparedStatement[] = [];
  let current = station;

  for (const p of pending.results) {
    let changes: Record<string, unknown> = {};
    try { changes = JSON.parse(p.changes) as Record<string, unknown>; } catch {}
    const { verification, ...fieldChanges } = changes as { verification?: string; [k: string]: unknown };
    // El admin movió el pin propuesto antes de aprobar: manda su ubicación.
    if (adjust && typeof fieldChanges.lat === 'number' && typeof fieldChanges.lng === 'number') {
      fieldChanges.lat = adjust.lat;
      fieldChanges.lng = adjust.lng;
    }

    const action = Object.keys(fieldChanges).filter(k => k !== 'lat' && k !== 'lng').length > 0
      ? 'Datos corregidos (aprobado por admin)'
      : typeof fieldChanges.lat === 'number' ? 'Ubicación corregida y verificada (aprobado por admin)' : 'Verificado en sitio (aprobado por admin)';
    const attribution = verification === 'error'
      ? `[Ubicación reportada errónea por: ${p.submitted_by}, aprobado ${today}]`
      : `[${action} — propuesto por: ${p.submitted_by}]`;

    const { sets, values, diff, next } = buildStationUpdate(current, fieldChanges, attribution);
    if (verification === 'verified') {
      sets.push("verification_status = 'verified'", "last_confirmed_at = datetime('now')", 'confirm_count = confirm_count + 1');
    } else if (verification === 'error') {
      // Oct 2026: un reporte ya no marca la estación sola; el admin decide.
      sets.push('open_reports = open_reports + 1');
    }
    if (sets.length > 0) {
      sets.push("updated_at = datetime('now')");
      stmts.push(env.DB.prepare(`UPDATE stations SET ${sets.join(', ')} WHERE id = ?`).bind(...values, stationId));
    }
    stmts.push(env.DB.prepare(
      "UPDATE station_proposals SET status = 'approved', reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?"
    ).bind(requester.email, p.id));
    stmts.push(eventStmt(env.DB, stationId, 'proposal_approved', requester, {
      proposal_id: p.id, submitted_by: p.submitted_by, verification: verification ?? null, changes: diff,
    }));
    if (verification === 'verified') stmts.push(eventStmt(env.DB, stationId, 'confirmed_ok', requester, { via_proposal: p.id, on_behalf_of: p.submitted_by }));
    if (verification === 'error') stmts.push(eventStmt(env.DB, stationId, 'reported_issue', requester, { via_proposal: p.id, on_behalf_of: p.submitted_by }));

    // Refrescar la vista local de la estación para la siguiente propuesta
    current = next;
  }

  // Ajuste del admin sobre una propuesta que no traía ubicación nueva.
  if (adjust) {
    const fix = buildStationUpdate(current, adjust, ADJUST_NOTE);
    if (fix.diff.length) {
      fix.sets.push("updated_at = datetime('now')");
      stmts.push(env.DB.prepare(`UPDATE stations SET ${fix.sets.join(', ')} WHERE id = ?`).bind(...fix.values, stationId));
      stmts.push(eventStmt(env.DB, stationId, 'updated', requester, { changes: fix.diff, via: 'approve_adjust' }));
    }
  }

  await env.DB.batch(stmts);
  invalidateStationsCache();
  ctx.waitUntil(syncStationToNotion(env, stationId));
  return json({ ok: true });
}

async function handleStationReject(stationId: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);

  const station = await getStation(env.DB, stationId);
  if (!station) return apiError('Estación no encontrada', 404);

  // Estación nueva pendiente: se marca rechazada (nunca se borra físicamente)
  if (station.approval_status === 'pending') {
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE stations SET approval_status = 'rejected', updated_at = datetime('now') WHERE id = ?"
      ).bind(stationId),
      eventStmt(env.DB, stationId, 'proposal_rejected', requester, { kind: 'new_station' }),
    ]);
    invalidateStationsCache();
    ctx.waitUntil(syncStationToNotion(env, stationId));
    return json({ ok: true });
  }

  // Propuestas de corrección: se descartan, la estación viva queda intacta
  const pending = await env.DB.prepare(
    "SELECT id, submitted_by FROM station_proposals WHERE station_id = ? AND status = 'pending'"
  ).bind(stationId).all<{ id: number; submitted_by: string }>();

  const stmts: D1PreparedStatement[] = [];
  for (const p of pending.results) {
    stmts.push(env.DB.prepare(
      "UPDATE station_proposals SET status = 'rejected', reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?"
    ).bind(requester.email, p.id));
    stmts.push(eventStmt(env.DB, stationId, 'proposal_rejected', requester, { proposal_id: p.id, submitted_by: p.submitted_by }));
  }
  if (stmts.length > 0) await env.DB.batch(stmts);
  return json({ ok: true });
}

async function handleGetDynamicStations(env: Env): Promise<Response> {
  // Query Notion for stations added via scan (Fuente is not empty)
  const results: unknown[] = [];
  let cursor: string | undefined;

  do {
    const body: Record<string, unknown> = {
      page_size: 100,
      filter: {
        and: [
          { property: 'Fuente', rich_text: { is_not_empty: true } },
          { property: 'Estado', select: { equals: 'Activo' } },
        ],
      },
    };
    if (cursor) body.start_cursor = cursor;

    const res = await fetch(`${NOTION_API}/databases/${env.NOTION_STATIONS_DB_ID}/query`, {
      method: 'POST',
      headers: notionHeaders(env.NOTION_TOKEN),
      body: JSON.stringify(body),
    });
    if (!res.ok) return apiError('Error consultando Notion', 502);

    const data = await res.json() as { results: NotionPage[]; has_more: boolean; next_cursor?: string };

    for (const page of data.results) {
      const lat = page.properties['Latitud']?.number;
      const lng = page.properties['Longitud']?.number;
      if (lat == null || lng == null) continue;

      let connectors: unknown[] = [];
      try {
        const raw = richText(page.properties['Conectores']);
        if (raw) connectors = JSON.parse(raw);
      } catch {}

      const access = richText(page.properties['Acceso']) || 'public';

      results.push({
        id: richText(page.properties['Station ID']),
        name: page.properties['Nombre']?.title?.[0]?.text?.content ?? 'Estación',
        address: richText(page.properties['Dirección']),
        zone: richText(page.properties['Zona']) || 'Guatemala',
        lat,
        lng,
        status: page.properties['Estado']?.select?.name === 'Activo' ? 'active' : 'maintenance',
        connectors: connectors.length > 0 ? connectors : [{ type: 'Type2', power_kw: 7.4, level: 'L2' }],
        network: richText(page.properties['Red']) || 'Desconocido',
        access: ['public', 'semi-public', 'private'].includes(access) ? access : 'public',
        // Sin el historial "[...]" (lleva correos de quien verificó).
        notes: splitNotes(richText(page.properties['Notas'])).text || undefined,
        verification: verificationFromSelect(page.properties['Verificacion']?.select?.name),
        googleMapsUrl: page.properties['Google Maps']?.url ?? undefined,
      });
    }

    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);

  // Ruta de respaldo heredada (Notion): no sabe qué estación es residencial y
  // devolvía su ubicación exacta. Se quitan las residenciales según D1 — esas
  // solo se publican por /api/stations, con ubicación aproximada.
  if (env.DB) {
    const { results: res } = await env.DB.prepare("SELECT id FROM stations WHERE type = 'residential'").all<{ id: string }>();
    const residential = new Set(res.map((r) => r.id));
    return json(results.filter((r) => !residential.has((r as { id: string }).id)));
  }
  return json(results);
}

// ─── Estaciones desde D1 (fuente de verdad; ver docs/plan-migracion-d1.md) ────

interface StationRow {
  id: string;
  type: string;
  name: string;
  address: string | null;
  zone: string | null;
  lat: number;
  lng: number;
  status: string;
  connectors: string;
  adapters: string | null;
  network: string | null;
  access: string;
  notes: string | null;
  verification_log: string | null;
  price_per_kwh: number | null;
  verification_status: string;
  google_maps_url: string | null;
  submitted_by: string | null;
  submitted_by_name: string | null;
}

// Caché en memoria del isolate: a esta escala evita ir a D1 en cada carga del
// mapa. Los writes (Fase 4) deben llamar invalidateStationsCache(). Cachés
// separadas para público/admin: la respuesta de admin incluye quién dio de
// alta cada estación (createdByName/createdByEmail) y esos datos NUNCA deben
// colarse en la respuesta cacheada que ven usuarios anónimos o no-admin.
let stationsCache: { body: string; expires: number } | null = null;
let stationsCacheAdmin: { body: string; expires: number } | null = null;
const STATIONS_CACHE_TTL_MS = 60_000;

export function invalidateStationsCache(): void {
  stationsCache = null;
  stationsCacheAdmin = null;
}

// Ubicación aproximada de las estaciones residenciales (oct 2026): el público
// no recibe la casa exacta, solo un punto desplazado entre 250 y 600 m en una
// dirección fija por estación. El desplazamiento sale de un HMAC con
// JWT_SECRET, así que no cambia entre visitas (no se puede "promediar") ni se
// puede revertir sin el secreto. El dueño y el admin ven la ubicación exacta.
const APPROX_MIN_M = 250;
const APPROX_MAX_M = 600;
async function approximateLocation(id: string, lat: number, lng: number, secret: string): Promise<{ lat: number; lng: number }> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret || 'ev-gt-approx'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`approx:${id}`)));
  const u1 = (mac[0] * 256 + mac[1]) / 65535;
  const u2 = (mac[2] * 256 + mac[3]) / 65535;
  const dist = APPROX_MIN_M + u1 * (APPROX_MAX_M - APPROX_MIN_M);
  const angle = u2 * 2 * Math.PI;
  const dLat = (dist * Math.cos(angle)) / 111320;
  const dLng = (dist * Math.sin(angle)) / (111320 * Math.cos((lat * Math.PI) / 180));
  return { lat: Math.round((lat + dLat) * 1e4) / 1e4, lng: Math.round((lng + dLng) * 1e4) / 1e4 };
}

async function handleGetStationsFromD1(request: Request, env: Env): Promise<Response> {
  if (!env.DB) return apiError('Base de datos no configurada', 503);

  const requester = await getUserFromToken(request, env);
  const isAdmin = requester?.role === 'admin';

  const cache = isAdmin ? stationsCacheAdmin : stationsCache;
  if (cache && Date.now() < cache.expires) {
    const body = requester && !isAdmin ? await withOwnExactLocations(cache.body, requester.email, env.DB) : cache.body;
    return new Response(body, {
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'X-Cache': 'hit' },
    });
  }

  const { results } = await env.DB.prepare(
    `SELECT s.id, s.type, s.name, s.address, s.zone, s.lat, s.lng, s.status, s.connectors, s.adapters, s.network, s.access,
            s.notes, s.verification_log, s.price_per_kwh, s.verification_status, s.google_maps_url, s.last_confirmed_at,
            s.confirm_count, s.open_reports, s.submitted_by, u.name AS submitted_by_name,
            s.status_note, s.status_updated_at, s.status_source
       FROM stations s
       LEFT JOIN users u ON u.email = s.submitted_by
      WHERE s.approval_status = 'active' AND s.status IN (${(isAdmin ? STATION_STATUSES : PUBLIC_STATUSES).map((x) => `'${x}'`).join(', ')})
      ORDER BY s.id`
  ).all<StationRow & {
    last_confirmed_at: string | null; confirm_count: number; open_reports: number;
    status_note: string | null; status_updated_at: string | null; status_source: string | null;
  }>();

  const stations = await Promise.all(results.map(async (r) => {
    // Residencial vista por alguien que no es admin: ubicación aproximada, sin
    // dirección ni link de Google Maps (que llevan la ubicación exacta).
    const hideExact = !isAdmin && r.type === 'residential';
    const approx = hideExact ? await approximateLocation(r.id, r.lat, r.lng, env.JWT_SECRET ?? '') : null;
    let connectors: unknown[] = [];
    try {
      const parsed = JSON.parse(r.connectors || '[]');
      if (Array.isArray(parsed)) connectors = parsed;
    } catch {}
    const adapters = parseAdapters(r.adapters);
    const split = splitNotes(r.notes);
    const notesText = split.text;
    const history = joinHistory(split.history, r.verification_log);
    // `verification` es el campo legado (pending|verified|error) que clientes
    // viejos entienden; `freshness` expone el estado real (incluye stale).
    const verification =
      r.verification_status === 'verified' ? 'verified'
      : r.verification_status === 'flagged' ? 'error'
      : 'pending';
    return {
      id: r.id,
      type: r.type === 'residential' ? 'residential' : 'public',
      name: r.name,
      address: hideExact ? '' : (r.address ?? ''),
      zone: r.zone || 'Guatemala',
      lat: approx ? approx.lat : r.lat,
      lng: approx ? approx.lng : r.lng,
      ...(hideExact ? { approximate: true } : {}),
      status: r.status,
      // Estado publicado por el dueño (Mis estaciones): nota corta y fecha.
      statusNote: r.status_note || undefined,
      statusUpdatedAt: r.status_updated_at || undefined,
      statusByOwner: r.status_source === 'owner' || undefined,
      statusByAdmin: r.status_source === 'admin' || undefined,
      connectors: connectors.length > 0 ? connectors : [{ type: 'Type2', power_kw: 7.4, level: 'L2' }],
      ...(adapters.length ? { adapters } : {}),
      network: r.network || 'Desconocido',
      access: ['public', 'semi-public', 'private'].includes(r.access) ? r.access : 'public',
      // Notas para usuarios: visibles para todos (también en residenciales,
      // oct 2026). El historial de verificación lleva el correo de quien
      // confirmó/reportó/corrigió, así que solo lo recibe el admin.
      notes: notesText || undefined,
      ...(isAdmin && history ? { verificationLog: history } : {}),
      // Precio por kWh en quetzales; 0 = gratis, ausente = no informado.
      ...(r.price_per_kwh != null ? { pricePerKwh: r.price_per_kwh } : {}),
      verification,
      freshness: r.verification_status,
      lastConfirmedAt: r.last_confirmed_at || undefined,
      confirmCount: r.confirm_count,
      openReports: r.open_reports,
      googleMapsUrl: hideExact ? undefined : (r.google_maps_url || undefined),
      // Quién dio de alta la estación: solo para el admin (protege al usuario
      // que registró una residencial de exponerse a otros usuarios/público).
      ...(isAdmin ? {
        createdByEmail: r.submitted_by || null,
        createdByName: r.submitted_by_name || null,
      } : {}),
    };
  }));

  const body = JSON.stringify(stations);
  if (isAdmin) {
    stationsCacheAdmin = { body, expires: Date.now() + STATIONS_CACHE_TTL_MS };
  } else {
    stationsCache = { body, expires: Date.now() + STATIONS_CACHE_TTL_MS };
  }
  const out = requester && !isAdmin ? await withOwnExactLocations(body, requester.email, env.DB) : body;
  return new Response(out, {
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'X-Cache': 'miss' },
  });
}

// El dueño de una residencial (quien la registró) sí ve su ubicación exacta.
// La lista en caché es la pública (aproximada); aquí solo se corrigen las
// estaciones propias de quien pregunta, con una consulta pequeña.
async function withOwnExactLocations(body: string, email: string, db: D1Database): Promise<string> {
  const { results } = await db.prepare(
    `SELECT id, lat, lng, address, google_maps_url FROM stations
      WHERE type = 'residential' AND approval_status = 'active' AND (owner_email = ? OR submitted_by = ?)`
  ).bind(email, email).all<{ id: string; lat: number; lng: number; address: string | null; google_maps_url: string | null }>();
  if (results.length === 0) return body;
  const own = new Map(results.map((r) => [r.id, r]));
  const list = JSON.parse(body) as Array<Record<string, unknown>>;
  for (const st of list) {
    const r = own.get(st.id as string);
    if (!r) continue;
    st.lat = r.lat; st.lng = r.lng; st.address = r.address ?? '';
    st.googleMapsUrl = r.google_maps_url || undefined;
    delete st.approximate;
  }
  return JSON.stringify(list);
}

// ─── Review handlers (D1) ─────────────────────────────────────────────────────

// Recalcula el rating agregado de la estación desde sus reseñas visibles.
function recalcRatingStmt(db: D1Database, stationId: string): D1PreparedStatement {
  return db.prepare(
    `UPDATE stations SET
       rating_avg = (SELECT ROUND(AVG(rating), 1) FROM reviews WHERE station_id = ?1 AND status = 'visible'),
       rating_count = (SELECT COUNT(*) FROM reviews WHERE station_id = ?1 AND status = 'visible')
     WHERE id = ?1`
  ).bind(stationId);
}

async function handleGetReviews(stationId: string, env: Env): Promise<Response> {
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const { results } = await env.DB.prepare(
    `SELECT r.id, r.station_id, r.rating, r.comment, r.author, r.created_at, s.name AS station_name
       FROM reviews r LEFT JOIN stations s ON s.id = r.station_id
      WHERE r.station_id = ? AND r.status = 'visible'
      ORDER BY r.created_at DESC LIMIT 50`
  ).bind(stationId).all<{ id: string; station_id: string; rating: number; comment: string | null; author: string | null; created_at: string; station_name: string | null }>();

  return json(results.map(r => ({
    id: r.id,
    stationId: r.station_id,
    stationName: r.station_name ?? '',
    rating: r.rating,
    text: r.comment ?? '',
    author: r.author || 'Anónimo',
    date: r.created_at,
  })));
}

async function handleGetRatings(env: Env): Promise<Response> {
  if (!env.DB) return json({});
  const { results } = await env.DB.prepare(
    `SELECT station_id, ROUND(AVG(rating), 1) AS avg, COUNT(*) AS count
       FROM reviews WHERE status = 'visible' GROUP BY station_id`
  ).all<{ station_id: string; avg: number; count: number }>();

  const result: Record<string, { avg: number; count: number }> = {};
  for (const r of results) result[r.station_id] = { avg: r.avg, count: r.count };
  return json(result);
}

async function handlePostReview(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await request.json() as {
    stationId: string; stationName: string;
    rating: number; text?: string; author?: string;
  };
  const { stationId, rating, text = '', author = 'Anónimo' } = body;
  if (!stationId || !rating || rating < 1 || rating > 5) {
    return apiError('stationId y rating (1-5) son requeridos');
  }
  if (!env.DB) return apiError('Base de datos no configurada', 503);

  const station = await getStation(env.DB, stationId);
  if (!station) return apiError(`Estación ${stationId} no encontrada`, 404);

  const requester = await getUserFromToken(request, env);
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO reviews (id, station_id, author, user_email, rating, comment) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(id, stationId, author, requester?.email ?? null, rating, text),
    recalcRatingStmt(env.DB, stationId),
  ]);

  // Aviso al admin de cada reseña nueva (oct 2026, a pedido de Rafa).
  const stars = '★'.repeat(rating) + '☆'.repeat(5 - rating);
  const who = requester ? `${requester.name} (${requester.email})` : `${author || 'Anónimo'} · sin cuenta`;
  ctx.waitUntil(notifyAdmin(env, `Nueva reseña: ${station.name}`,
    `${stars} · ${who}${text.trim() ? `\n"${text.trim().slice(0, 500)}"` : ''}`));

  return json({ id, ok: true }, 201);
}

async function handleUpdateReview(id: string, request: Request, env: Env): Promise<Response> {
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const body = await request.json() as { rating?: number; text?: string };

  const review = await env.DB.prepare('SELECT id, station_id FROM reviews WHERE id = ?').bind(id)
    .first<{ id: string; station_id: string }>();
  if (!review) return apiError('Reseña no encontrada', 404);

  const sets: string[] = [];
  const values: unknown[] = [];
  if (body.rating) {
    if (body.rating < 1 || body.rating > 5) return apiError('Rating debe ser 1-5');
    sets.push('rating = ?');
    values.push(body.rating);
  }
  if (body.text !== undefined) {
    sets.push('comment = ?');
    values.push(body.text);
  }
  if (sets.length === 0) return apiError('Nada que actualizar');

  await env.DB.batch([
    env.DB.prepare(`UPDATE reviews SET ${sets.join(', ')} WHERE id = ?`).bind(...values, id),
    recalcRatingStmt(env.DB, review.station_id),
  ]);
  return json({ ok: true });
}

async function handleDeleteReview(id: string, env: Env): Promise<Response> {
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const review = await env.DB.prepare('SELECT id, station_id FROM reviews WHERE id = ?').bind(id)
    .first<{ id: string; station_id: string }>();
  if (!review) return apiError('Reseña no encontrada', 404);

  // Moderación sin borrado físico: la reseña se oculta, no se elimina.
  await env.DB.batch([
    env.DB.prepare("UPDATE reviews SET status = 'hidden' WHERE id = ?").bind(id),
    recalcRatingStmt(env.DB, review.station_id),
  ]);
  return json({ ok: true });
}

// ─── Photo helpers ────────────────────────────────────────────────────────────

function base64ToUint8Array(base64: string): Uint8Array {
  const b64 = base64.includes(',') ? base64.split(',')[1] : base64;
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ─── Photo handlers (índice en D1; binario en KV) ─────────────────────────────

async function handleGetPhotos(stationId: string, env: Env): Promise<Response> {
  if (!env.DB) return json([]);
  const { results } = await env.DB.prepare(
    "SELECT id FROM photos WHERE station_id = ? AND status = 'visible' ORDER BY created_at"
  ).bind(stationId).all<{ id: string }>();
  return json(results.map(r => ({ id: r.id, url: `/api/photo/${r.id}` })));
}

// Claves de KV que NUNCA se sirven por /api/photo: "private/" (fotos de
// verificación de identidad) y "user:" (cuentas heredadas de antes de D1,
// con hash de contraseña). Esta ruta es pública y sin sesión.
function isPrivateKvKey(key: string): boolean {
  let decoded = key;
  try { decoded = decodeURIComponent(key); } catch { /* clave tal cual */ }
  return [key, decoded].some(k => /^(private\/|user:)/i.test(k.trim()));
}

async function handleGetPhoto(photoId: string, env: Env): Promise<Response> {
  if (!env.PHOTOS) {
    return new Response('KV no configurado', { status: 503 });
  }
  if (isPrivateKvKey(photoId)) return new Response('Foto no encontrada', { status: 404 });
  const result = await env.PHOTOS.getWithMetadata<{ contentType: string }>(photoId, { type: 'arrayBuffer' });
  if (!result.value) return new Response('Foto no encontrada', { status: 404 });

  return new Response(result.value, {
    headers: {
      'Content-Type': result.metadata?.contentType ?? 'image/jpeg',
      'Cache-Control': 'public, max-age=86400',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

async function handlePostPhoto(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!env.PHOTOS) {
    return apiError('Almacenamiento de fotos no configurado.', 503);
  }

  const body = await request.json() as {
    stationId: string; stationName: string;
    imageBase64: string; mimeType?: string; filename?: string;
  };
  const { stationId, imageBase64, mimeType = 'image/jpeg' } = body;
  if (!stationId || !imageBase64) return apiError('stationId e imageBase64 son requeridos');

  if (!env.DB) return apiError('Base de datos no configurada', 503);

  const station = await getStation(env.DB, stationId);
  if (!station) return apiError(`Estación ${stationId} no encontrada`, 404);

  const requester = await getUserFromToken(request, env);
  const bytes = base64ToUint8Array(imageBase64);
  const photoId = `${stationId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await env.PHOTOS.put(photoId, bytes.buffer, { metadata: { contentType: mimeType } });
  await env.DB.prepare(
    'INSERT INTO photos (id, station_id, kv_key, uploaded_by) VALUES (?, ?, ?, ?)'
  ).bind(photoId, stationId, photoId, requester?.email ?? null).run();

  // Aviso al admin de cada foto nueva, con enlace para verla (oct 2026).
  const who = requester ? `${requester.name} (${requester.email})` : 'Visitante sin cuenta';
  ctx.waitUntil(notifyAdmin(env, `Nueva foto: ${station.name}`,
    `${who}\nVer: ${new URL(request.url).origin}/api/photo/${encodeURIComponent(photoId)}`));

  return json({ photoId, url: `/api/photo/${photoId}` }, 201);
}

async function handleDeletePhoto(url: URL, env: Env): Promise<Response> {
  const photoId = url.searchParams.get('photoId');
  const stationId = url.searchParams.get('stationId');
  if (!photoId || !stationId) return apiError('photoId y stationId requeridos');

  // El índice se oculta (sin borrado físico del registro); el binario en KV
  // sí se elimina para no acumular almacenamiento de fotos retiradas.
  if (env.PHOTOS) await env.PHOTOS.delete(photoId);
  if (env.DB) {
    await env.DB.prepare("UPDATE photos SET status = 'hidden' WHERE id = ?").bind(photoId).run();
  }

  return json({ ok: true });
}

// ─── Crypto / JWT / Auth utilities ───────────────────────────────────────────

function b64url(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function parseB64url(str: string): Uint8Array {
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - base64.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

async function signJWT(payload: Record<string, unknown>, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const header = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const data = `${header}.${body}`;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return `${data}.${b64url(sig)}`;
}

async function verifyJWT(token: string, secret: string): Promise<Record<string, unknown> | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('HMAC', key, parseB64url(sig), enc.encode(`${header}.${body}`));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(parseB64url(body))) as Record<string, unknown>;
    if (typeof payload.exp === 'number' && Date.now() / 1000 > payload.exp) return null;
    return payload;
  } catch { return null; }
}

async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = b64url(saltBytes);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: saltBytes, iterations: 100_000, hash: 'SHA-256' }, key, 256);
  return { hash: b64url(bits), salt };
}

async function verifyPassword(password: string, hash: string, salt: string): Promise<boolean> {
  const saltBytes = parseB64url(salt);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: saltBytes, iterations: 100_000, hash: 'SHA-256' }, key, 256);
  return b64url(bits) === hash;
}

// ─── User model (D1, tabla users) ─────────────────────────────────────────────

interface UserRecord {
  email: string;
  name: string;
  phone?: string;
  passwordHash: string;
  salt: string;
  role: 'admin' | 'user';
  createdAt: string;
  subscriptionEnd?: string;
  identityStatus: IdentityStatus;
  identityPlate?: string;
  identityNote?: string;
  /** Preferencias sincronizadas entre dispositivos (oct 2026). */
  vehicleId?: string;
  savedIds?: string[];
  /** Adaptadores propios del conductor: conectores de ESTACIÓN que puede usar. */
  myAdapters?: string[];
  /** null = sin elegir; undefined = la base aún no tiene la columna. */
  carColor?: string | null;
  carName?: string | null;
}

type IdentityStatus = 'none' | 'pending' | 'verified' | 'rejected';

interface UserRow {
  email: string;
  name: string;
  phone: string | null;
  password_hash: string;
  salt: string;
  role: string;
  account_status: string;
  subscription_end: string | null;
  created_at: string;
  // Opcionales: no existen hasta aplicar docs/migracion-identidad.sql.
  identity_status?: string | null;
  identity_plate?: string | null;
  identity_note?: string | null;
  vehicle_id?: string | null;          // migración oct 2026 (docs/migracion-mi-auto.sql)
  saved_station_ids?: string | null;   // JSON: ["id1","id2"]
  car_color?: string | null;           // migración dic 2026 (docs/migracion-color-auto.sql)
  car_name?: string | null;
  my_adapters?: string | null;         // JSON: ["GBT"] (docs/migracion-mis-adaptadores.sql)
}

function rowToUser(r: UserRow): UserRecord {
  const idStatus = r.identity_status;
  return {
    email: r.email,
    name: r.name,
    phone: r.phone ?? undefined,
    passwordHash: r.password_hash,
    salt: r.salt,
    role: r.role === 'admin' ? 'admin' : 'user',
    createdAt: r.created_at,
    subscriptionEnd: r.subscription_end ?? undefined,
    identityStatus: idStatus === 'pending' || idStatus === 'verified' || idStatus === 'rejected' ? idStatus : 'none',
    identityPlate: r.identity_plate ?? undefined,
    identityNote: r.identity_note ?? undefined,
    vehicleId: r.vehicle_id ?? undefined,
    savedIds: parseSavedIds(r.saved_station_ids),
    myAdapters: parseAdapters(r.my_adapters),
    carColor: r.car_color,
    carName: r.car_name,
  };
}

function parseSavedIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

// Punto único para consultar si una cuenta tiene suscripción activa. Hoy
// ninguna función lo llama (no hay funciones premium todavía) — queda listo
// para cuando se active algo que dependa de ello.
function isSubscriptionActive(user: UserRecord): boolean {
  if (!user.subscriptionEnd) return false;
  return new Date(user.subscriptionEnd).getTime() > Date.now();
}

// Formato de teléfono guatemalteco: 8 dígitos, con o sin +502. Declarado por
// el usuario, no verificado (ver docs/plan-migracion-d1.md — sin proveedor
// de SMS/email transaccional integrado todavía).
function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, '').replace(/^502/, '');
  return /^\d{8}$/.test(digits) ? digits : null;
}

async function getUser(email: string, env: Env): Promise<UserRecord | null> {
  if (!env.DB) return null;
  const row = await env.DB.prepare(
    "SELECT * FROM users WHERE email = ? AND account_status = 'active'"
  ).bind(email.toLowerCase().trim()).first<UserRow>();
  return row ? rowToUser(row) : null;
}

async function saveUser(user: UserRecord, env: Env): Promise<void> {
  if (!env.DB) return;
  await env.DB.prepare(
    'UPDATE users SET name = ?, phone = ?, password_hash = ?, salt = ?, role = ?, subscription_end = ? WHERE email = ?'
  ).bind(
    user.name, user.phone ?? null, user.passwordHash, user.salt, user.role,
    user.subscriptionEnd ?? null, user.email.toLowerCase().trim(),
  ).run();
}

function getAuthToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  return header?.startsWith('Bearer ') ? header.slice(7) : null;
}

async function getUserFromToken(request: Request, env: Env): Promise<UserRecord | null> {
  const token = getAuthToken(request);
  if (!token || !env.JWT_SECRET) return null;
  const payload = await verifyJWT(token, env.JWT_SECRET);
  if (!payload || typeof payload.sub !== 'string') return null;
  return getUser(payload.sub, env);
}

// ─── Auth handlers ────────────────────────────────────────────────────────────

async function handleRegister(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!env.JWT_SECRET) return apiError('Autenticación no configurada en el servidor', 503);
  const body = await request.json() as { email?: string; password?: string; name?: string; phone?: string; acceptedTerms?: boolean };
  const email = body.email?.toLowerCase().trim() ?? '';
  const password = body.password ?? '';
  const name = body.name?.trim() ?? '';
  if (!email || !email.includes('@')) return apiError('Email inválido');
  if (password.length < 6) return apiError('La contraseña debe tener al menos 6 caracteres');
  if (!name) return apiError('El nombre es requerido');
  if (body.acceptedTerms !== true) return apiError('Debes aceptar los Términos de uso y la Política de privacidad');
  // Teléfono opcional al registrarse (oct 2026): se pide solo a quien
  // comparte un cargador en casa (AddStationModal), para bajar la fricción.
  const rawPhone = (body.phone ?? '').trim();
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  if (rawPhone && !phone) return apiError('Teléfono inválido — usa 8 dígitos (ej. 5512-3456)');

  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const existing = await env.DB.prepare('SELECT email FROM users WHERE email = ?').bind(email).first();
  if (existing) return apiError('Este email ya está registrado', 409);

  const { hash: passwordHash, salt } = await hashPassword(password);
  const role: 'admin' | 'user' = env.ADMIN_EMAIL && email === env.ADMIN_EMAIL.toLowerCase().trim() ? 'admin' : 'user';

  await env.DB.prepare(
    'INSERT INTO users (email, name, phone, password_hash, salt, role, last_login_at) VALUES (?, ?, ?, ?, ?, ?, datetime(\'now\'))'
  ).bind(email, name, phone, passwordHash, salt, role).run();
  // Si falla el registro de la aceptación no se bloquea la cuenta recién
  // creada: queda rastro en ops_log y se vuelve a pedir al solicitar o
  // publicar un cargador en casa (ahí sí es obligatorio que se guarde).
  await recordTermsAcceptance(env, email, 'register', null).catch(async (e) => {
    await logOp(env.DB!, 'terms_acceptance', false, { context: 'register', error: String(e) });
  });

  const token = await signJWT({ sub: email, name, role, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 86400 * 30 }, env.JWT_SECRET);

  ctx.waitUntil(notifyAdmin(
    env,
    'Nuevo usuario registrado',
    `Nombre: ${name}\nCorreo: ${email}\nTeléfono: ${phone ?? 'sin registrar'}\nRol: ${role}`,
  ));

  return json({ token, user: { email, name, phone: phone ?? undefined, role, subscriptionEnd: undefined, identityStatus: 'none' } }, 201);
}

async function handleLogin(request: Request, env: Env): Promise<Response> {
  if (!env.JWT_SECRET) return apiError('Autenticación no configurada en el servidor', 503);
  const body = await request.json() as { email?: string; password?: string };
  const email = body.email?.toLowerCase().trim() ?? '';
  const password = body.password ?? '';
  if (!email || !password) return apiError('Email y contraseña son requeridos');

  const user = await getUser(email, env);
  if (!user) return apiError('Email o contraseña incorrectos', 401);

  const ok = await verifyPassword(password, user.passwordHash, user.salt);
  if (!ok) return apiError('Email o contraseña incorrectos', 401);

  // Always grant admin role if email matches ADMIN_EMAIL, even if the record says 'user'
  const role: 'admin' | 'user' = (env.ADMIN_EMAIL && email === env.ADMIN_EMAIL.toLowerCase().trim()) ? 'admin' : user.role;
  if (env.DB) {
    await env.DB.prepare("UPDATE users SET role = ?, last_login_at = datetime('now') WHERE email = ?")
      .bind(role, email).run();
  }

  const token = await signJWT({ sub: email, name: user.name, role, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 86400 * 30 }, env.JWT_SECRET);
  return json({ token, user: { ...meResponse(user), role } });
}

async function handleGetMe(request: Request, env: Env): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('No autenticado', 401);
  return json(meResponse(user));
}

// Lo que el frontend recibe de la cuenta propia (login, /auth/me, perfil).
function meResponse(user: UserRecord) {
  return {
    email: user.email, name: user.name, phone: user.phone, role: user.role, subscriptionEnd: user.subscriptionEnd,
    vehicleId: user.vehicleId ?? null, savedIds: user.savedIds ?? [], myAdapters: user.myAdapters ?? [],
    carColor: user.carColor, carName: user.carName,
    identityStatus: user.identityStatus,
    identityPlate: user.identityPlate ? formatPlate(user.identityPlate) : undefined,
    identityNote: user.identityNote,
  };
}

async function handleUpdateProfile(request: Request, env: Env): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('No autenticado', 401);
  const body = await request.json() as { name?: string; phone?: string; vehicleId?: string | null; savedIds?: unknown; myAdapters?: unknown; carColor?: unknown; carName?: unknown };

  const name = body.name !== undefined ? body.name.trim() : user.name;
  if (!name) return apiError('El nombre es requerido');
  const phone = body.phone !== undefined ? normalizePhone(body.phone) : user.phone;
  if (body.phone !== undefined && !phone) return apiError('Teléfono inválido — usa 8 dígitos (ej. 5512-3456)');

  // "Mi auto" y "Guardadas" en la cuenta (oct 2026): se actualizan solo si
  // vienen en el cuerpo, para que la app pueda guardarlos sin tocar el resto.
  let vehicleId = user.vehicleId;
  if (body.vehicleId !== undefined) {
    if (body.vehicleId !== null && (typeof body.vehicleId !== 'string' || !/^[a-z0-9-]{1,80}$/.test(body.vehicleId))) {
      return apiError('Vehículo inválido');
    }
    vehicleId = body.vehicleId ?? undefined;
  }
  let savedIds = user.savedIds ?? [];
  if (body.savedIds !== undefined) {
    if (!Array.isArray(body.savedIds) || body.savedIds.some((x) => typeof x !== 'string' || !/^[\w.-]{1,120}$/.test(x))) {
      return apiError('Lista de guardadas inválida');
    }
    savedIds = Array.from(new Set(body.savedIds as string[])).slice(0, 300);
  }
  let myAdapters = user.myAdapters ?? [];
  if (body.myAdapters !== undefined) {
    if (!Array.isArray(body.myAdapters)) return apiError('Lista de adaptadores inválida');
    myAdapters = sanitizeAdapters(body.myAdapters);
  }

  // Color y nombre con que el usuario personaliza su auto (dic 2026).
  let carColor = user.carColor;
  if (body.carColor !== undefined) {
    if (typeof body.carColor !== 'string' || !/^#[0-9a-f]{6}$/.test(body.carColor)) return apiError('Color inválido');
    carColor = body.carColor;
  }
  let carName = user.carName;
  if (body.carName !== undefined) {
    if (typeof body.carName !== 'string') return apiError('Nombre del auto inválido');
    carName = body.carName.trim().slice(0, 20) || null;
  }

  if (body.name !== undefined || body.phone !== undefined) await saveUser({ ...user, name, phone: phone ?? undefined }, env);
  if ((body.vehicleId !== undefined || body.savedIds !== undefined) && env.DB) {
    try {
      await env.DB.prepare('UPDATE users SET vehicle_id = ?, saved_station_ids = ? WHERE email = ?')
        .bind(vehicleId ?? null, JSON.stringify(savedIds), user.email.toLowerCase().trim()).run();
    } catch {
      // Sin la migración (columnas vehicle_id / saved_station_ids) no rompe
      // nada: la app sigue guardando estas preferencias en el teléfono.
      return apiError('Preferencias no disponibles todavía', 503);
    }
  }
  // Aparte de lo anterior: si falta esta columna no debe tumbar "Mi auto".
  if (body.myAdapters !== undefined && env.DB) {
    try {
      await env.DB.prepare('UPDATE users SET my_adapters = ? WHERE email = ?')
        .bind(adaptersToDb(myAdapters), user.email.toLowerCase().trim()).run();
    } catch {
      return apiError('Preferencias no disponibles todavía', 503);
    }
  }
  if ((body.carColor !== undefined || body.carName !== undefined) && env.DB) {
    try {
      await env.DB.prepare('UPDATE users SET car_color = ?, car_name = ? WHERE email = ?')
        .bind(carColor ?? null, carName ?? null, user.email.toLowerCase().trim()).run();
    } catch {
      return apiError('Preferencias no disponibles todavía', 503);
    }
  }
  return json(meResponse({ ...user, name, phone: phone ?? undefined, vehicleId, savedIds, myAdapters, carColor, carName }));
}

async function handleChangePassword(request: Request, env: Env): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('No autenticado', 401);
  const body = await request.json() as { currentPassword?: string; newPassword?: string };
  if (!body.currentPassword || !body.newPassword) return apiError('currentPassword y newPassword son requeridos');
  if (body.newPassword.length < 6) return apiError('La nueva contraseña debe tener al menos 6 caracteres');
  const ok = await verifyPassword(body.currentPassword, user.passwordHash, user.salt);
  if (!ok) return apiError('Contraseña actual incorrecta', 401);
  const { hash, salt } = await hashPassword(body.newPassword);
  await saveUser({ ...user, passwordHash: hash, salt }, env);
  return json({ ok: true });
}

async function handleSetSubscription(request: Request, env: Env): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores pueden gestionar suscripciones', 403);
  const body = await request.json() as { email?: string; subscriptionEnd?: string | null };
  if (!body.email) return apiError('email requerido');
  const target = await getUser(body.email, env);
  if (!target) return apiError('Usuario no encontrado', 404);
  await saveUser({ ...target, subscriptionEnd: body.subscriptionEnd ?? undefined }, env);
  return json({ ok: true });
}

async function handleSetRole(request: Request, env: Env): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores pueden cambiar roles', 403);
  const body = await request.json() as { email?: string; role?: string };
  if (!body.email) return apiError('email requerido');
  if (body.role !== 'admin' && body.role !== 'user') return apiError('role debe ser "admin" o "user"');
  if (body.email.toLowerCase().trim() === requester.email && body.role !== 'admin') {
    return apiError('No puedes quitarte tu propio rol de administrador');
  }
  const target = await getUser(body.email, env);
  if (!target) return apiError('Usuario no encontrado', 404);
  await saveUser({ ...target, role: body.role }, env);
  return json({ ok: true });
}

async function handleDeleteUser(request: Request, env: Env): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores pueden eliminar usuarios', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const body = await request.json() as { email?: string };
  if (!body.email) return apiError('email requerido');
  const email = body.email.toLowerCase().trim();
  if (email === requester.email) return apiError('No puedes eliminar tu propia cuenta');
  const target = await getUser(email, env);
  if (!target) return apiError('Usuario no encontrado', 404);

  // Sin borrado físico (misma regla que estaciones/reseñas): la cuenta
  // queda deshabilitada, no desaparece de la base — deja de poder iniciar
  // sesión y sale del listado del panel de admin.
  await env.DB.prepare("UPDATE users SET account_status = 'disabled' WHERE email = ?").bind(email).run();
  return json({ ok: true });
}

async function handleListUsers(request: Request, env: Env): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return json([]);

  const { results } = await env.DB.prepare(
    // "*" y no la lista de columnas: si falta car_color/car_name la lista no se cae.
    `SELECT * FROM users WHERE account_status = 'active' ORDER BY created_at`
  ).all<{
    email: string; name: string; phone: string | null; role: string; created_at: string; subscription_end: string | null;
    identity_status: string | null; identity_plate: string | null; identity_verified_at: string | null;
    vehicle_id?: string | null; car_color?: string | null; car_name?: string | null;
  }>();

  return json(results.map(u => ({
    email: u.email,
    name: u.name,
    phone: u.phone ?? undefined,
    role: u.role,
    createdAt: u.created_at,
    subscriptionEnd: u.subscription_end ?? undefined,
    identityStatus: u.identity_status ?? 'none',
    identityPlate: u.identity_plate ? formatPlate(u.identity_plate) : undefined,
    identityVerifiedAt: u.identity_verified_at ?? undefined,
    vehicleId: u.vehicle_id ?? undefined,
    carColor: u.car_color ?? undefined,
    carName: u.car_name ?? undefined,
  })));
}

// GET /api/auth/terms-acceptances?email=… — historial de aceptaciones del
// aviso/términos de un usuario (solo admin), con el nombre de la estación
// cuando la aceptación fue al pedir o publicar un cargador en casa.
async function handleListTermsAcceptances(request: Request, env: Env, url: URL): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return json([]);
  const email = (url.searchParams.get('email') ?? '').toLowerCase().trim();
  if (!email) return apiError('email requerido');
  const { results } = await env.DB.prepare(
    `SELECT t.context, t.version, t.accepted_at, COALESCE(s1.name, s2.name) AS station_name
     FROM terms_acceptances t
     LEFT JOIN stations s1 ON t.context = 'host_station' AND s1.id = t.ref
     LEFT JOIN station_requests r ON t.context = 'request_use' AND r.id = t.ref
     LEFT JOIN stations s2 ON s2.id = r.station_id
     WHERE t.user_email = ?
     ORDER BY t.id DESC`
  ).bind(email).all<{ context: string; version: string; accepted_at: string; station_name: string | null }>();
  return json(results.map(r => ({
    context: r.context, version: r.version, acceptedAt: r.accepted_at, stationName: r.station_name ?? undefined,
  })));
}

// Genera una contraseña temporal legible (evita caracteres ambiguos como 0/O, 1/l/I).
function generateTempPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, b => alphabet[b % alphabet.length]).join('');
}

// El admin nunca puede leer una contraseña existente (solo se guarda su hash
// PBKDF2 — ver hashPassword). Lo que sí puede hacer es forzar una contraseña
// temporal nueva y comunicársela al usuario fuera de la app (teléfono/WhatsApp);
// por eso la respuesta trae el texto en claro una única vez, en el momento de
// generarla, y no vuelve a estar disponible después.
async function handleAdminResetPassword(request: Request, env: Env): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores pueden restablecer contraseñas', 403);
  const body = await request.json() as { email?: string };
  if (!body.email) return apiError('email requerido');
  const target = await getUser(body.email, env);
  if (!target) return apiError('Usuario no encontrado', 404);

  const tempPassword = generateTempPassword();
  const { hash, salt } = await hashPassword(tempPassword);
  await saveUser({ ...target, passwordHash: hash, salt }, env);
  return json({ ok: true, tempPassword });
}

// Solicitud pública de "olvidé mi contraseña": no hay envío de correo/SMS
// transaccional integrado todavía (ver CLAUDE.md), así que en vez de un link
// de recuperación esto solo avisa al admin por Telegram para que restablezca
// la cuenta desde el panel y le pase la contraseña temporal al usuario por
// otro medio. Responde siempre igual, exista o no la cuenta, para no filtrar
// qué correos están registrados.
async function handleRequestPasswordReset(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await request.json() as { email?: string };
  const email = body.email?.toLowerCase().trim() ?? '';
  if (email) {
    const target = await getUser(email, env);
    if (target) {
      ctx.waitUntil(notifyAdmin(
        env,
        'Solicitud de restablecer contraseña',
        `Usuario: ${target.name}\nCorreo: ${target.email}${target.phone ? `\nTeléfono: ${target.phone}` : ''}`,
      ));
    }
  }
  return json({ ok: true });
}

// Formulario público de "contactar al administrador" — patrocinios, consultas,
// o cualquier motivo. No requiere cuenta; solo avisa por Telegram, igual que
// el resto de notificaciones al admin.
async function handleContactAdmin(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await request.json() as { name?: string; email?: string; phone?: string; message?: string };
  const name = body.name?.trim() ?? '';
  const email = body.email?.trim() ?? '';
  const phone = normalizePhone(body.phone ?? '') ?? '';
  const message = body.message?.trim() ?? '';
  if (!email || !email.includes('@')) return apiError('Email inválido');
  if (!message) return apiError('El mensaje es requerido');

  ctx.waitUntil(notifyAdmin(
    env,
    'Nuevo mensaje de contacto',
    `De: ${name || 'Sin nombre'} (${email})${phone ? `\nTeléfono: ${phone}` : ''}\n\n${message}`,
  ));
  return json({ ok: true });
}

// ─── Visitas (contador simple; visibilidad solo para admin) ──────────────────
// No se guarda IP, user-agent ni ningún identificador — cada fila es solo un
// timestamp más país/departamento/ciudad aproximados. Por defecto vienen de
// los metadatos que Cloudflare ya adjunta a cada request en su borde
// (request.cf) — aproximado por IP, así que en zonas rurales o con datos
// móviles puede reflejar la ubicación de la torre/proveedor en vez de la del
// usuario exacto. Si el visitante acepta el permiso de ubicación del
// navegador (opcional, nunca bloquea la carga del mapa si lo rechaza o
// ignora), el frontend manda lat/lng y aquí se resuelven a un departamento/
// ciudad reales vía geocodificación inversa (Nominatim/OpenStreetMap) —
// **las coordenadas nunca se guardan**, solo el nombre del lugar ya resuelto,
// para no pasar de "ubicación aproximada" a "dato personal preciso".
// geo_source ('gps' | 'ip') indica cuál de las dos fuentes se usó en cada fila.
//
// Los timestamps se guardan en UTC (estándar). Guatemala es UTC-6 todo el año
// (no tiene horario de verano), así que para agrupar "por día" restamos 6
// horas antes de cortar la fecha — si no, una visita de las 8pm en Guatemala
// (2am UTC del día siguiente) se contaría en el día equivocado.
const GT_OFFSET = '-6 hours';

// Resuelve coordenadas a país/departamento/ciudad usando Nominatim (gratuito,
// sin API key). Nunca lanza — cualquier fallo (red, límite de tasa, etc.)
// devuelve null y el llamador cae de vuelta a la ubicación aproximada por IP.
// Deja rastro en ops_log ante cualquier fallo (op='reverse_geocode', ok=0)
// para poder ver la causa si Nominatim empieza a fallar seguido.
async function reverseGeocode(env: Env, lat: number, lng: number): Promise<{ country?: string; region?: string; city?: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  const logFailure = async (detail: string) => {
    if (!env.DB) return;
    try {
      await env.DB.prepare("INSERT INTO ops_log (op, ok, detail) VALUES ('reverse_geocode', 0, ?)").bind(detail).run();
    } catch { /* no hay nada razonable que hacer si el log mismo falla */ }
  };
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=10&addressdetails=1&accept-language=es`,
      {
        headers: { 'User-Agent': 'ev-guatemala-map (https://github.com/rafamejiaai360-cyber/ev-guatemala-map)' },
        signal: controller.signal,
      }
    );
    if (!res.ok) {
      await logFailure(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      return null;
    }
    const data = await res.json() as { address?: Record<string, string> };
    const addr = data.address ?? {};
    return {
      country: addr.country_code?.toUpperCase(),
      region: addr.state,
      city: addr.city ?? addr.town ?? addr.village ?? addr.municipality,
    };
  } catch (err) {
    await logFailure(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function handleTrackVisit(request: Request, env: Env, rawBody: string): Promise<Response> {
  if (!env.DB) return json({ ok: true }); // no bloquea la carga del mapa si falta D1
  try {
    const cf = (request as { cf?: { country?: string; city?: string; region?: string } }).cf;
    let country = cf?.country ?? null;
    let region = cf?.region ?? null;
    let city = cf?.city ?? null;
    let geoSource = 'ip';

    // El cuerpo se lee ANTES de responder al navegador (en el manejador de
    // rutas, no aquí) y se pasa ya listo — Cloudflare corta el flujo de la
    // petición apenas se envía la respuesta, así que leerlo después nunca
    // funciona.
    let body: { lat?: unknown; lng?: unknown; geoError?: unknown } = {};
    if (rawBody) {
      try { body = JSON.parse(rawBody); } catch { /* cuerpo inválido — seguimos con IP */ }
    }
    const lat = typeof body.lat === 'number' && body.lat >= -90 && body.lat <= 90 ? body.lat : null;
    const lng = typeof body.lng === 'number' && body.lng >= -180 && body.lng <= 180 ? body.lng : null;

    if (lat !== null && lng !== null) {
      const resolved = await reverseGeocode(env, lat, lng);
      if (resolved) {
        if (resolved.country) country = resolved.country;
        if (resolved.region) region = resolved.region;
        if (resolved.city) city = resolved.city;
        geoSource = 'gps';
      }
    } else if (typeof body.geoError === 'string') {
      // Por qué el navegador no dio coordenadas (rechazo, timeout, sin
      // soporte). No identifica a nadie, solo el código de error.
      await env.DB.prepare("INSERT INTO ops_log (op, ok, detail) VALUES ('geo_client_error', 0, ?)")
        .bind(body.geoError.slice(0, 200)).run().catch(() => {});
    }

    await env.DB.prepare(
      'INSERT INTO page_views (created_at, country, city, region, geo_source) VALUES (datetime(\'now\'), ?, ?, ?, ?)'
    ).bind(country, city, region, geoSource).run();
  } catch {
    // Falla en silencio (ej. tabla no migrada todavía) — nunca debe romper la carga del mapa.
  }
  return json({ ok: true });
}

// ─── Planificador de viaje (dic 2026) ────────────────────────────────────────
// La ruta por carretera (con alturas) y la búsqueda de lugares las calcula
// openrouteservice (HeiGIT, plan gratuito con límite diario; llave en el
// secreto ORS_API_KEY, nunca en el navegador). El cálculo de batería y
// paradas se hace en el teléfono (src/utils/tripPlanner.ts).
// Privacidad: origen y destino solo se envían a openrouteservice para
// calcular; aquí no se guardan (ni la IP). ops_log registra solo la
// distancia o el motivo del fallo, para ver el uso contra el límite diario.
// HeiGIT pasó el servicio de api.openrouteservice.org (apagado en nov 2026) a
// api.heigit.org. Confirmadas el 18 dic 2026 (ops_log): rutas en
// /openrouteservice/v2/..., búsqueda en /pelias/v1/autocomplete. Si alguna da
// 404 se prueba la siguiente; ops_log anota cuál respondió (`via`).
const ORS_ROUTE_URLS = [
  'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson',
  'https://api.heigit.org/v2/directions/driving-car/geojson',
  'https://api.openrouteservice.org/v2/directions/driving-car/geojson',
];
const ORS_PLACES_URLS = [
  'https://api.heigit.org/pelias/v1/autocomplete',
  'https://api.heigit.org/openrouteservice/geocode/autocomplete',
  'https://api.heigit.org/geocode/autocomplete',
  'https://api.openrouteservice.org/geocode/autocomplete',
];
const orsWorking: { route?: number; places?: number; placesLogged?: number } = {};

// Pide a la primera dirección que responda (no 404 ni error de red).
async function orsFetch(kind: 'route' | 'places', urls: string[], suffix: string, init: RequestInit): Promise<{ res: Response; via: number; tried: unknown[] }> {
  const start = orsWorking[kind] ?? 0;
  const order = [start, ...urls.map((_, i) => i).filter((i) => i !== start)];
  const tried: unknown[] = [];
  let lastErr: unknown = null;
  for (const i of order) {
    try {
      const res = await fetch(urls[i] + suffix, init);
      if (res.status === 404) { tried.push({ via: i, status: 404 }); continue; }
      orsWorking[kind] = i;
      return { res, via: i, tried };
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      tried.push({ via: i, error: String(e).slice(0, 80) });
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('sin dirección válida: ' + JSON.stringify(tried));
}
// Límite suave por visitante, en memoria del Worker (cada instancia lleva su
// cuenta; no escribe en KV ni D1). Protege el cupo diario de un abuso.
const TRIP_RL_MAX = 40;
const TRIP_RL_WINDOW_MS = 60 * 60 * 1000;
const tripRate = new Map<string, { n: number; since: number }>();
const placesCache = new Map<string, { at: number; data: unknown }>();

function tripRateLimited(request: Request): boolean {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const now = Date.now();
  const cur = tripRate.get(ip);
  if (!cur || now - cur.since > TRIP_RL_WINDOW_MS) { tripRate.set(ip, { n: 1, since: now }); return false; }
  cur.n += 1;
  if (tripRate.size > 5000) tripRate.clear();
  return cur.n > TRIP_RL_MAX;
}

// Comentarios del planificador en beta (dic 2026, pedido de Rafa): cada
// comentario llega directo a su Telegram. No se guarda el texto en la base;
// en ops_log solo queda el tipo (op='trip_feedback') para poder contarlos.
const FEEDBACK_RL_MAX = 6;
const feedbackRate = new Map<string, { n: number; since: number }>();
const FEEDBACK_KINDS: Record<string, string> = { ok: '👍 Me sirvió', error: '🐞 Tuvo un error', idea: '💡 Tengo una idea' };

async function handleTripFeedback(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const now = Date.now();
  const cur = feedbackRate.get(ip);
  if (!cur || now - cur.since > TRIP_RL_WINDOW_MS) feedbackRate.set(ip, { n: 1, since: now });
  else if (++cur.n > FEEDBACK_RL_MAX) return apiError('Ya recibimos varios comentarios tuyos. Intenta de nuevo en un rato.', 429);
  if (feedbackRate.size > 5000) feedbackRate.clear();

  const body = await request.json().catch(() => ({})) as {
    kind?: string; text?: string; contact?: string;
    ctx?: { screen?: string; vehicle?: string; battery?: number; dest?: string; km?: number; stops?: number; arrivePct?: number; verdict?: string; device?: string };
  };
  const kind = FEEDBACK_KINDS[body.kind ?? ''] ? body.kind! : '';
  const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 1000) : '';
  if (!kind && !text) return apiError('Cuéntanos algo antes de enviar.', 400);
  const contact = clean(body.contact, 80);
  const c = body.ctx ?? {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

  const requester = await getUserFromToken(request, env);
  const who = requester ? `${requester.name} (${requester.email})` : 'Visitante sin cuenta';
  const verdicts: Record<string, string> = { direct: 'llega sin cargar', stops: 'con paradas', 'charge-first': 'debe cargar antes de salir', 'no-station': 'no llega (sin estación)' };
  const trip = [
    clean(c.vehicle, 60),
    num(c.battery) !== null ? `sale con ${num(c.battery)}%` : '',
    clean(c.dest, 80) ? `a ${clean(c.dest, 80)}` : '',
    num(c.km) !== null ? `${num(c.km)} km` : '',
    num(c.stops) ? `${num(c.stops)} parada(s)` : '',
    verdicts[c.verdict ?? ''] ?? '',
    num(c.arrivePct) !== null && c.verdict && ['direct', 'stops'].includes(c.verdict) ? `llega con ${num(c.arrivePct)}%` : '',
  ].filter(Boolean).join(' · ');
  const lines = [
    kind ? FEEDBACK_KINDS[kind] : '💬 Comentario',
    text ? `"${text}"` : '',
    `De: ${who}`,
    contact ? `Contacto que dejó: ${contact}` : '',
    trip ? `Viaje: ${trip}` : 'Viaje: todavía no había calculado uno',
    [clean(c.screen, 40), clean(c.device, 40)].filter(Boolean).join(' · '),
  ].filter(Boolean);
  ctx.waitUntil(notifyAdmin(env, 'Comentario del planificador (beta)', lines.join('\n')));
  if (env.DB) {
    ctx.waitUntil(env.DB.prepare("INSERT INTO ops_log (op, ok, detail) VALUES ('trip_feedback', 1, ?)")
      .bind(JSON.stringify({ kind: kind || 'text' })).run().then(() => undefined).catch(() => undefined));
  }
  return json({ ok: true });
}

function inGuatemalaArea(lat: number, lng: number): boolean {
  // Guatemala y un margen para viajes a la frontera (México, Belice, Honduras, El Salvador).
  return lat >= 12.5 && lat <= 18.6 && lng >= -93.5 && lng <= -87.0;
}

async function handleTripRoute(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!env.ORS_API_KEY) return json({ error: 'El planificador aún no está activado.', code: 'no_key' }, 503);
  if (tripRateLimited(request)) return apiError('Demasiadas rutas seguidas. Intenta de nuevo en un rato.', 429);
  let body: { from?: unknown; to?: unknown; via?: unknown };
  try { body = await request.json(); } catch { return apiError('Datos inválidos'); }
  const pt = (v: unknown) => {
    if (!Array.isArray(v) || v.length !== 2) return null;
    const [lat, lng] = v.map(Number);
    return Number.isFinite(lat) && Number.isFinite(lng) && inGuatemalaArea(lat, lng) ? [lat, lng] : null;
  };
  const from = pt(body.from);
  const to = pt(body.to);
  if (!from || !to) return apiError('Origen o destino fuera de Guatemala.');
  // Paradas de carga intermedias (máx. 6): la ruta pasa por cada estación.
  const viaRaw = Array.isArray(body.via) ? body.via : [];
  if (viaRaw.length > 6) return apiError('Demasiadas paradas.');
  const stopPts = viaRaw.map(pt);
  if (stopPts.some((v) => !v)) return apiError('Parada fuera de Guatemala.');
  const points = [from, ...(stopPts as number[][]), to];

  const log = (ok: boolean, detail: unknown) => { if (env.DB) ctx.waitUntil(logOp(env.DB, 'trip_route', ok, detail)); };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const { res, via, tried } = await orsFetch('route', ORS_ROUTE_URLS, '', {
      method: 'POST',
      headers: { Authorization: env.ORS_API_KEY, 'Content-Type': 'application/json', Accept: 'application/geo+json, application/json' },
      body: JSON.stringify({
        coordinates: points.map((p) => [p[1], p[0]]),
        elevation: true,
        instructions: false,
        // Busca la calle más cercana hasta 2 km (casas o fincas lejos de la vía).
        radiuses: points.map(() => 2000),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let code: number | undefined;
      try { code = (JSON.parse(text) as { error?: { code?: number } }).error?.code; } catch { /* no es JSON */ }
      log(false, { status: res.status, code, via, tried });
      if (res.status === 429 || res.status === 403) return json({ error: 'El servicio de rutas alcanzó su límite por hoy. Intenta más tarde.', code: 'quota' }, 503);
      if (code === 2010 || code === 2009) return apiError('No encontramos una calle cerca del origen o del destino.', 422);
      return json({ error: 'No se pudo calcular la ruta. Intenta de nuevo.' }, 502);
    }
    const data = await res.json() as {
      features?: { geometry?: { coordinates?: number[][] }; properties?: { summary?: { distance?: number; duration?: number } } }[];
    };
    const f = data.features?.[0];
    const raw = f?.geometry?.coordinates ?? [];
    if (raw.length < 2) { log(false, { error: 'sin geometría' }); return json({ error: 'No se pudo calcular la ruta.' }, 502); }
    // Se adelgaza la línea: un punto cada ~120 m basta para el mapa y el cálculo.
    const coords: [number, number, number][] = [];
    let last: number[] | null = null;
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      const isEnd = i === raw.length - 1;
      if (last && !isEnd && Math.abs(c[1] - last[1]) + Math.abs(c[0] - last[0]) < 0.0011) continue;
      coords.push([Math.round(c[1] * 1e5) / 1e5, Math.round(c[0] * 1e5) / 1e5, Math.round(c[2] ?? 0)]);
      last = c;
    }
    const distanceKm = Math.round(((f?.properties?.summary?.distance ?? 0) / 1000) * 10) / 10;
    const durationMin = Math.round((f?.properties?.summary?.duration ?? 0) / 60);
    log(true, { km: distanceKm, stops: points.length - 2, via, tried });
    return json({ distanceKm, durationMin, coords });
  } catch (e) {
    log(false, { error: (e as Error).name === 'AbortError' ? 'timeout' : String(e).slice(0, 120) });
    return json({ error: 'El servicio de rutas no respondió. Intenta de nuevo.' }, 504);
  } finally {
    clearTimeout(timer);
  }
}

async function handleTripPlaces(request: Request, env: Env, url: URL): Promise<Response> {
  if (!env.ORS_API_KEY) return json({ error: 'El planificador aún no está activado.', code: 'no_key' }, 503);
  const q = (url.searchParams.get('q') ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (q.length < 3) return json([]);
  const key = q.toLowerCase();
  const hit = placesCache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return json(hit.data);
  if (tripRateLimited(request)) return apiError('Demasiadas búsquedas seguidas. Intenta de nuevo en un rato.', 429);
  const params = new URLSearchParams({ text: q, 'boundary.country': 'GT', size: '6', lang: 'es' });
  try {
    const { res, via, tried } = await orsFetch('places', ORS_PLACES_URLS, `?${params}`, {
      headers: { Authorization: env.ORS_API_KEY, Accept: 'application/json' },
    });
    if (!res.ok || orsWorking.placesLogged !== via) {
      orsWorking.placesLogged = via;
      if (env.DB) await logOp(env.DB, 'trip_places', res.ok, { status: res.status, via, tried });
    }
    if (!res.ok) {
      return json({ error: 'No se pudo buscar el lugar.' }, 502);
    }
    const data = await res.json() as { features?: { geometry?: { coordinates?: number[] }; properties?: { name?: string; label?: string; locality?: string; region?: string } }[] };
    const out = (data.features ?? []).flatMap((f) => {
      const c = f.geometry?.coordinates;
      if (!c || c.length < 2) return [];
      const p = f.properties ?? {};
      const detail = [p.locality, p.region].filter((v) => v && v !== p.name).join(', ');
      return [{ name: p.name ?? p.label ?? q, detail, lat: c[1], lng: c[0] }];
    });
    if (placesCache.size > 2000) placesCache.clear();
    placesCache.set(key, { at: Date.now(), data: out });
    return json(out);
  } catch (e) {
    if (env.DB) await logOp(env.DB, 'trip_places', false, { error: String(e).slice(0, 200) });
    return json({ error: 'No se pudo buscar el lugar.' }, 502);
  }
}

// ─── Comunidad de WhatsApp (6 dic 2026) ──────────────────────────────────────
// /comunidad y /comunidad/<origen> redirigen al enlace de la comunidad y
// cuentan el clic (solo fecha y origen; sin IP). Es la dirección corta para
// QR, videos y mensajes, y la que usan los botones de la app. Mantener el
// enlace igual que WHATSAPP_COMMUNITY_URL en src/config/community.ts.
const WHATSAPP_COMMUNITY_URL = 'https://chat.whatsapp.com/ECd0yei4V891DFz64hX2OX';
const COMMUNITY_SOURCES = ['perfil', 'actividad', 'invitacion', 'registro', 'contacto', 'compartir', 'qr', 'video'];

function handleCommunityRedirect(url: URL, env: Env, ctx: ExecutionContext): Response {
  const raw = (url.pathname.split('/')[2] || url.searchParams.get('src') || '').toLowerCase();
  const source = COMMUNITY_SOURCES.includes(raw) ? raw : 'enlace';
  // No cuentan: dispositivos de admin (la app agrega ?nc=1) ni las vistas
  // previas automáticas por rama, que usan la base real.
  const skip = url.searchParams.has('nc') || /^[^.]+-ev-guatemala-map\./.test(url.hostname);
  if (!skip && env.DB) {
    ctx.waitUntil(
      env.DB.prepare('INSERT INTO community_clicks (source) VALUES (?)').bind(source).run()
        .then(() => undefined).catch(() => undefined), // sin la tabla, solo no cuenta
    );
  }
  return new Response(null, {
    status: 302,
    headers: { Location: WHATSAPP_COMMUNITY_URL, 'Cache-Control': 'no-store' },
  });
}

async function handleGetCommunityStats(request: Request, env: Env): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  try {
    const since = (days: number) => `datetime(created_at, '${GT_OFFSET}') >= datetime('now', '${GT_OFFSET}', '-${days} days', 'start of day')`;
    const [total, today, last7, last30, bySource] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) AS n FROM community_clicks').first<{ n: number }>(),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM community_clicks WHERE ${since(0)}`).first<{ n: number }>(),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM community_clicks WHERE ${since(6)}`).first<{ n: number }>(),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM community_clicks WHERE ${since(29)}`).first<{ n: number }>(),
      env.DB.prepare('SELECT source, COUNT(*) AS n FROM community_clicks GROUP BY source ORDER BY n DESC').all<{ source: string; n: number }>(),
    ]);
    return json({
      total: total?.n ?? 0, today: today?.n ?? 0, last7Days: last7?.n ?? 0, last30Days: last30?.n ?? 0,
      bySource: bySource.results.map((r) => ({ source: r.source, count: r.n })),
    });
  } catch {
    return apiError('Falta la tabla community_clicks (docs/migracion-comunidad.sql)', 503);
  }
}

async function handleGetVisitStats(request: Request, env: Env): Promise<Response> {
  const requester = await getUserFromToken(request, env);
  if (!requester || requester.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);

  const [totalRow, todayRow, last7Row, last30Row, daily, byCountry, byRegion, byCity, geoSourceRows] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS n FROM page_views').first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM page_views WHERE datetime(created_at, '${GT_OFFSET}') >= datetime('now', '${GT_OFFSET}', 'start of day')`).first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM page_views WHERE datetime(created_at, '${GT_OFFSET}') >= datetime('now', '${GT_OFFSET}', '-6 days', 'start of day')`).first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM page_views WHERE datetime(created_at, '${GT_OFFSET}') >= datetime('now', '${GT_OFFSET}', '-29 days', 'start of day')`).first<{ n: number }>(),
    env.DB.prepare(
      `SELECT substr(datetime(created_at, '${GT_OFFSET}'), 1, 10) AS day, COUNT(*) AS n
         FROM page_views
        WHERE datetime(created_at, '${GT_OFFSET}') >= datetime('now', '${GT_OFFSET}', '-29 days', 'start of day')
        GROUP BY day
        ORDER BY day`
    ).all<{ day: string; n: number }>(),
    env.DB.prepare(
      `SELECT COALESCE(country, 'Desconocido') AS country, COUNT(*) AS n
         FROM page_views
        GROUP BY country
        ORDER BY n DESC
        LIMIT 15`
    ).all<{ country: string; n: number }>(),
    env.DB.prepare(
      `SELECT COALESCE(region, 'Desconocido') AS region, COALESCE(country, '') AS country, COUNT(*) AS n
         FROM page_views
        GROUP BY region, country
        ORDER BY n DESC
        LIMIT 15`
    ).all<{ region: string; country: string; n: number }>(),
    env.DB.prepare(
      `SELECT COALESCE(city, 'Desconocida') AS city, COALESCE(country, '') AS country, COUNT(*) AS n
         FROM page_views
        GROUP BY city, country
        ORDER BY n DESC
        LIMIT 15`
    ).all<{ city: string; country: string; n: number }>(),
    env.DB.prepare(
      `SELECT geo_source, COUNT(*) AS n
         FROM page_views
        WHERE geo_source IS NOT NULL
        GROUP BY geo_source`
    ).all<{ geo_source: string; n: number }>(),
  ]);

  const geoSource = { gps: 0, ip: 0 };
  for (const row of geoSourceRows.results) {
    if (row.geo_source === 'gps') geoSource.gps = row.n;
    else if (row.geo_source === 'ip') geoSource.ip = row.n;
  }

  return json({
    total: totalRow?.n ?? 0,
    today: todayRow?.n ?? 0,
    last7Days: last7Row?.n ?? 0,
    last30Days: last30Row?.n ?? 0,
    daily: daily.results.map(r => ({ day: r.day, count: r.n })),
    byCountry: byCountry.results.map(r => ({ country: r.country, count: r.n })),
    byRegion: byRegion.results.map(r => ({ region: r.region, country: r.country, count: r.n })),
    byCity: byCity.results.map(r => ({ city: r.city, country: r.country, count: r.n })),
    geoSource,
  });
}

// ─── Station PATCH handler ────────────────────────────────────────────────────

// Normalize an incoming edit payload to the subset of fields users are
// allowed to change. Shared by the direct admin edit and by user proposals,
// so both paths accept exactly the same shape.
// ─── Vehículos: catálogo editable + propuestas de usuarios (oct 2026) ──────────
// La lista base vive en src/data/vehicles.ts (frontend). La tabla `vehicles`
// guarda lo que el admin agrega o corrige (misma id = reemplaza; status
// 'hidden' = oculta) y la tabla `vehicle_proposals`, lo que proponen los
// usuarios para revisión. Fotos: solo el admin, binario en KV (PHOTOS).

const VEHICLE_CONNECTORS = ['CCS2', 'CHAdeMO', 'Type2', 'J1772', 'GBT', 'CCS1'];

interface VehicleRow {
  id: string; brand: string; model: string; year: string; range_km: number;
  battery_kwh: number | null; connectors: string | null; adapter_note: string | null;
  photo_key: string | null; verified: number; source: string | null; status: string;
  updated_at: string;
}

function vehicleRowToApi(r: VehicleRow) {
  let connectors: string[] | undefined;
  try { connectors = r.connectors ? JSON.parse(r.connectors) : undefined; } catch { connectors = undefined; }
  return {
    id: r.id,
    brand: r.brand,
    model: r.model,
    year: r.year,
    range_km: r.range_km,
    battery_kwh: r.battery_kwh ?? undefined,
    compatible_connectors: connectors && connectors.length ? connectors : undefined,
    adapter_note: r.adapter_note ?? undefined,
    image_url: r.photo_key ? `/api/photo/${r.photo_key}` : undefined,
    verified: r.verified === 1,
    source: r.source ?? undefined,
    status: r.status,
  };
}

// Valida y normaliza los datos de un vehículo (propuesta o edición de admin).
function normalizeVehicleInput(body: Record<string, unknown>): { data?: {
  brand: string; model: string; year: string; range_km: number;
  battery_kwh: number | null; connectors: string[];
}; error?: string } {
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const brand = str(body.brand, 40);
  const model = str(body.model, 60);
  const year = str(body.year, 4);
  const range = Number(body.range_km);
  const batteryRaw = body.battery_kwh;
  const battery = batteryRaw === null || batteryRaw === undefined || batteryRaw === '' ? null : Number(batteryRaw);
  const connectors = Array.isArray(body.connectors)
    ? Array.from(new Set(body.connectors.filter((c): c is string => typeof c === 'string' && VEHICLE_CONNECTORS.includes(c))))
    : [];
  if (!brand || !model) return { error: 'Marca y modelo son obligatorios.' };
  if (!/^(19|20)\d{2}$/.test(year)) return { error: 'Año inválido (usa 4 dígitos, ej. 2025).' };
  if (!Number.isFinite(range) || range < 50 || range > 1500) return { error: 'Autonomía inválida (entre 50 y 1500 km).' };
  if (battery !== null && (!Number.isFinite(battery) || battery < 5 || battery > 250)) return { error: 'Batería inválida (entre 5 y 250 kWh).' };
  return { data: { brand, model, year, range_km: Math.round(range), battery_kwh: battery, connectors } };
}

function vehicleSlug(brand: string, model: string, year: string): string {
  const clean = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${clean(brand)}-${clean(model)}-${year}`.slice(0, 80);
}

// GET /api/vehicles — público. Devuelve también las ocultas (status) para
// que el frontend pueda quitar de la lista base las que el admin ocultó.
async function handleGetVehicles(env: Env): Promise<Response> {
  if (!env.DB) return json([]);
  const { results } = await env.DB.prepare('SELECT * FROM vehicles ORDER BY brand, model').all<VehicleRow>();
  return json(results.map(vehicleRowToApi));
}

// POST /api/vehicle-proposals — requiere cuenta.
async function handlePostVehicleProposal(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('Necesitas una cuenta para proponer un vehículo.', 401);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const body = await request.json() as Record<string, unknown>;
  const { data, error } = normalizeVehicleInput(body);
  if (!data) return apiError(error ?? 'Datos inválidos');
  const vehicleId = typeof body.vehicleId === 'string' && body.vehicleId ? body.vehicleId.slice(0, 80) : null;
  const source = typeof body.source === 'string' ? body.source.trim().slice(0, 500) : null;
  // Límite simple contra abuso: máx. 10 propuestas pendientes por usuario.
  const pending = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM vehicle_proposals WHERE submitted_by = ? AND status = 'pending'"
  ).bind(user.email).first<{ n: number }>();
  if ((pending?.n ?? 0) >= 10) return apiError('Ya tienes 10 propuestas en revisión. Espera a que se revisen.', 429);
  const res = await env.DB.prepare(
    'INSERT INTO vehicle_proposals (vehicle_id, data, source, submitted_by) VALUES (?, ?, ?, ?)'
  ).bind(vehicleId, JSON.stringify(data), source || null, user.email).run();
  ctx.waitUntil(notifyAdmin(env, 'Vehículo por revisar',
    `${data.brand} ${data.model} ${data.year}${vehicleId ? ' (ya está en el catálogo)' : ' (nuevo)'} — por ${user.name}`));
  return json({ ok: true, id: res.meta.last_row_id }, 201);
}

// GET /api/vehicle-proposals — admin: pendientes; usuario: las suyas (?mine=1).
async function handleGetVehicleProposals(request: Request, env: Env, url: URL): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('No autenticado', 401);
  if (!env.DB) return json([]);
  const mine = url.searchParams.get('mine') === '1';
  if (!mine && user.role !== 'admin') return apiError('Solo administradores', 403);
  const stmt = mine
    ? env.DB.prepare('SELECT * FROM vehicle_proposals WHERE submitted_by = ? ORDER BY created_at DESC LIMIT 50').bind(user.email)
    : env.DB.prepare("SELECT p.*, u.name AS submitter_name FROM vehicle_proposals p LEFT JOIN users u ON u.email = p.submitted_by WHERE p.status = 'pending' ORDER BY p.created_at");
  const { results } = await stmt.all<{
    id: number; vehicle_id: string | null; data: string; source: string | null; submitted_by: string;
    submitter_name?: string | null; status: string; review_note: string | null; created_at: string;
  }>();
  return json(results.map(r => {
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(r.data); } catch { /* fila corrupta: se muestra vacía */ }
    return {
      id: r.id, vehicleId: r.vehicle_id, data, source: r.source ?? undefined, status: r.status,
      reviewNote: r.review_note ?? undefined, createdAt: r.created_at,
      // El correo de quien propone solo lo ve el admin.
      ...(mine ? {} : { submittedBy: r.submitted_by, submitterName: r.submitter_name ?? undefined }),
    };
  }));
}

async function upsertVehicle(db: D1Database, id: string, d: {
  brand: string; model: string; year: string; range_km: number; battery_kwh: number | null; connectors: string[];
}, extra: { verified: boolean; source: string | null; adapterNote?: string | null; status?: string; by: string; photoKey?: string | null }) {
  const existing = await db.prepare('SELECT photo_key FROM vehicles WHERE id = ?').bind(id).first<{ photo_key: string | null }>();
  const photoKey = extra.photoKey !== undefined ? extra.photoKey : existing?.photo_key ?? null;
  await db.prepare(
    `INSERT INTO vehicles (id, brand, model, year, range_km, battery_kwh, connectors, adapter_note, photo_key, verified, source, status, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET brand=excluded.brand, model=excluded.model, year=excluded.year,
       range_km=excluded.range_km, battery_kwh=excluded.battery_kwh, connectors=excluded.connectors,
       adapter_note=excluded.adapter_note, photo_key=excluded.photo_key, verified=excluded.verified,
       source=excluded.source, status=excluded.status, updated_by=excluded.updated_by, updated_at=datetime('now')`
  ).bind(
    id, d.brand, d.model, d.year, d.range_km, d.battery_kwh,
    d.connectors.length ? JSON.stringify(d.connectors) : null,
    extra.adapterNote ?? null, photoKey, extra.verified ? 1 : 0, extra.source, extra.status ?? 'visible', extra.by,
  ).run();
}

// POST /api/vehicle-proposals/:id/approve|reject — solo admin. Al aprobar, el
// admin puede mandar los datos corregidos y marcar la ficha como verificada.
async function handleResolveVehicleProposal(id: number, action: 'approve' | 'reject', request: Request, env: Env): Promise<Response> {
  const admin = await getUserFromToken(request, env);
  if (!admin || admin.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const p = await env.DB.prepare("SELECT * FROM vehicle_proposals WHERE id = ? AND status = 'pending'").bind(id)
    .first<{ id: number; vehicle_id: string | null; data: string; source: string | null }>();
  if (!p) return apiError('Propuesta no encontrada o ya revisada', 404);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : null;
  if (action === 'reject') {
    await env.DB.prepare("UPDATE vehicle_proposals SET status='rejected', reviewed_by=?, reviewed_at=datetime('now'), review_note=? WHERE id=?")
      .bind(admin.email, note, id).run();
    return json({ ok: true });
  }
  let input: Record<string, unknown> = {};
  try { input = JSON.parse(p.data); } catch { /* usa body */ }
  const { data, error } = normalizeVehicleInput({ ...input, ...(body.data as Record<string, unknown> | undefined) });
  if (!data) return apiError(error ?? 'Datos inválidos');
  const vehicleId = p.vehicle_id ?? vehicleSlug(data.brand, data.model, data.year);
  const source = typeof body.source === 'string' ? body.source.trim().slice(0, 500) : p.source;
  await upsertVehicle(env.DB, vehicleId, data, { verified: body.verified === true, source: source || null, by: admin.email });
  await env.DB.prepare("UPDATE vehicle_proposals SET status='approved', reviewed_by=?, reviewed_at=datetime('now'), review_note=? WHERE id=?")
    .bind(admin.email, note, id).run();
  return json({ ok: true, vehicleId });
}

// PUT /api/vehicles/:id — solo admin: crea/edita un vehículo del catálogo,
// lo oculta (status 'hidden') y opcionalmente sube su foto.
async function handlePutVehicle(id: string, request: Request, env: Env): Promise<Response> {
  const admin = await getUserFromToken(request, env);
  if (!admin || admin.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const body = await request.json() as Record<string, unknown>;
  const { data, error } = normalizeVehicleInput(body);
  if (!data) return apiError(error ?? 'Datos inválidos');
  const vehicleId = id === 'new' ? vehicleSlug(data.brand, data.model, data.year) : id.slice(0, 80);
  let photoKey: string | null | undefined;
  if (typeof body.imageBase64 === 'string' && body.imageBase64) {
    if (!env.PHOTOS) return apiError('Almacenamiento de fotos no configurado.', 503);
    const mime = typeof body.mimeType === 'string' && body.mimeType.startsWith('image/') ? body.mimeType : 'image/jpeg';
    const bytes = base64ToUint8Array(body.imageBase64);
    if (bytes.length > 1_500_000) return apiError('La foto pesa más de 1,5 MB. Usa una más liviana.');
    photoKey = `vehicle_${vehicleId}_${Date.now()}`;
    await env.PHOTOS.put(photoKey, bytes, { metadata: { contentType: mime } });
  } else if (body.removePhoto === true) {
    photoKey = null;
  }
  await upsertVehicle(env.DB, vehicleId, data, {
    verified: body.verified === true,
    source: typeof body.source === 'string' ? body.source.trim().slice(0, 500) || null : null,
    adapterNote: typeof body.adapter_note === 'string' ? body.adapter_note.trim().slice(0, 200) || null : null,
    status: body.status === 'hidden' ? 'hidden' : 'visible',
    by: admin.email,
    photoKey,
  });
  const row = await env.DB.prepare('SELECT * FROM vehicles WHERE id = ?').bind(vehicleId).first<VehicleRow>();
  return json(row ? vehicleRowToApi(row) : { ok: true });
}

function normalizeStationChanges(body: Record<string, unknown>): { changes: Record<string, unknown>; error?: string } {
  const changes: Record<string, unknown> = {};
  if (typeof body.name === 'string' && body.name.trim()) changes.name = body.name.trim();
  if (typeof body.address === 'string') changes.address = body.address.trim();
  if (typeof body.zone === 'string' && body.zone.trim()) changes.zone = body.zone.trim();
  if (typeof body.network === 'string') changes.network = body.network.trim();
  if (typeof body.access === 'string' && ['public', 'semi-public', 'private'].includes(body.access)) changes.access = body.access;
  if (typeof body.status === 'string' && STATION_STATUSES.includes(body.status)) changes.status = body.status;
  if (typeof body.type === 'string' && ['public', 'residential'].includes(body.type)) changes.type = body.type;
  if (Array.isArray(body.connectors)) changes.connectors = body.connectors;
  if (Array.isArray(body.adapters)) changes.adapters = sanitizeAdapters(body.adapters);
  if (typeof body.lat === 'number') {
    if (body.lat < 13 || body.lat > 18) return { changes, error: 'lat fuera de rango para Guatemala' };
    changes.lat = body.lat;
  }
  if (typeof body.lng === 'number') {
    if (body.lng < -93 || body.lng > -88) return { changes, error: 'lng fuera de rango para Guatemala' };
    changes.lng = body.lng;
  }
  if (typeof body.notes === 'string') changes.notes = cleanNotesInput(body.notes);
  if ('pricePerKwh' in body) {
    const price = parsePrice(body.pricePerKwh);
    if (price === undefined) return { changes, error: 'Precio por kWh no válido (entre 0 y 100 quetzales)' };
    changes.pricePerKwh = price;
  }
  return { changes };
}

// Admins edit the live listing directly. Any other logged-in user gets the
// same form, but their edit is stored as a proposal in station_proposals —
// it never touches the live data until an admin approves it via
// handleStationApprove.
async function handlePatchStation(stationId: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('Debes iniciar sesión para editar estaciones', 401);
  if (!env.DB) return apiError('Base de datos no configurada', 503);

  const station = await getStation(env.DB, stationId);
  if (!station) return apiError('Estación no encontrada', 404);

  const body = await request.json() as Record<string, unknown>;
  const { changes, error } = normalizeStationChanges(body);
  if (error) return apiError(error);
  if (Object.keys(changes).length === 0) return apiError('Nada que actualizar');

  if (user.role !== 'admin') {
    const result = await env.DB.prepare(
      'INSERT INTO station_proposals (station_id, submitted_by, changes) VALUES (?, ?, ?)'
    ).bind(stationId, user.email, JSON.stringify(changes)).run();
    const proposalId = result.meta.last_row_id;
    await eventStmt(env.DB, stationId, 'proposal_submitted', user, { proposal_id: proposalId, changes }).run();
    ctx.waitUntil(notifyAdmin(env, 'Corrección pendiente',
      `${station.name} — propuesta por ${user.email}`));
    return json({ ok: true, applied: false, pending: true });
  }

  const { sets, values, diff } = buildStationUpdate(station, changes);
  if (sets.length === 0) return json({ ok: true, applied: true });
  sets.push("updated_at = datetime('now')");

  await env.DB.batch([
    env.DB.prepare(`UPDATE stations SET ${sets.join(', ')} WHERE id = ?`).bind(...values, stationId),
    eventStmt(env.DB, stationId, 'updated', user, { changes: diff }),
  ]);
  invalidateStationsCache();
  ctx.waitUntil(syncStationToNotion(env, stationId));
  return json({ ok: true, applied: true });
}

// Any logged-in user can confirm a station's real-world location or flag it
// as wrong once they're physically there. Admins apply the change
// immediately. Everyone else's submission is stored as a "Propuesta *" on
// the same page — it never touches the live Verificacion/Latitud/Longitud
// until an admin approves it via handleStationApprove. In both cases only
// location/verification fields are ever touched, never name/connectors/
// network, so this can't be used to vandalize listing data.
async function handleVerifyStation(stationId: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('Debes iniciar sesión para verificar una estación', 401);
  if (!env.DB) return apiError('Base de datos no configurada', 503);

  const body = await request.json() as { status?: string; lat?: number; lng?: number };
  if (body.status !== 'verified' && body.status !== 'error') {
    return apiError('status debe ser "verified" o "error"');
  }
  if (body.lat != null && (typeof body.lat !== 'number' || body.lat < 13 || body.lat > 18)) {
    return apiError('lat fuera de rango para Guatemala');
  }
  if (body.lng != null && (typeof body.lng !== 'number' || body.lng < -93 || body.lng > -88)) {
    return apiError('lng fuera de rango para Guatemala');
  }

  const station = await getStation(env.DB, stationId);
  if (!station) return apiError('Estación no encontrada', 404);

  const today = new Date().toISOString().slice(0, 10);

  if (user.role === 'admin') {
    const action = body.status === 'verified'
      ? (body.lat != null ? 'Ubicación corregida y verificada' : 'Verificado en sitio')
      : 'Reportado con ubicación errónea';
    const attribution = `[${action} por: ${user.email}, ${today}]`;
    const log = joinHistory(station.verification_log, attribution);

    const sets: string[] = ['verification_log = ?', "updated_at = datetime('now')"];
    const values: unknown[] = [log];
    if (body.status === 'verified') {
      sets.push("verification_status = 'verified'", "last_confirmed_at = datetime('now')", 'confirm_count = confirm_count + 1');
      if (body.lat != null && body.lng != null) {
        sets.push('lat = ?', 'lng = ?', 'google_maps_url = ?');
        values.push(body.lat, body.lng, `https://www.google.com/maps/search/?api=1&query=${body.lat},${body.lng}`);
      }
    } else {
      // Oct 2026: los reportes ya no cambian el estado solos; solo suman a la
      // cola de la pestaña "Reportes" del panel, donde el admin decide.
      sets.push('open_reports = open_reports + 1');
    }

    await env.DB.batch([
      env.DB.prepare(`UPDATE stations SET ${sets.join(', ')} WHERE id = ?`).bind(...values, stationId),
      eventStmt(env.DB, stationId, body.status === 'verified' ? 'confirmed_ok' : 'reported_issue', user,
        body.lat != null ? { lat: body.lat, lng: body.lng } : {}),
    ]);
    invalidateStationsCache();
    ctx.waitUntil(syncStationToNotion(env, stationId));
    return json({ ok: true, applied: true });
  }

  // Non-admin con corrección de UBICACIÓN: eso sí es una edición de datos y
  // pasa por moderación (cola de propuestas) antes de tocar el mapa.
  if (body.status === 'verified' && body.lat != null && body.lng != null) {
    const changes = { verification: 'verified', lat: body.lat, lng: body.lng };
    const result = await env.DB.prepare(
      'INSERT INTO station_proposals (station_id, submitted_by, changes) VALUES (?, ?, ?)'
    ).bind(stationId, user.email, JSON.stringify(changes)).run();
    await eventStmt(env.DB, stationId, 'proposal_submitted', user, {
      proposal_id: result.meta.last_row_id, changes,
    }).run();
    ctx.waitUntil(notifyAdmin(env, 'Corrección de ubicación pendiente',
      `${station.name} — propuesta por ${user.email}`));
    return json({ ok: true, applied: false, pending: true });
  }

  // Non-admin confirmación/reporte simple: es una opinión, se aplica de
  // inmediato — así el mapa refleja la realidad sin esperar moderación.
  if (body.status === 'verified') {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE stations SET verification_status = 'verified',
           last_confirmed_at = datetime('now'), confirm_count = confirm_count + 1,
           updated_at = datetime('now') WHERE id = ?`
      ).bind(stationId),
      eventStmt(env.DB, stationId, 'confirmed_ok', user, {}),
    ]);
    invalidateStationsCache();
    ctx.waitUntil(syncStationToNotion(env, stationId));
    return json({ ok: true, applied: true });
  }

  // Reporte de problema: queda en la cola del admin (pestaña "Reportes").
  // Oct 2026, a pedido de Rafa: ya no se marca 'flagged' sola — el admin
  // investiga (llama o va al lugar) y decide el estado.
  await eventStmt(env.DB, stationId, 'reported_issue', user, { kind: 'broken', via: 'verify' }).run();
  const open = await refreshOpenReports(env.DB, stationId);
  invalidateStationsCache();
  ctx.waitUntil(syncStationToNotion(env, stationId));
  return json({ ok: true, applied: true, openReports: open });
}

// ─── Reportes de un toque: "¿Cómo encontraste el punto de carga?" ────────────
// Oct 2026. Cualquiera puede reportar, con o sin cuenta. Un reporte NUNCA
// cambia el estado de la estación: llega al admin (Telegram + pestaña
// "Reportes"), que investiga y decide con /api/stations/:id/reports/resolve.
// Los reportes son eventos 'reported_issue' (inmutables); "sin revisar" =
// posteriores al último 'report_resolved' de esa estación.
const REPORT_KINDS: Record<string, string> = {
  ok: 'Cargué bien',
  partial: 'Funciona a medias',
  broken: 'No funciona',
  blocked: 'No pude usarla',
  gone: 'Ya no existe',
};
const REPORT_WINDOW_S = 6 * 3600; // un reporte por persona y estación cada 6 h
const REPORT_COMMENT_MAX = 280;

const OPEN_REPORTS_SQL = `event_type = 'reported_issue' AND id > COALESCE(
  (SELECT MAX(r.id) FROM station_events r WHERE r.station_id = station_events.station_id AND r.event_type = 'report_resolved'), 0)`;

async function refreshOpenReports(db: D1Database, stationId: string): Promise<number> {
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM station_events WHERE station_id = ? AND ${OPEN_REPORTS_SQL}`
  ).bind(stationId).first<{ n: number }>();
  const n = row?.n ?? 0;
  await db.prepare("UPDATE stations SET open_reports = ?, updated_at = datetime('now') WHERE id = ?").bind(n, stationId).run();
  return n;
}

async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret || 'ev-gt-report'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
  return Array.from(mac.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

function cleanComment(v: unknown): string {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, REPORT_COMMENT_MAX) : '';
}

function daysAgoLabel(sqlUtc: string | null): string {
  if (!sqlUtc) return 'nunca';
  const days = Math.floor((Date.now() - Date.parse(sqlUtc.replace(' ', 'T') + 'Z')) / 86_400_000);
  return days <= 0 ? 'hoy' : days === 1 ? 'hace 1 día' : `hace ${days} días`;
}

async function handlePostStationReport(stationId: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const user = await getUserFromToken(request, env);
  const body = await request.json().catch(() => ({})) as { kind?: unknown; connector?: unknown; comment?: unknown; reportId?: unknown; token?: unknown };
  const station = await getStation(env.DB, stationId);
  if (!station || station.approval_status !== 'active' || station.status === 'gone') return apiError('Estación no encontrada', 404);
  const secret = env.JWT_SECRET ?? '';

  // Detalle opcional después del toque: { reportId, token, comment }. El
  // token (HMAC del id) prueba que lo manda quien hizo el reporte, aunque no
  // tenga cuenta. Un solo detalle por reporte.
  if (body.reportId != null) {
    const reportId = Number(body.reportId);
    const comment = cleanComment(body.comment);
    if (!Number.isInteger(reportId) || !comment) return apiError('Falta el detalle');
    if (body.token !== await hmacHex(secret, `report:${reportId}`)) return apiError('No se pudo validar el reporte', 403);
    const report = await env.DB.prepare(
      "SELECT payload FROM station_events WHERE id = ? AND station_id = ? AND event_type IN ('reported_issue', 'confirmed_ok')"
    ).bind(reportId, stationId).first<{ payload: string }>();
    if (!report) return apiError('Reporte no encontrado', 404);
    const dup = await env.DB.prepare(
      "SELECT 1 FROM station_events WHERE station_id = ? AND event_type = 'report_detail' AND json_extract(payload, '$.report_id') = ?"
    ).bind(stationId, reportId).first();
    if (dup) return apiError('Ya agregaste un detalle a este reporte', 409);
    await eventStmt(env.DB, stationId, 'report_detail', user, { report_id: reportId, comment, anon: !user }, 'anonymous').run();
    const kind = (JSON.parse(report.payload || '{}') as { kind?: string }).kind ?? 'broken';
    if (kind !== 'ok') ctx.waitUntil(notifyAdmin(env, `Detalle del reporte: ${station.name}`, `"${comment}"`));
    return json({ ok: true });
  }

  const kind = typeof body.kind === 'string' && body.kind in REPORT_KINDS ? body.kind : null;
  if (!kind) return apiError('Tipo de reporte no válido');
  const comment = cleanComment(body.comment);
  // Conector que falló (dic 2026): su posición en la lista, o 'all'. Se guarda
  // el nombre, que sigue siendo legible aunque la lista cambie después.
  let connector: string | null = null;
  const labels = connectorLabels(readConnectors(station.connectors));
  if (body.connector != null && (kind === 'broken' || kind === 'partial') && labels.length > 1) {
    connector = body.connector === 'all' ? 'Todos los conectores' : labels[Number(body.connector)] ?? null;
    if (!connector) return apiError('Conector no válido');
  }

  // Límite: un reporte por persona y estación cada 6 h. Con cuenta se mira el
  // historial; sin cuenta, una marca temporal en KV con un HMAC de la IP (la
  // IP nunca se guarda) que vence sola.
  if (user) {
    const recent = await env.DB.prepare(
      `SELECT 1 FROM station_events WHERE station_id = ? AND actor_email = ?
         AND event_type IN ('reported_issue', 'confirmed_ok') AND created_at >= datetime('now', ?)`
    ).bind(stationId, user.email, `-${REPORT_WINDOW_S} seconds`).first();
    if (recent) return apiError('Ya reportaste esta estación hace poco. ¡Gracias!', 429);
  } else if (env.PHOTOS) {
    const ip = request.headers.get('CF-Connecting-IP') ?? '';
    const rlKey = `private/rl/report/${await hmacHex(secret, `${ip}|${stationId}`)}`;
    if (await env.PHOTOS.get(rlKey)) return apiError('Ya reportaste esta estación hace poco. ¡Gracias!', 429);
    await env.PHOTOS.put(rlKey, '1', { expirationTtl: REPORT_WINDOW_S });
  }

  const payload = { kind, ...(connector ? { connector } : {}), ...(comment ? { comment } : {}), anon: !user };
  let reportId: number;
  if (kind === 'ok') {
    const [, ev] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE stations SET verification_status = 'verified', last_confirmed_at = datetime('now'),
           confirm_count = confirm_count + 1, updated_at = datetime('now') WHERE id = ?`
      ).bind(stationId),
      eventStmt(env.DB, stationId, 'confirmed_ok', user, payload, 'anonymous'),
    ]);
    reportId = Number(ev.meta.last_row_id);
  } else {
    const ev = await eventStmt(env.DB, stationId, 'reported_issue', user, payload, 'anonymous').run();
    reportId = Number(ev.meta.last_row_id);
    const open = await refreshOpenReports(env.DB, stationId);
    const who = user ? `${user.name} (${user.email})` : 'Visitante sin cuenta';
    const origin = new URL(request.url).origin;
    ctx.waitUntil(notifyAdmin(env, `Reporte: ${station.name}`,
      `"${REPORT_KINDS[kind]}"${connector ? ` · ${connector}` : ''} · ${who}` +
      (comment ? `\nComentario: "${comment}"` : '') +
      `\nReportes sin revisar: ${open} · Última carga confirmada: ${daysAgoLabel(station.last_confirmed_at ?? null)}` +
      `\nRevisar: ${origin}/admin`));
  }
  invalidateStationsCache();
  return json({ ok: true, reportId, token: await hmacHex(secret, `report:${reportId}`) }, 201);
}

// Cola del admin: reportes sin revisar agrupados por estación (más reciente
// primero), con el detalle que agregó cada quien.
async function handleListReports(request: Request, env: Env): Promise<Response> {
  const admin = await getUserFromToken(request, env);
  if (!admin || admin.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  type Ev = { id: number; station_id: string; actor_email: string | null; actor_name: string | null; payload: string; created_at: string };
  const { results: evs } = await env.DB.prepare(
    `SELECT e.id, e.station_id, e.actor_email, u.name AS actor_name, e.payload, e.created_at
       FROM station_events e LEFT JOIN users u ON u.email = e.actor_email
      WHERE ${OPEN_REPORTS_SQL.replace(/\bevent_type\b/, 'e.event_type').replace(/\bid >/, 'e.id >').replace('station_events.station_id', 'e.station_id')}
      ORDER BY e.id DESC LIMIT 500`
  ).all<Ev>();
  if (!evs.length) return json([]);
  const ids = Array.from(new Set(evs.map((e) => e.station_id)));
  const marks = ids.map(() => '?').join(', ');
  const { results: sts } = await env.DB.prepare(
    `SELECT id, name, type, access, zone, status, status_note, status_updated_at, status_source, last_confirmed_at, connectors
       FROM stations WHERE id IN (${marks})`
  ).bind(...ids).all<{
    id: string; name: string; type: string; access: string; zone: string | null; status: string; status_note: string | null;
    status_updated_at: string | null; status_source: string | null; last_confirmed_at: string | null; connectors: string;
  }>();
  const { results: details } = await env.DB.prepare(
    `SELECT payload FROM station_events WHERE event_type = 'report_detail' AND station_id IN (${marks})`
  ).bind(...ids).all<{ payload: string }>();
  const detailBy = new Map<number, string>();
  for (const d of details) {
    const p = JSON.parse(d.payload || '{}') as { report_id?: number; comment?: string };
    if (p.report_id && p.comment) detailBy.set(p.report_id, p.comment);
  }
  const byStation = new Map(sts.map((s) => [s.id, s]));
  const out = ids.filter((id) => byStation.has(id)).map((id) => {
    const s = byStation.get(id)!;
    return {
      id: s.id, name: s.name, type: s.type, access: s.access, zone: s.zone || '', status: s.status,
      statusNote: s.status_note, statusUpdatedAt: s.status_updated_at, statusSource: s.status_source,
      lastConfirmedAt: s.last_confirmed_at, connectors: readConnectors(s.connectors),
      reports: evs.filter((e) => e.station_id === id).map((e) => {
        const p = JSON.parse(e.payload || '{}') as { kind?: string; connector?: string; comment?: string; anon?: boolean };
        return {
          id: e.id, kind: p.kind ?? 'broken', connector: p.connector ?? null, comment: p.comment ?? detailBy.get(e.id) ?? null,
          email: e.actor_email, name: e.actor_name, anon: !e.actor_email, createdAt: e.created_at,
        };
      }),
    };
  });
  return json(out);
}

// El admin cierra los reportes de una estación tras investigar, y de paso
// (opcional) le pone el estado que comprobó, con nota visible para usuarios.
async function handleResolveReports(stationId: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const admin = await getUserFromToken(request, env);
  if (!admin || admin.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const station = await getStation(env.DB, stationId);
  if (!station) return apiError('Estación no encontrada', 404);
  const body = await request.json().catch(() => ({})) as { status?: unknown; note?: unknown; out?: unknown; plugs?: unknown };
  const status = typeof body.status === 'string' && body.status ? body.status : null;
  if (status && !STATION_STATUSES.includes(status)) return apiError('Estado no válido');
  const rawNote = typeof body.note === 'string' ? body.note.trim().replace(/\s+/g, ' ') : '';
  if (rawNote.length > 140) return apiError('La nota debe tener máximo 140 caracteres');
  const note = !status || status === 'active' ? null : (rawNote || null);
  const open = station.open_reports ?? 0;

  // Conectores en falla: posiciones en `out`; `plugs` son los tipos que veía
  // el panel, para no marcar el equivocado si la lista cambió.
  let plugs = readConnectors(station.connectors);
  if (Array.isArray(body.out)) {
    const seen = Array.isArray(body.plugs) ? body.plugs : [];
    if (plugs.length !== seen.length || plugs.some((c, i) => c.type !== seen[i])) {
      return apiError('Los conectores de esta estación cambiaron. Recarga la página e intenta de nuevo', 409);
    }
    const out = new Set(body.out.map(Number));
    if ([...out].some((i) => !Number.isInteger(i) || i < 0 || i >= plugs.length)) return apiError('Conector no válido');
    plugs = withoutFaults(plugs).map((c, i) => (out.has(i) ? { ...c, out: true } : c));
  }
  plugs = faultsForStatus(plugs, status ?? station.status);
  const outLabels = connectorLabels(plugs).filter((_, i) => plugs[i].out);

  const stmts: D1PreparedStatement[] = [];
  if (status) {
    stmts.push(
      env.DB.prepare(
        `UPDATE stations SET status = ?, status_note = ?, status_source = 'admin', connectors = ?,
           status_updated_at = datetime('now') WHERE id = ?`
      ).bind(status, note, JSON.stringify(plugs), stationId),
      eventStmt(env.DB, stationId, 'status_changed', admin, { from: station.status, to: status, note, by: 'admin', via: 'reports', ...(outLabels.length ? { out: outLabels } : {}) }),
    );
  }
  // Solo cuenta como "confirmada" si el admin comprobó que funciona: una
  // fuera de servicio no debe salir como "✓ Confirmada hoy" (dic 2026).
  const works = (status ?? station.status) === 'active';
  stmts.push(
    env.DB.prepare(
      `UPDATE stations SET open_reports = 0,${works ? " verification_status = 'verified', last_confirmed_at = datetime('now')," : ''}
         updated_at = datetime('now') WHERE id = ?`
    ).bind(stationId),
    eventStmt(env.DB, stationId, 'report_resolved', admin, { reports: open, status: status ?? station.status, note }),
  );
  await env.DB.batch(stmts);
  invalidateStationsCache();
  ctx.waitUntil(syncStationToNotion(env, stationId));
  return json({ ok: true, status: status ?? station.status, statusNote: note, connectors: plugs });
}

// ─── Historial de fallas (dic 2026) ──────────────────────────────────────────
// Todo sale de station_events (inmutable): reportes, cambios de estado,
// revisiones y seguimientos del admin. No hay tabla nueva.
interface HistoryRow {
  id: number; station_id: string; event_type: string; actor_email: string | null;
  actor_name: string | null; actor_role: string | null; payload: string; created_at: string;
}
interface HistoryItem {
  id: number;
  type: 'report' | 'status' | 'resolved' | 'followup' | 'confirmed';
  createdAt: string;
  who: string | null;
  role: string | null;
  kind?: string;
  comment?: string | null;
  hidden?: boolean;
  from?: string | null;
  to?: string;
  note?: string | null;
  connector?: string | null;
  out?: string[];
}

const HISTORY_EVENTS_SQL = `(e.event_type IN ('reported_issue', 'report_detail', 'report_visibility', 'report_resolved', 'status_changed', 'followup', 'confirmed_ok')
  OR (e.event_type IN ('updated', 'proposal_approved') AND e.payload LIKE '%"field":"status"%'))`;

// Convierte los eventos de UNA estación (del más viejo al más nuevo) en la
// línea de tiempo. El detalle y la visibilidad se unen a su reporte.
function buildHistory(rows: HistoryRow[]): HistoryItem[] {
  const items: HistoryItem[] = [];
  const reports = new Map<number, HistoryItem>();
  for (const e of rows) {
    let p: Record<string, unknown> = {};
    try { p = JSON.parse(e.payload || '{}') ?? {}; } catch { /* evento sin detalle legible */ }
    const base = { id: e.id, createdAt: e.created_at, who: e.actor_name ?? e.actor_email, role: e.actor_role };
    const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
    if (e.event_type === 'reported_issue') {
      const item: HistoryItem = { ...base, type: 'report', kind: text(p.kind) ?? 'broken', connector: text(p.connector), comment: text(p.comment), hidden: false };
      reports.set(e.id, item);
      items.push(item);
    } else if (e.event_type === 'report_detail') {
      const r = reports.get(Number(p.report_id));
      if (r) r.comment = r.comment ?? text(p.comment);
    } else if (e.event_type === 'report_visibility') {
      const r = reports.get(Number(p.report_id));
      if (r) r.hidden = p.hidden === true;
    } else if (e.event_type === 'status_changed') {
      items.push({ ...base, type: 'status', from: text(p.from), to: text(p.to) ?? '', note: text(p.note), ...(Array.isArray(p.out) ? { out: p.out.map(String) } : {}) });
    } else if (e.event_type === 'updated' || e.event_type === 'proposal_approved') {
      const d = (Array.isArray(p.changes) ? p.changes : []).find((c: { field?: string }) => c?.field === 'status') as { old?: unknown; new?: unknown } | undefined;
      if (d) items.push({ ...base, type: 'status', from: text(d.old), to: text(d.new) ?? '', note: null });
    } else if (e.event_type === 'report_resolved') {
      items.push({ ...base, type: 'resolved', to: text(p.status) ?? '', note: text(p.note) });
    } else if (e.event_type === 'followup') {
      items.push({ ...base, type: 'followup', note: text(p.note) });
    } else if (e.event_type === 'confirmed_ok') {
      items.push({ ...base, type: 'confirmed' });
    }
  }
  return items;
}

// Comentarios públicos: sin nombre ni correo de quien reportó, y tapando
// correos y teléfonos que alguien haya escrito dentro del texto.
function redactContact(text: string): string {
  return text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '•••')
    .replace(/(?:\+?502[\s-]?)?\b\d{4}[\s-]?\d{4}\b/g, '•••');
}

// Público: qué reportaron otros conductores sobre la falla actual. Solo lo
// posterior a la última vez que quedó Activa y de los últimos 90 días.
// Las residenciales no exponen nada (privacidad de la vivienda).
async function handlePublicStationReports(stationId: string, env: Env): Promise<Response> {
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const station = await getStation(env.DB, stationId);
  if (!station || station.approval_status !== 'active' || station.status === 'gone') return apiError('Estación no encontrada', 404);
  if (station.type === 'residential') return json([]);
  const { results } = await env.DB.prepare(
    `SELECT e.id, e.station_id, e.event_type, NULL AS actor_email, NULL AS actor_name, NULL AS actor_role, e.payload, e.created_at
       FROM station_events e WHERE e.station_id = ? AND ${HISTORY_EVENTS_SQL} ORDER BY e.id DESC LIMIT 500`
  ).bind(stationId).all<HistoryRow>();
  const items = buildHistory(results.reverse());
  let start = 0;
  items.forEach((i, n) => { if ((i.type === 'status' || i.type === 'resolved') && i.to === 'active') start = n + 1; });
  const minDate = Date.now() - 90 * 86_400_000;
  return json(items.slice(start)
    .filter((i) => i.type === 'report' && !i.hidden && Date.parse(i.createdAt.replace(' ', 'T') + 'Z') >= minDate)
    .reverse().slice(0, 10)
    .map((i) => ({ id: i.id, kind: i.kind, connector: i.connector, comment: i.comment ? redactContact(i.comment) : null, createdAt: i.createdAt })));
}

// Admin: estaciones en falla + todas las que alguna vez tuvieron un reporte,
// un cambio de estado o un seguimiento, cada una con su línea de tiempo.
async function handleReportsHistory(request: Request, env: Env): Promise<Response> {
  const admin = await getUserFromToken(request, env);
  if (!admin || admin.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const [{ results: sts }, { results: evs }] = await Promise.all([
    env.DB.prepare(
      `SELECT id, name, type, access, zone, address, network, status, status_note, status_updated_at, open_reports, connectors
         FROM stations WHERE approval_status = 'active'`
    ).all<{
      id: string; name: string; type: string; access: string; zone: string | null; address: string | null; network: string | null;
      status: string; status_note: string | null; status_updated_at: string | null; open_reports: number; connectors: string;
    }>(),
    env.DB.prepare(
      `SELECT e.id, e.station_id, e.event_type, e.actor_email, u.name AS actor_name, e.actor_role, e.payload, e.created_at
         FROM station_events e LEFT JOIN users u ON u.email = e.actor_email
        WHERE ${HISTORY_EVENTS_SQL} ORDER BY e.id DESC LIMIT 5000`
    ).all<HistoryRow>(),
  ]);
  const byStation = new Map<string, HistoryRow[]>();
  for (const e of evs.reverse()) {
    const list = byStation.get(e.station_id);
    if (list) list.push(e); else byStation.set(e.station_id, [e]);
  }
  const out = sts.map((s) => {
    const items = buildHistory(byStation.get(s.id) ?? []);
    // Desde cuándo falla: el último paso de Activa a otro estado.
    let faultSince: string | null = null;
    if (s.status !== 'active') {
      const start = items.filter((i) => i.type === 'status' && i.from === 'active' && i.to !== 'active').pop();
      faultSince = start?.createdAt ?? s.status_updated_at;
    }
    return {
      id: s.id, name: s.name, type: s.type, access: s.access, zone: s.zone || '', address: s.address || '', network: s.network || '',
      status: s.status, statusNote: s.status_note, faultSince, openReports: s.open_reports, connectors: readConnectors(s.connectors), items: items.reverse(),
    };
  }).filter((s) => s.status !== 'active' || s.items.some((i) => i.type !== 'confirmed'));
  const last = (s: { items: HistoryItem[] }) => s.items[0]?.id ?? 0;
  out.sort((a, b) => last(b) - last(a));
  return json(out);
}

// Admin: deja constancia de una llamada o visita, sin cambiar el estado.
async function handlePostFollowup(stationId: string, request: Request, env: Env): Promise<Response> {
  const admin = await getUserFromToken(request, env);
  if (!admin || admin.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  if (!await getStation(env.DB, stationId)) return apiError('Estación no encontrada', 404);
  const body = await request.json().catch(() => ({})) as { note?: unknown };
  const note = cleanComment(body.note);
  if (!note) return apiError('Escribe qué te dijeron');
  await eventStmt(env.DB, stationId, 'followup', admin, { note }).run();
  return json({ ok: true }, 201);
}

// Admin: oculta (o vuelve a mostrar) un reporte en la ficha pública.
async function handleReportVisibility(reportId: number, request: Request, env: Env): Promise<Response> {
  const admin = await getUserFromToken(request, env);
  if (!admin || admin.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const body = await request.json().catch(() => ({})) as { hidden?: unknown };
  if (typeof body.hidden !== 'boolean') return apiError('Falta indicar si se oculta');
  const report = await env.DB.prepare("SELECT station_id FROM station_events WHERE id = ? AND event_type = 'reported_issue'")
    .bind(reportId).first<{ station_id: string }>();
  if (!report) return apiError('Reporte no encontrado', 404);
  await eventStmt(env.DB, report.station_id, 'report_visibility', admin, { report_id: reportId, hidden: body.hidden }).run();
  return json({ ok: true });
}

// Solicitud de uso de una estación residencial (fase piloto): no toca datos
// de la estación ni expone contacto del dueño — solo notifica al admin, que
// media el primer contacto manualmente (por teléfono/Telegram).
async function handlePostStationRequest(stationId: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('Debes iniciar sesión para solicitar el uso de una estación residencial', 401);
  // Oct 2026: el dueño abre su casa, así que solo se acepta la solicitud de
  // quien ya pasó la verificación de identidad (DPI + selfie + placa).
  if (user.identityStatus !== 'verified' && user.role !== 'admin') {
    return json({ error: 'Antes de solicitar un cargador en casa necesitas verificar tu identidad.', code: 'identity_required' }, 403);
  }

  const body = await request.json() as {
    name?: string; phone?: string; vehicle?: string; preferredDate?: string; message?: string; acceptedTerms?: boolean;
  };
  const { name, phone, vehicle = '', preferredDate = '', message = '' } = body;
  if (!name || !phone) return apiError('name y phone son requeridos');
  if (body.acceptedTerms !== true) return apiError('Debes aceptar el aviso de responsabilidad para enviar la solicitud');
  if (!env.DB) return apiError('Base de datos no configurada', 503);

  const station = await getStation(env.DB, stationId);
  if (!station) return apiError('Estación no encontrada', 404);
  if (station.type !== 'residential') return apiError('Esta estación no admite solicitudes de uso');

  const id = crypto.randomUUID();
  await recordTermsAcceptance(env, user.email, 'request_use', id);
  await env.DB.prepare(
    `INSERT INTO station_requests (id, station_id, requester_name, requester_phone, vehicle, preferred_date, message, requester_email, plate)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, stationId, name, phone, vehicle, preferredDate, message, user.email, user.identityPlate ?? null).run();

  const verifiedLine = user.identityStatus === 'verified'
    ? `\nIdentidad revisada ✓ · Placa: ${formatPlate(user.identityPlate ?? '')}`
    : '\n(Solicitud de un administrador, sin verificación)';
  ctx.waitUntil(notifyAdmin(
    env,
    'Nueva solicitud de uso',
    `${station.name}\nSolicitante: ${name} (${phone})${verifiedLine}\nVehículo: ${vehicle || 'N/D'}\nFecha deseada: ${preferredDate || 'N/D'}${message ? `\nMensaje: ${message}` : ''}`,
  ));

  return json({ ok: true, id }, 201);
}

// ─── Mis estaciones (dueños) ─────────────────────────────────────────────────
// Dueño = owner_email (asignado al crear una residencial o por el admin), o
// quien registró una residencial. Quien propuso una estación pública NO es
// su dueño: no puede cambiarle el estado.
const OWNER_SQL = "(s.owner_email = ?1 OR (s.type = 'residential' AND s.submitted_by = ?1))";
// Estados de una estación (oct 2026: + partial, closed, gone). 'gone' = ya no
// existe: sale del mapa pero se conserva (solo el admin la ve y la restaura).
const STATION_STATUSES = ['active', 'partial', 'maintenance', 'closed', 'offline', 'gone'];
const PUBLIC_STATUSES = STATION_STATUSES.filter((x) => x !== 'gone');
const OWNER_STATUSES = PUBLIC_STATUSES;
const STATUS_NAME: Record<string, string> = {
  active: 'Activa', partial: 'Funciona parcialmente', maintenance: 'En mantenimiento',
  closed: 'Cerrada temporalmente', offline: 'Fuera de servicio', gone: 'Ya no existe',
};

function isOwner(station: FullStationRow, email: string): boolean {
  return station.owner_email === email || (station.type === 'residential' && station.submitted_by === email);
}

async function handleGetMyStations(request: Request, env: Env): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('No autenticado', 401);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  type Row = {
    id: string; name: string; type: string; zone: string | null; status: string; approval_status: string;
    status_note: string | null; status_updated_at: string | null; status_source: string | null; created_at: string;
    requests_30d: number; requests_total: number;
  };
  const cols = `s.id, s.name, s.type, s.zone, s.status, s.approval_status, s.status_note, s.status_updated_at,
                s.status_source, s.created_at`;
  const counts = `(SELECT COUNT(*) FROM station_requests r
                    WHERE r.station_id = s.id AND r.created_at >= datetime('now', '-30 days')) AS requests_30d,
                  (SELECT COUNT(*) FROM station_requests r WHERE r.station_id = s.id) AS requests_total`;
  const run = (select: string) => env.DB!.prepare(
    `SELECT ${select} FROM stations s WHERE ${OWNER_SQL} ORDER BY s.created_at DESC LIMIT 50`
  ).bind(user.email).all<Row>();
  let results: Row[];
  try {
    ({ results } = await run(`${cols}, ${counts}`));
  } catch {
    // Sin la tabla de solicitudes (pasó en staging) la lista igual se muestra,
    // con 0 solicitudes, en vez de esconder toda la sección.
    try {
      ({ results } = await run(`${cols}, 0 AS requests_30d, 0 AS requests_total`));
    } catch {
      return apiError('Mis estaciones no disponible todavía', 503);
    }
  }
  // Solo números: quién pidió usar el cargador lo sigue manejando el admin.
  return json(results.map((r) => ({
    id: r.id, name: r.name, type: r.type, zone: r.zone || '', status: r.status,
    approval: r.approval_status, statusNote: r.status_note || null,
    statusUpdatedAt: r.status_updated_at || r.created_at, statusByOwner: r.status_source === 'owner',
    requests30d: r.requests_30d, requestsTotal: r.requests_total,
  })));
}

// El dueño publica el estado de su cargador al instante (sin moderación, como
// las confirmaciones de conductores): un "fuera de servicio" que espera
// aprobación llegaría tarde. Queda en el historial y el admin puede corregirlo.
async function handleSetStationStatus(stationId: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('Debes iniciar sesión', 401);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const station = await getStation(env.DB, stationId);
  if (!station) return apiError('Estación no encontrada', 404);
  const isAdmin = user.role === 'admin';
  if (!isAdmin && !isOwner(station, user.email)) return apiError('Solo el dueño puede cambiar el estado', 403);
  if (station.approval_status !== 'active') return apiError('La estación todavía no está publicada', 409);

  const body = await request.json().catch(() => ({})) as { status?: unknown; note?: unknown };
  const status = typeof body.status === 'string' ? body.status : '';
  if (!(isAdmin ? STATION_STATUSES : OWNER_STATUSES).includes(status)) return apiError('Estado no válido');
  const rawNote = typeof body.note === 'string' ? body.note.trim().replace(/\s+/g, ' ') : '';
  if (rawNote.length > 140) return apiError('La nota debe tener máximo 140 caracteres');
  const note = status === 'active' ? null : (rawNote || null);
  const source = isAdmin && !isOwner(station, user.email) ? 'admin' : 'owner';

  const plugs = faultsForStatus(readConnectors(station.connectors), status);

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE stations SET status = ?, status_note = ?, status_source = ?, connectors = ?,
         status_updated_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    ).bind(status, note, source, JSON.stringify(plugs), stationId),
    eventStmt(env.DB, stationId, 'status_changed', user, { from: station.status, to: status, note, by: source }),
  ]);
  invalidateStationsCache();
  ctx.waitUntil(syncStationToNotion(env, stationId));
  if (station.status !== status && source === 'owner') {
    ctx.waitUntil(notifyAdmin(env, 'Estado actualizado por el dueño',
      `${station.name} → ${STATUS_NAME[status]}${note ? ` (${note})` : ''}`));
  }
  return json({ ok: true, status, statusNote: note });
}

// El admin asigna (o quita) el dueño de una estación: la persona debe tener
// cuenta. Desde ahí la ve en "Mis estaciones" y puede publicar su estado.
async function handleAssignOwner(stationId: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const admin = await getUserFromToken(request, env);
  if (!admin || admin.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const station = await getStation(env.DB, stationId);
  if (!station) return apiError('Estación no encontrada', 404);
  const body = await request.json().catch(() => ({})) as { email?: unknown };
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  let ownerEmail: string | null = null;
  let ownerName: string | null = null;
  if (email) {
    const owner = await getUser(email, env);
    if (!owner) return apiError('No hay ninguna cuenta con ese correo. Pídele que se registre primero.', 404);
    ownerEmail = owner.email;
    ownerName = owner.name;
  }
  if (ownerEmail === station.owner_email) return json({ ok: true, ownerEmail, ownerName });
  await env.DB.batch([
    env.DB.prepare("UPDATE stations SET owner_email = ?, updated_at = datetime('now') WHERE id = ?").bind(ownerEmail, stationId),
    eventStmt(env.DB, stationId, 'owner_assigned', admin, { from: station.owner_email, to: ownerEmail }),
  ]);
  invalidateStationsCache();
  ctx.waitUntil(syncStationToNotion(env, stationId));
  return json({ ok: true, ownerEmail, ownerName });
}

async function handleGetStationOwner(stationId: string, request: Request, env: Env): Promise<Response> {
  const admin = await getUserFromToken(request, env);
  if (!admin || admin.role !== 'admin') return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const r = await env.DB.prepare(
    `SELECT s.owner_email, u.name FROM stations s LEFT JOIN users u ON u.email = s.owner_email WHERE s.id = ?`
  ).bind(stationId).first<{ owner_email: string | null; name: string | null }>();
  if (!r) return apiError('Estación no encontrada', 404);
  return json({ ownerEmail: r.owner_email, ownerName: r.name });
}

async function handleDeleteStation(stationId: string, request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user || user.role !== 'admin') return apiError('Solo administradores pueden eliminar estaciones', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);

  const station = await getStation(env.DB, stationId);
  if (!station) return apiError('Estación no encontrada', 404);

  // Sin borrado físico: la estación queda archivada (rejected) con su historial.
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE stations SET approval_status = 'rejected', updated_at = datetime('now') WHERE id = ?"
    ).bind(stationId),
    eventStmt(env.DB, stationId, 'archived', user, { previous_status: station.approval_status }),
  ]);
  invalidateStationsCache();
  ctx.waitUntil(syncStationToNotion(env, stationId));
  return json({ ok: true });
}

// ─── Aviso de responsabilidad / términos (oct 2026) ──────────────────────────
// Cada aceptación queda en terms_acceptances con la versión vigente, como
// prueba de que la persona aceptó el aviso. Al cambiar el texto de
// public/terminos.html o del aviso en src/components/TermsNotice.tsx, subir
// esta versión (y la de TermsNotice.tsx).
const TERMS_VERSION = '2026-12-06';
type TermsContext = 'register' | 'request_use' | 'host_station' | 'identity';

async function recordTermsAcceptance(env: Env, email: string, context: TermsContext, ref: string | null): Promise<void> {
  if (!env.DB) throw new Error('Base de datos no configurada');
  await env.DB.prepare('INSERT INTO terms_acceptances (user_email, context, ref, version) VALUES (?, ?, ?, ?)')
    .bind(email, context, ref, TERMS_VERSION).run();
}

// ─── Verificación de identidad (oct 2026) ────────────────────────────────────
// Requisito para pedir un cargador en casa. El conductor sube 4 fotos:
// DPI frente, DPI reverso, selfie sosteniendo el DPI y su carro con la placa.
// - Todo va a KV bajo "private/" (isPrivateKvKey impide servirlo por
//   /api/photo); solo el admin las ve, con su sesión, por /api/identity.
// - Las 3 del DPI se guardan con expiración de 7 días en KV: se borran
//   solas aunque nadie haga nada. El admin las borra antes con "Descargar y
//   borrar" (se las lleva a su nube privada). Nunca se respaldan a R2.
// - La del carro se queda: es la que verá el dueño del cargador.
// - En D1 solo queda el registro (placa, fechas, quién revisó), nunca el
//   número de DPI ni las imágenes.
const IDV_TTL_DAYS = 7;
const IDV_KINDS = ['dpi_front', 'dpi_back', 'selfie', 'car'] as const;
type IdvKind = typeof IDV_KINDS[number];
const IDV_DPI_KINDS: IdvKind[] = ['dpi_front', 'dpi_back', 'selfie'];

function idvKey(id: string, kind: IdvKind): string {
  return kind === 'car' ? `private/idcar/${id}` : `private/idv/${id}/${kind}`;
}

// Placa guatemalteca: tipo (P, M, C, A, O, CD…) + 3 números + 3 letras. Se
// acepta con o sin guion/espacios; se guarda sin ellos. Margen amplio a
// propósito (placas extranjeras o antiguas): el admin la compara con la foto.
function normalizePlate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const p = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z0-9]{5,10}$/.test(p) ? p : null;
}

function formatPlate(p: string): string {
  const m = p.match(/^([A-Z]{1,3})(\d{3}[A-Z]{3})$/);
  return m ? `${m[1]}-${m[2]}` : p;
}

// El navegador convierte todo a JPEG antes de subir (src/utils/identityApi.ts);
// aquí solo se acepta JPEG real y de tamaño razonable.
function decodeIdvJpeg(b64: unknown): Uint8Array | null {
  if (typeof b64 !== 'string' || !b64) return null;
  let bytes: Uint8Array;
  try { bytes = base64ToUint8Array(b64); } catch { return null; }
  if (bytes.length < 2_000 || bytes.length > 3_000_000) return null;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
  return bytes;
}

interface IdentityRow {
  id: string;
  user_email: string;
  plate: string;
  status: string;
  files_status: string;
  expires_at: string;
  warned_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  files_deleted_at: string | null;
  files_deleted_by: string | null;
  created_at: string;
}

// Marca como vencidas las verificaciones cuyas fotos del DPI ya pasaron los
// 7 días (KV ya las borró sola; aquí se borran de nuevo por si acaso y se
// actualiza el registro). Si nadie la revisó a tiempo, el usuario vuelve a
// "sin verificar" y debe enviarla otra vez. Devuelve las vencidas.
async function sweepExpiredIdentity(env: Env): Promise<IdentityRow[]> {
  if (!env.DB) return [];
  const { results } = await env.DB.prepare(
    "SELECT * FROM identity_submissions WHERE files_status = 'stored' AND expires_at <= datetime('now')"
  ).all<IdentityRow>();
  for (const r of results) {
    if (env.PHOTOS) await Promise.all(IDV_DPI_KINDS.map(k => env.PHOTOS!.delete(idvKey(r.id, k)).catch(() => undefined)));
    const stmts = [
      env.DB.prepare(
        `UPDATE identity_submissions SET files_status = 'expired', files_deleted_at = datetime('now'),
           status = CASE WHEN status = 'pending' THEN 'expired' ELSE status END
         WHERE id = ?`
      ).bind(r.id),
    ];
    if (r.status === 'pending') {
      stmts.push(env.DB.prepare(
        "UPDATE users SET identity_status = 'none', identity_note = ? WHERE email = ? AND identity_status = 'pending'"
      ).bind('Tu verificación venció antes de ser revisada. Envíala de nuevo, por favor.', r.user_email));
    }
    await env.DB.batch(stmts);
  }
  return results;
}

// Cron nocturno (solo producción): avisa al admin por Telegram de las
// verificaciones cuyas fotos vencen en las próximas 24 h sin haberse
// descargado, y de las que ya vencieron.
async function runIdentityMaintenance(env: Env): Promise<void> {
  if (!env.DB) return;
  try {
    const expired = await sweepExpiredIdentity(env);
    if (expired.length) {
      await notifyAdmin(env, 'Fotos de verificación borradas',
        `${expired.length} verificación(es) llegaron a los ${IDV_TTL_DAYS} días y sus fotos del DPI se borraron de la app.`
        + (expired.some(r => r.status === 'pending') ? ' Algunas no se revisaron a tiempo: esos usuarios deberán enviarlas de nuevo.' : ''));
    }
    const { results: soon } = await env.DB.prepare(
      `SELECT s.id, u.name FROM identity_submissions s LEFT JOIN users u ON u.email = s.user_email
       WHERE s.files_status = 'stored' AND s.warned_at IS NULL AND s.expires_at <= datetime('now', '+1 day')`
    ).all<{ id: string; name: string | null }>();
    if (soon.length) {
      await notifyAdmin(env, 'Fotos de verificación vencen mañana',
        `Descarga y guarda en tu nube las fotos de: ${soon.map(r => r.name ?? 'usuario').join(', ')}. Mañana la app las borra sola.`);
      await env.DB.batch(soon.map(r =>
        env.DB!.prepare("UPDATE identity_submissions SET warned_at = datetime('now') WHERE id = ?").bind(r.id)));
    }
    await logOp(env.DB, 'identity_maintenance', true, { expired: expired.length, warned: soon.length });
  } catch (e) {
    await logOp(env.DB, 'identity_maintenance', false, { error: String(e) });
  }
}

// GET /api/identity/me — estado de la verificación propia.
async function handleGetMyIdentity(request: Request, env: Env): Promise<Response> {
  if (env.DB) await sweepExpiredIdentity(env).catch(() => undefined);
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('No autenticado', 401);
  let pendingSince: string | null = null;
  if (env.DB) {
    const row = await env.DB.prepare(
      "SELECT created_at FROM identity_submissions WHERE user_email = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1"
    ).bind(user.email).first<{ created_at: string }>().catch(() => null);
    pendingSince = row?.created_at ?? null;
  }
  return json({
    status: user.identityStatus,
    plate: user.identityPlate ? formatPlate(user.identityPlate) : null,
    note: user.identityNote ?? null,
    pendingSince,
  });
}

// POST /api/identity — el usuario envía sus 4 fotos y la placa.
async function handlePostIdentity(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const user = await getUserFromToken(request, env);
  if (!user) return apiError('Debes iniciar sesión para verificar tu identidad', 401);
  if (!env.DB || !env.PHOTOS) return apiError('Almacenamiento no configurado', 503);

  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  if (body.acceptedTerms !== true) return apiError('Debes aceptar el aviso y la Política de privacidad');
  const plate = normalizePlate(body.plate);
  if (!plate) return apiError('Escribe la placa de tu carro (ej. P-123ABC)');

  const labels: Record<IdvKind, string> = {
    dpi_front: 'del frente del DPI', dpi_back: 'del reverso del DPI', selfie: 'de la selfie con tu DPI', car: 'de tu carro con la placa',
  };
  const files = {} as Record<IdvKind, Uint8Array>;
  for (const kind of IDV_KINDS) {
    const bytes = decodeIdvJpeg(body[kind]);
    if (!bytes) return apiError(`Falta la foto ${labels[kind]} o no se pudo leer. Toma otra e inténtalo de nuevo.`);
    files[kind] = bytes;
  }

  const pending = await env.DB.prepare(
    "SELECT id FROM identity_submissions WHERE user_email = ? AND status = 'pending' LIMIT 1"
  ).bind(user.email).first();
  if (pending) return apiError('Ya tienes una verificación en revisión. Te avisaremos cuando esté lista.', 409);

  const id = crypto.randomUUID();
  // Primero las fotos (si algo falla aquí no queda registro a medias; las
  // del DPI que alcanzaran a subirse vencen solas en 7 días).
  for (const kind of IDV_KINDS) {
    await env.PHOTOS.put(idvKey(id, kind), files[kind], {
      metadata: { contentType: 'image/jpeg' },
      ...(kind === 'car' ? {} : { expirationTtl: IDV_TTL_DAYS * 86400 }),
    });
  }
  await recordTermsAcceptance(env, user.email, 'identity', id);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO identity_submissions (id, user_email, plate, expires_at)
       VALUES (?, ?, ?, datetime('now', '+${IDV_TTL_DAYS} days'))`
    ).bind(id, user.email, plate),
    // Quien ya estaba verificado (p. ej. cambió de carro) sigue verificado
    // mientras se revisa la nueva.
    env.DB.prepare(
      "UPDATE users SET identity_status = CASE WHEN identity_status = 'verified' THEN 'verified' ELSE 'pending' END, identity_note = NULL WHERE email = ?"
    ).bind(user.email),
  ]);

  ctx.waitUntil(notifyAdmin(env, 'Nueva verificación de identidad',
    `${user.name} (${user.email})\nPlaca: ${formatPlate(plate)}\nRevísala en el panel → Identidad. Las fotos del DPI se borran solas en ${IDV_TTL_DAYS} días.`));

  return json({ ok: true, status: user.identityStatus === 'verified' ? 'verified' : 'pending' }, 201);
}

async function requireAdmin(request: Request, env: Env): Promise<UserRecord | null> {
  const user = await getUserFromToken(request, env);
  return user && user.role === 'admin' ? user : null;
}

// GET /api/identity — lista para el panel de admin.
async function handleListIdentity(request: Request, env: Env): Promise<Response> {
  if (!await requireAdmin(request, env)) return apiError('Solo administradores', 403);
  if (!env.DB) return json([]);
  await sweepExpiredIdentity(env);
  const { results } = await env.DB.prepare(
    `SELECT s.*, u.name AS user_name, u.phone AS user_phone
     FROM identity_submissions s LEFT JOIN users u ON u.email = s.user_email
     ORDER BY CASE WHEN s.status = 'pending' THEN 0 WHEN s.files_status = 'stored' THEN 1 ELSE 2 END, s.created_at DESC
     LIMIT 100`
  ).all<IdentityRow & { user_name: string | null; user_phone: string | null }>();
  return json(results.map(r => ({
    id: r.id,
    email: r.user_email,
    name: r.user_name,
    phone: r.user_phone,
    plate: formatPlate(r.plate),
    status: r.status,
    filesStatus: r.files_status,
    expiresAt: r.expires_at,
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at,
    reviewNote: r.review_note,
    filesDeletedAt: r.files_deleted_at,
    createdAt: r.created_at,
  })));
}

// GET /api/identity/:id/file/:kind — una foto, solo admin, sin caché.
async function handleGetIdentityFile(id: string, kind: string, request: Request, env: Env): Promise<Response> {
  if (!await requireAdmin(request, env)) return apiError('Solo administradores', 403);
  if (!env.DB || !env.PHOTOS) return apiError('Almacenamiento no configurado', 503);
  if (!(IDV_KINDS as readonly string[]).includes(kind)) return apiError('Tipo de foto inválido');
  const row = await env.DB.prepare('SELECT files_status FROM identity_submissions WHERE id = ?').bind(id).first<{ files_status: string }>();
  if (!row) return apiError('Verificación no encontrada', 404);
  if (kind !== 'car' && row.files_status !== 'stored') return apiError('Estas fotos ya se borraron de la app', 410);
  const obj = await env.PHOTOS.get(idvKey(id, kind as IdvKind), { type: 'arrayBuffer' });
  if (!obj) return apiError('Foto no encontrada', 404);
  return new Response(obj, {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'Access-Control-Allow-Origin': '*' },
  });
}

// POST /api/identity/:id/approve | reject | purge — acciones del admin.
async function handleIdentityAction(id: string, action: string, request: Request, env: Env): Promise<Response> {
  const admin = await requireAdmin(request, env);
  if (!admin) return apiError('Solo administradores', 403);
  if (!env.DB) return apiError('Base de datos no configurada', 503);
  const row = await env.DB.prepare('SELECT * FROM identity_submissions WHERE id = ?').bind(id).first<IdentityRow>();
  if (!row) return apiError('Verificación no encontrada', 404);
  const body = await request.json().catch(() => ({})) as { note?: string; plate?: string };

  if (action === 'purge') {
    // "Descargar y borrar": el admin ya bajó las fotos a su nube; aquí se
    // borran las del DPI de la app. La del carro se queda.
    if (row.files_status === 'stored' && env.PHOTOS) {
      await Promise.all(IDV_DPI_KINDS.map(k => env.PHOTOS!.delete(idvKey(id, k))));
    }
    await env.DB.prepare(
      "UPDATE identity_submissions SET files_status = 'deleted', files_deleted_at = datetime('now'), files_deleted_by = ? WHERE id = ? AND files_status = 'stored'"
    ).bind(admin.email, id).run();
    await logOp(env.DB, 'identity_purge', true, { id, by: admin.email });
    return json({ ok: true });
  }

  if (row.status !== 'pending') return apiError('Esta verificación ya fue resuelta o venció');

  if (action === 'approve') {
    const plate = body.plate !== undefined ? normalizePlate(body.plate) : row.plate;
    if (!plate) return apiError('Placa inválida');
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE identity_submissions SET status = 'verified', plate = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?"
      ).bind(plate, admin.email, id),
      env.DB.prepare(
        "UPDATE users SET identity_status = 'verified', identity_plate = ?, identity_verified_at = datetime('now'), identity_note = NULL WHERE email = ?"
      ).bind(plate, row.user_email),
    ]);
    return json({ ok: true });
  }

  if (action === 'reject') {
    const note = (body.note ?? '').trim().slice(0, 300) || 'No pudimos confirmar tu identidad con las fotos enviadas.';
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE identity_submissions SET status = 'rejected', review_note = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?"
      ).bind(note, admin.email, id),
      // Si ya estaba verificado (renovación rechazada), conserva lo anterior.
      env.DB.prepare(
        "UPDATE users SET identity_status = CASE WHEN identity_status = 'verified' THEN 'verified' ELSE 'rejected' END, identity_note = ? WHERE email = ?"
      ).bind(note, row.user_email),
    ]);
    return json({ ok: true });
  }

  return apiError('Acción inválida');
}

// ─── Main fetch handler ───────────────────────────────────────────────────────

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        },
      });
    }

    if (url.pathname.startsWith('/api/')) {
      let path = url.pathname.slice(5); // strip '/api/'
      // El navegador codifica las letras especiales de la dirección ("ñ" →
      // "%C3%B1"). Sin convertirlas de vuelta, una estación con ñ en su id
      // (esc-autodromo-cofiño) daba "Estación no encontrada" (27 dic 2026).
      if (path.startsWith('stations/')) {
        try { path = decodeURIComponent(path); } catch { /* dirección mal formada: tal cual */ }
      }

      // Salud real (para monitoreo externo): confirma que D1 responde, no
      // solo que el Worker está vivo — un check contra "/" pasaría aunque
      // la base de datos esté caída.
      if (path === 'health' && request.method === 'GET') {
        if (!env.DB) return json({ ok: false, error: 'DB no configurada' }, 503);
        try {
          await env.DB.prepare('SELECT 1').first();
          return json({ ok: true });
        } catch (e) {
          return json({ ok: false, error: String(e) }, 503);
        }
      }

      // Admin login (legacy): POST /api/admin/login
      if (path === 'admin/login' && request.method === 'POST') {
        const { password } = await request.json() as { password?: string };
        if (!env.ADMIN_PASSWORD) return apiError('Administración no configurada en el servidor', 503);
        if (!password || password !== env.ADMIN_PASSWORD) return apiError('Contraseña incorrecta', 401);
        return json({ ok: true });
      }

      // Auth endpoints
      if (path === 'auth/register' && request.method === 'POST') return handleRegister(request, env, ctx);
      if (path === 'auth/login' && request.method === 'POST') return handleLogin(request, env);
      if (path === 'auth/me' && request.method === 'GET') return handleGetMe(request, env);
      if (path === 'auth/me' && request.method === 'PATCH') return handleUpdateProfile(request, env);
      if (path === 'auth/change-password' && request.method === 'POST') return handleChangePassword(request, env);
      if (path === 'auth/set-subscription' && request.method === 'POST') return handleSetSubscription(request, env);
      if (path === 'auth/set-role' && request.method === 'POST') return handleSetRole(request, env);
      if (path === 'auth/users' && request.method === 'GET') return handleListUsers(request, env);
      if (path === 'auth/terms-acceptances' && request.method === 'GET') return handleListTermsAcceptances(request, env, url);
      if (path === 'auth/delete-user' && request.method === 'POST') return handleDeleteUser(request, env);
      if (path === 'auth/admin-reset-password' && request.method === 'POST') return handleAdminResetPassword(request, env);
      if (path === 'auth/request-password-reset' && request.method === 'POST') return handleRequestPasswordReset(request, env, ctx);
      if (path === 'contact-admin' && request.method === 'POST') return handleContactAdmin(request, env, ctx);

      // Planificador de viaje (dic 2026)
      if (path === 'trip/route' && request.method === 'POST') return handleTripRoute(request, env, ctx);
      if (path === 'trip/places' && request.method === 'GET') return handleTripPlaces(request, env, url);
      if (path === 'trip/feedback' && request.method === 'POST') return handleTripFeedback(request, env, ctx);

      // Scan: GET /api/scan
      if (path === 'scan' && request.method === 'GET') return handleGetScan(env);

      // Resolve Google Maps URL → coordinates: GET /api/resolve-location?url=...
      // &debug=1 adds a `trace` of every hop (status, host reached, body size) to
      // the JSON response, success or failure — for diagnosing why a specific real
      // link fails without needing to reproduce it from a dev machine.
      if (path === 'resolve-location' && request.method === 'GET') {
        const mapsUrl = url.searchParams.get('url');
        if (!mapsUrl) return apiError('url requerido');
        const debug = url.searchParams.get('debug') === '1';
        const trace: Record<string, unknown>[] = [];

        // Helper: extract Guatemala-bounded coords from a URL string
        function extractCoordsFromUrl(u: string): { lat: number; lng: number } | null {
          const pin = u.match(/!3d(-?\d+\.?\d+)!4d(-?\d+\.?\d+)/);
          if (pin) return { lat: parseFloat(pin[1]), lng: parseFloat(pin[2]) };
          const at = u.match(/@(-?\d+\.?\d+),(-?\d+\.?\d+)[,z/]/);
          if (at) return { lat: parseFloat(at[1]), lng: parseFloat(at[2]) };
          const search = u.match(/\/search\/(-?\d+\.?\d+),\+?(-?\d+\.?\d+)/);
          if (search) return { lat: parseFloat(search[1]), lng: parseFloat(search[2]) };
          const q = u.match(/[?&]q=(-?\d+\.?\d+),(-?\d+\.?\d+)/);
          if (q) return { lat: parseFloat(q[1]), lng: parseFloat(q[2]) };
          return null;
        }

        // Helper: extract Guatemala-bounded coords from HTML body
        function extractCoordsFromBody(body: string): { lat: number; lng: number } | null {
          // !3d / !4d encoded coords
          const pin = body.match(/!3d(-?\d+\.?\d+)!4d(-?\d+\.?\d+)/);
          if (pin) return { lat: parseFloat(pin[1]), lng: parseFloat(pin[2]) };

          // @lat,lng,Xz pattern
          const at = body.match(/@(-?\d+\.?\d+),(-?\d+\.?\d+),[\d.]+z/);
          if (at) return { lat: parseFloat(at[1]), lng: parseFloat(at[2]) };

          // canonical URL
          const canon = body.match(/rel=["']canonical["'][^>]+href=["'][^"']*\/@(-?\d+\.?\d+),(-?\d+\.?\d+)/);
          if (canon) return { lat: parseFloat(canon[1]), lng: parseFloat(canon[2]) };

          // coords inside any google maps href/url/location in JS
          const jsUrl = body.match(/["'](https?:\/\/(?:www\.)?(?:maps\.app\.goo\.gl|google\.com\/maps|maps\.google\.com)[^"']{10,})["']/g);
          if (jsUrl) {
            for (const raw of jsUrl) {
              const u = raw.replace(/^["']|["']$/g, '');
              const c = extractCoordsFromUrl(u);
              if (c) return c;
            }
          }

          // "ll=lat,lng" or "center=lat,lng"
          const ll = body.match(/(?:ll|center)=(-?\d{1,2}\.\d{4,}),(-?\d{2,3}\.\d{4,})/);
          if (ll) return { lat: parseFloat(ll[1]), lng: parseFloat(ll[2]) };

          // Bare coordinate pair in Guatemala bounding box
          const bare = body.match(/\b(1[3-7]\.\d{5,})\b[^\d-]{1,10}\b(-9[0-3]\.\d{5,})\b/);
          if (bare) return { lat: parseFloat(bare[1]), lng: parseFloat(bare[2]) };

          return null;
        }

        // Google muestra una interstitial de "consentimiento" (consent.google.com) a
        // requests que no traen la cookie CONSENT — muy común desde IPs de datacenter
        // (como las de Cloudflare Workers), aunque el usuario esté en Guatemala. Sin
        // esta cookie, el fetch nunca llega a la URL real con las coordenadas.
        const consentCookie = 'CONSENT=YES+cb.20240101-17-p0.en+FX+435';
        const mobileUA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4.1 Mobile/15E148 Safari/604.1';
        const desktopUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

        // If a hop lands on Google's consent interstitial, the real destination is
        // already in its `continue` query param (URL-encoded) — no extra fetch needed.
        function extractContinueUrl(u: string): string | null {
          try {
            const parsed = new URL(u);
            if (!parsed.hostname.includes('consent.google.com')) return null;
            return parsed.searchParams.get('continue');
          } catch {
            return null;
          }
        }

        // Try every extraction strategy against one (url, body) pair, including
        // unwrapping a consent-page redirect if present.
        function extractCoords(finalUrl: string, body: string): { lat: number; lng: number } | null {
          const fromUrl = extractCoordsFromUrl(finalUrl);
          if (fromUrl) return fromUrl;
          const fromBody = extractCoordsFromBody(body);
          if (fromBody) return fromBody;
          const continueUrl = extractContinueUrl(finalUrl);
          if (continueUrl) {
            const fromContinue = extractCoordsFromUrl(continueUrl);
            if (fromContinue) return fromContinue;
          }
          return null;
        }

        async function fetchAttempt(target: string, ua: string, timeoutMs: number, step: string) {
          const res = await fetch(target, {
            redirect: 'follow',
            headers: {
              'User-Agent': ua,
              'Accept': 'text/html,application/xhtml+xml,*/*;q=0.9',
              'Accept-Language': 'es-GT,es;q=0.9,en-US;q=0.8',
              'Cookie': consentCookie,
            },
            signal: AbortSignal.timeout(timeoutMs),
          });
          const body = await res.text();
          if (debug) {
            let finalHost = '';
            try { finalHost = new URL(res.url).hostname; } catch { /* ignore */ }
            trace.push({ step, requestedUrl: target, status: res.status, finalHost, finalUrl: res.url, bodyLength: body.length, bodySnippet: body.slice(0, 400) });
          }
          return { finalUrl: res.url, body, status: res.status };
        }

        function respond(data: { lat: number; lng: number } | null, errorMsg?: string) {
          if (data) return json(debug ? { ...data, trace } : data);
          return json(debug ? { error: errorMsg, trace } : { error: errorMsg }, 400);
        }

        try {
          // — First attempt: follow HTTP redirects with mobile UA —
          const { finalUrl, body } = await fetchAttempt(mapsUrl, mobileUA, 10000, 'initial');
          const found = extractCoords(finalUrl, body);
          if (found) return respond(found);

          // — Second attempt: follow JS redirect via meta refresh, window.location,
          //   or an unresolved consent-page continue param —
          const metaRefresh = body.match(/content=["']0;\s*url=([^"']+)["']/i);
          const windowLoc = body.match(/(?:window\.location(?:\.replace)?|location\.href)\s*[=(]\s*["']([^"']+maps[^"']+)["']/i);
          const continueUrl = extractContinueUrl(finalUrl);
          const fallbackUrl = metaRefresh?.[1] || windowLoc?.[1] || continueUrl;

          if (fallbackUrl) {
            const attempt2 = await fetchAttempt(fallbackUrl, desktopUA, 8000, 'js-redirect-or-consent-continue');
            const found2 = extractCoords(attempt2.finalUrl, attempt2.body);
            if (found2) return respond(found2);
          }

          // — Third attempt: retry with desktop UA (some short links expand differently) —
          if (mapsUrl.includes('goo.gl') || mapsUrl.includes('maps.app')) {
            const attempt3 = await fetchAttempt(mapsUrl, desktopUA, 8000, 'desktop-ua-retry');
            const found3 = extractCoords(attempt3.finalUrl, attempt3.body);
            if (found3) return respond(found3);
          }

          return respond(null, 'No se pudieron extraer coordenadas. Intenta abrir el link en el navegador, presionar "Compartir" → "Copiar enlace" y pegar ese link aquí, o usa "Elegir en el mapa".');
        } catch (e) {
          return respond(null, 'Error resolviendo URL: ' + String(e));
        }
      }

      // Geocode a free-text address (Guatemala only) → approximate coordinates, to
      // pre-center the "Elegir en el mapa" picker before the user fine-tunes the pin.
      // Proxied server-side because Nominatim's usage policy requires an identifying
      // User-Agent, which browsers won't let client-side fetch() set.
      if (path === 'geocode' && request.method === 'GET') {
        const q = url.searchParams.get('q');
        if (!q || !q.trim()) return apiError('q requerido');
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=gt&q=${encodeURIComponent(q.trim())}`,
            { headers: { 'User-Agent': 'EVGuatemalaMap/1.0 (https://www.movilidadelectricagt.com)' }, signal: AbortSignal.timeout(8000) }
          );
          if (!res.ok) return apiError('Error del servicio de geocodificación');
          const results = await res.json() as { lat: string; lon: string }[];
          if (!results.length) return apiError('No se encontró esa dirección. Ajusta el pin manualmente.');
          return json({ lat: parseFloat(results[0].lat), lng: parseFloat(results[0].lon) });
        } catch (e) {
          return apiError('Error geocodificando: ' + String(e));
        }
      }

      // Dynamic stations: GET /api/stations/dynamic, POST /api/stations
      // Fase 2 (lectura en sombra): /api/stations lee D1; /api/stations/dynamic
      // sigue leyendo Notion hasta completar el corte de lecturas (Fase 3).
      if (path === 'stations' && request.method === 'GET') return handleGetStationsFromD1(request, env);
      if (path === 'stations/dynamic' && request.method === 'GET') return handleGetDynamicStations(env);
      if (path === 'stations/pending' && request.method === 'GET') return handleGetPendingStations(request, env);
      if (path === 'stations' && request.method === 'POST') return handlePostStation(request, env, ctx);

      // Station approve/reject: POST /api/stations/:id/approve|reject
      const stationActionMatch = path.match(/^stations\/([^/]+)\/(approve|reject)$/);
      if (stationActionMatch && request.method === 'POST') {
        const [, sid, action] = stationActionMatch;
        if (action === 'approve') return handleStationApprove(sid, request, env, ctx);
        if (action === 'reject') return handleStationReject(sid, request, env, ctx);
      }

      // Field verification: POST /api/stations/:id/verify (any logged-in user)
      const stationVerifyMatch = path.match(/^stations\/([^/]+)\/verify$/);
      if (stationVerifyMatch && request.method === 'POST') {
        return handleVerifyStation(stationVerifyMatch[1], request, env, ctx);
      }

      // Solicitud de uso de estación residencial: POST /api/stations/:id/request-use
      if (path === 'my-stations' && request.method === 'GET') {
        return handleGetMyStations(request, env);
      }
      const stationStatusMatch = path.match(/^stations\/([^/]+)\/status$/);
      if (stationStatusMatch && request.method === 'POST') {
        return handleSetStationStatus(stationStatusMatch[1], request, env, ctx);
      }
      // Reportes de un toque (con o sin cuenta) y cola del admin
      const stationReportMatch = path.match(/^stations\/([^/]+)\/report$/);
      if (stationReportMatch && request.method === 'POST') {
        return handlePostStationReport(stationReportMatch[1], request, env, ctx);
      }
      if (path === 'reports' && request.method === 'GET') return handleListReports(request, env);
      if (path === 'reports/history' && request.method === 'GET') return handleReportsHistory(request, env);
      const visibilityMatch = path.match(/^reports\/(\d+)\/visibility$/);
      if (visibilityMatch && request.method === 'POST') return handleReportVisibility(Number(visibilityMatch[1]), request, env);
      const publicReportsMatch = path.match(/^stations\/([^/]+)\/reports$/);
      if (publicReportsMatch && request.method === 'GET') return handlePublicStationReports(publicReportsMatch[1], env);
      const followupMatch = path.match(/^stations\/([^/]+)\/followup$/);
      if (followupMatch && request.method === 'POST') return handlePostFollowup(followupMatch[1], request, env);
      const resolveMatch = path.match(/^stations\/([^/]+)\/reports\/resolve$/);
      if (resolveMatch && request.method === 'POST') {
        return handleResolveReports(resolveMatch[1], request, env, ctx);
      }
      const stationOwnerMatch = path.match(/^stations\/([^/]+)\/owner$/);
      if (stationOwnerMatch && request.method === 'GET') {
        return handleGetStationOwner(stationOwnerMatch[1], request, env);
      }
      if (stationOwnerMatch && request.method === 'POST') {
        return handleAssignOwner(stationOwnerMatch[1], request, env, ctx);
      }

      const stationRequestMatch = path.match(/^stations\/([^/]+)\/request-use$/);
      if (stationRequestMatch && request.method === 'POST') {
        return handlePostStationRequest(stationRequestMatch[1], request, env, ctx);
      }

      // Verificación de identidad (usuario: me / enviar; admin: lista, fotos, acciones)
      if (path === 'identity/me' && request.method === 'GET') return handleGetMyIdentity(request, env);
      if (path === 'identity' && request.method === 'POST') return handlePostIdentity(request, env, ctx);
      if (path === 'identity' && request.method === 'GET') return handleListIdentity(request, env);
      const idvFileMatch = path.match(/^identity\/([0-9a-f-]{36})\/file\/([a-z_]+)$/);
      if (idvFileMatch && request.method === 'GET') return handleGetIdentityFile(idvFileMatch[1], idvFileMatch[2], request, env);
      const idvActionMatch = path.match(/^identity\/([0-9a-f-]{36})\/(approve|reject|purge)$/);
      if (idvActionMatch && request.method === 'POST') return handleIdentityAction(idvActionMatch[1], idvActionMatch[2], request, env);

      // Station edit / delete: PATCH|DELETE /api/stations/:id
      const stationMatch = path.match(/^stations\/([^/]+)$/);
      if (stationMatch) {
        const sid = stationMatch[1];
        if (request.method === 'PATCH') return handlePatchStation(sid, request, env, ctx);
        if (request.method === 'DELETE') return handleDeleteStation(sid, request, env, ctx);
      }

      // Reviews CRUD
      if (path === 'reviews') {
        if (request.method === 'GET') {
          const sid = url.searchParams.get('stationId');
          return sid ? handleGetReviews(sid, env) : apiError('stationId requerido');
        }
        if (request.method === 'POST') return handlePostReview(request, env, ctx);
      }

      // Individual review edit/delete: /api/reviews/:id
      const reviewMatch = path.match(/^reviews\/([a-zA-Z0-9-]+)$/);
      if (reviewMatch) {
        const id = reviewMatch[1];
        if (request.method === 'PATCH') return handleUpdateReview(id, request, env);
        if (request.method === 'DELETE') return handleDeleteReview(id, env);
      }

      if (path === 'ratings' && request.method === 'GET') return handleGetRatings(env);

      // Photos list + upload
      if (path === 'photos') {
        if (request.method === 'GET') {
          const sid = url.searchParams.get('stationId');
          return sid ? handleGetPhotos(sid, env) : apiError('stationId requerido');
        }
        if (request.method === 'POST') return handlePostPhoto(request, env, ctx);
        if (request.method === 'DELETE') return handleDeletePhoto(url, env);
      }

      // Serve individual photo binary: /api/photo/:id
      const photoMatch = path.match(/^photo\/(.+)$/);
      if (photoMatch) {
        if (request.method === 'GET') return handleGetPhoto(photoMatch[1], env);
      }

      // Contador de visitas: POST público (lo llama el frontend al cargar);
      // GET solo admin (estadísticas para el panel).
      if (path === 'visits' && request.method === 'POST') {
        // El cuerpo se lee AQUÍ, antes de contestar — Cloudflare corta el
        // flujo de la petición apenas se envía la respuesta, así que leerlo
        // más tarde (dentro de ctx.waitUntil) nunca funciona. Ver nota en
        // handleTrackVisit.
        const rawBody = await request.text().catch(() => '');
        // Las vistas previas automáticas de Cloudflare por rama/commit
        // (<rama>-ev-guatemala-map.<subdominio>.workers.dev) usan la base REAL;
        // las visitas desde ahí son pruebas y no deben contarse.
        if (/^[^.]+-ev-guatemala-map\./.test(url.hostname)) return json({ ok: true });
        ctx.waitUntil(handleTrackVisit(request, env, rawBody));
        return json({ ok: true });
      }
      if (path === 'visits' && request.method === 'GET') return handleGetVisitStats(request, env);
      if (path === 'community-clicks' && request.method === 'GET') return handleGetCommunityStats(request, env);

      // Vehículos: catálogo (público) y propuestas (usuarios) / moderación (admin)
      if (path === 'vehicles' && request.method === 'GET') return handleGetVehicles(env);
      const vehicleMatch = path.match(/^vehicles\/([a-z0-9-]+)$/);
      if (vehicleMatch && request.method === 'PUT') return handlePutVehicle(vehicleMatch[1], request, env);
      if (path === 'vehicle-proposals') {
        if (request.method === 'GET') return handleGetVehicleProposals(request, env, url);
        if (request.method === 'POST') return handlePostVehicleProposal(request, env, ctx);
      }
      const vpMatch = path.match(/^vehicle-proposals\/(\d+)\/(approve|reject)$/);
      if (vpMatch && request.method === 'POST') return handleResolveVehicleProposal(Number(vpMatch[1]), vpMatch[2] as 'approve' | 'reject', request, env);

      return apiError('Ruta no encontrada', 404);
    }

    if (url.pathname === '/comunidad' || url.pathname.startsWith('/comunidad/')) {
      return handleCommunityRedirect(url, env, ctx);
    }

    return env.ASSETS.fetch(request);
  },

  // Cron diario (wrangler.toml [triggers]): respaldo a R2 + frescura.
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runNightlyMaintenance(env));
  },
};
