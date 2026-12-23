import { useEffect, useState } from 'react';
import { useStore } from '../../store/useStore';
import type { ChargerStatus, Connector } from '../../types';
import { ADMIN_STATUS_OPTIONS } from '../../utils/stationStatus';
import ConnectorFaults from './ConnectorFaults';
import { useConnectorStatus } from './useConnectorStatus';
import { connectorLabels } from '../mobile/shared';
import { KIND_LABEL, fmt, sqlDate } from './reportFormat';

// "En falla" e "Historial" de la pestaña Reportes (dic 2026, a pedido de
// Rafa): qué estaciones no están activas, qué reportaron los usuarios, qué
// dijeron en cada llamada y cada cambio de estado. Todo viene de
// station_events, así que nada se pierde al marcar un reporte como revisado.

interface Item {
  id: number;
  type: 'report' | 'status' | 'resolved' | 'followup' | 'confirmed';
  createdAt: string;
  who: string | null;
  role: string | null;
  kind?: string;
  connector?: string | null;
  out?: string[];
  comment?: string | null;
  hidden?: boolean;
  from?: string | null;
  to?: string;
  note?: string | null;
}
interface StationHistory {
  id: string;
  name: string;
  type: string;
  zone: string;
  address: string;
  network: string;
  status: ChargerStatus;
  statusNote: string | null;
  faultSince: string | null;
  openReports: number;
  connectors: Connector[];
  items: Item[];
}

const PREVIEW = 4;

function statusLabel(s: string | null | undefined): string {
  return ADMIN_STATUS_OPTIONS.find((o) => o.value === s)?.label.replace(' (quitar del mapa)', '') ?? (s || 'Sin estado');
}
function daysDown(since: string): string {
  const d = Math.floor((Date.now() - sqlDate(since).getTime()) / 86_400_000);
  return d <= 0 ? 'desde hoy' : d === 1 ? 'hace 1 día' : `hace ${d} días`;
}
// Búsqueda sin distinguir tildes ni mayúsculas
function plain(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export default function FaultHistory({ onlyFaults }: { onlyFaults: boolean }) {
  const { authToken, loadDynamicStations } = useStore();
  const [rows, setRows] = useState<StationHistory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  async function call(path: string, body?: unknown): Promise<unknown> {
    const res = await fetch(path, {
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    });
    const data = await res.json().catch(() => ({})) as { error?: string };
    if (!res.ok) throw new Error(data.error ?? `Error ${res.status}`);
    return data;
  }

  useEffect(() => {
    let alive = true;
    fetch('/api/reports/history', { headers: { Authorization: `Bearer ${authToken}` } })
      .then(async (r) => {
        const d = await r.json().catch(() => ({})) as StationHistory[] | { error?: string };
        if (!r.ok || !Array.isArray(d)) throw new Error((d as { error?: string }).error ?? `Error ${r.status}`);
        if (alive) setRows(d);
      })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : 'No se pudo cargar'); });
    return () => { alive = false; };
  }, [authToken]);

  async function save(path: string, body: unknown, refreshMap = false) {
    await call(path, body);
    if (refreshMap) void loadDynamicStations();
    setRows(await call('/api/reports/history') as StationHistory[]);
  }

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!rows) return <p className="text-sm text-gray-400">Cargando historial…</p>;

  const q = plain(query.trim());
  const shown = rows.filter((s) => (!onlyFaults || (s.status !== 'active' && s.status !== 'gone'))
    && (!q || plain(`${s.name} ${s.zone} ${s.address} ${s.network}`).includes(q)));

  return (
    <div className="space-y-3">
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Buscar estación"
        placeholder="Buscar por nombre, lugar o red" className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2" />
      <p className="text-xs text-gray-500">
        {shown.length} {shown.length === 1 ? 'estación' : 'estaciones'} {onlyFaults ? 'en falla' : 'con historial'}
      </p>
      {shown.length === 0 && (
        <div className="bg-white rounded-xl border border-gray-200 px-4 py-8 text-center text-sm text-gray-700">
          {q ? 'Ninguna estación coincide con la búsqueda' : onlyFaults ? 'No hay estaciones en falla' : 'Todavía no hay historial'}
        </div>
      )}
      {shown.map((s) => <HistoryCard key={s.id} s={s} save={save} />)}
    </div>
  );
}

function HistoryCard({ s, save }: {
  s: StationHistory;
  save: (path: string, body: unknown, refreshMap?: boolean) => Promise<void>;
}) {
  const [all, setAll] = useState(false);
  const [form, setForm] = useState<'call' | 'status' | null>(null);
  const [callNote, setCallNote] = useState('');
  const { status, setStatus, out, setOut, reset, faults } = useConnectorStatus(s.status, s.connectors);
  const [note, setNote] = useState(s.statusNote ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const url = `/api/stations/${encodeURIComponent(s.id)}`;
  const inFault = s.status !== 'active';
  const broken = inFault ? connectorLabels(s.connectors).filter((_, i) => s.connectors[i].out) : [];
  const lastReport = inFault ? s.items.find((i) => i.type === 'report') : undefined;
  const items = all ? s.items : s.items.slice(0, PREVIEW);

  async function run(path: string, body: unknown, refreshMap = false) {
    setBusy(true); setErr(null);
    try { await save(path, body, refreshMap); setForm(null); setCallNote(''); }
    catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo guardar'); }
    finally { setBusy(false); }
  }
  function openStatus() {
    reset(); setNote(s.statusNote ?? '');
    setForm(form === 'status' ? null : 'status');
  }

  const field = 'w-full text-sm border border-gray-200 rounded-lg px-2.5 py-2';
  const ghost = 'text-sm font-medium px-3.5 py-2 rounded-xl bg-gray-100 text-gray-700';
  const primary = 'text-sm font-medium px-4 py-2 rounded-xl bg-green-600 text-white disabled:opacity-50';

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-gray-900">{s.name}</div>
          <div className="text-xs text-gray-400">{[s.address, s.zone, s.network].filter(Boolean).join(' · ')}</div>
          {inFault && s.faultSince && (
            <div className="text-xs text-gray-500 mt-1">En falla {daysDown(s.faultSince)} ({fmt(s.faultSince)})</div>
          )}
          {broken.length > 0 && <div className="text-xs font-medium text-red-600">Conector en falla: {broken.join(', ')}</div>}
          {inFault && s.statusNote && <div className="text-xs text-gray-500">Nota para usuarios: “{s.statusNote}”</div>}
          {lastReport && (
            <div className="text-xs text-gray-700 mt-1 break-words">
              Último reporte: {KIND_LABEL[lastReport.kind ?? '']?.label ?? lastReport.kind}{lastReport.connector ? ` · ${lastReport.connector}` : ''}{lastReport.comment ? ` “${lastReport.comment}”` : ''}
            </div>
          )}
          {s.openReports > 0 && <div className="text-xs text-red-600">{s.openReports} sin revisar</div>}
        </div>
        <span className={`text-xs font-semibold rounded-full px-2.5 py-1 flex-shrink-0 ${inFault ? 'bg-red-50 text-red-600' : 'bg-green-50 text-green-700'}`}>
          {statusLabel(s.status)}
        </span>
      </div>

      {items.length === 0
        ? <p className="text-xs text-gray-400">Sin reportes ni cambios registrados.</p>
        : (
          <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
            {items.map((i) => (
              <TimelineRow key={i.id} i={i} busy={busy} residential={s.type === 'residential'}
                onToggle={() => run(`/api/reports/${i.id}/visibility`, { hidden: !i.hidden })} />
            ))}
          </ul>
        )}
      {s.items.length > PREVIEW && (
        <button type="button" onClick={() => setAll(!all)} className="text-xs font-medium text-green-700">
          {all ? 'Ver menos' : `Ver todo el historial (${s.items.length})`}
        </button>
      )}

      {form === 'call' && (
        <div className="space-y-2">
          <label htmlFor={`fh-call-${s.id}`} className="block text-xs font-medium text-gray-700">¿Qué te dijeron? (solo lo ves tú)</label>
          <textarea id={`fh-call-${s.id}`} rows={2} maxLength={280} value={callNote} onChange={(e) => setCallNote(e.target.value)}
            placeholder='Ej.: "Hablé con administración, el técnico llega el jueves"' className={field} />
          <button type="button" disabled={busy || !callNote.trim()} onClick={() => run(`${url}/followup`, { note: callNote })} className={primary}>
            {busy ? 'Guardando…' : 'Guardar seguimiento'}
          </button>
        </div>
      )}
      {form === 'status' && (
        <div className="space-y-2">
          <ConnectorFaults connectors={s.connectors} out={out} onChange={setOut} />
          <label htmlFor={`fh-status-${s.id}`} className="block text-xs font-medium text-gray-700">Nuevo estado</label>
          <select id={`fh-status-${s.id}`} value={status} onChange={(e) => setStatus(e.target.value as ChargerStatus)} className={field}>
            {ADMIN_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {status !== 'active' && (
            <>
              <label htmlFor={`fh-note-${s.id}`} className="block text-xs font-medium text-gray-700">Nota para usuarios (opcional, máx. 140)</label>
              <input id={`fh-note-${s.id}`} type="text" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} className={field} />
            </>
          )}
          {s.openReports > 0 && <p className="text-xs text-amber-700">Al guardar, los reportes sin revisar de esta estación quedan como revisados.</p>}
          <button type="button" disabled={busy} className={primary}
            onClick={() => run(`${url}/reports/resolve`, { status, note: status === 'active' ? '' : note, ...faults }, true)}>
            {busy ? 'Guardando…' : 'Guardar estado'}
          </button>
        </div>
      )}
      {err && <p className="text-xs text-red-600">{err}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setForm(form === 'call' ? null : 'call')} className={ghost}>
          {form === 'call' ? 'Cancelar' : 'Registrar llamada'}
        </button>
        <button type="button" onClick={openStatus} className={ghost}>{form === 'status' ? 'Cancelar' : 'Cambiar estado'}</button>
      </div>
    </div>
  );
}

function TimelineRow({ i, busy, residential, onToggle }: { i: Item; busy: boolean; residential: boolean; onToggle: () => void }) {
  const title =
    i.type === 'report' ? `Reporte: ${KIND_LABEL[i.kind ?? '']?.label ?? i.kind}${i.connector ? ` · ${i.connector}` : ''}`
    : i.type === 'status' ? (i.from === i.to ? `Sigue: ${statusLabel(i.to)}` : `Estado: ${i.from ? `${statusLabel(i.from)} → ` : ''}${statusLabel(i.to)}`)
    : i.type === 'resolved' ? 'Reportes revisados'
    : i.type === 'followup' ? '📞 Seguimiento'
    : '✅ Un conductor cargó bien';
  // En "revisados" la nota ya sale en el cambio de estado de al lado
  const text = i.type === 'report' ? i.comment : i.type === 'resolved' ? null : i.note;
  return (
    <li className="px-3 py-2 text-xs">
      <div className="flex flex-wrap justify-between gap-x-3">
        <span className="font-medium text-gray-800">{title}</span>
        <span className="text-gray-400">{fmt(i.createdAt)}</span>
      </div>
      <div className="text-gray-500">{i.who ?? (i.role === 'anonymous' ? 'Visitante sin cuenta' : 'Sistema')}</div>
      {!!i.out?.length && <div className="text-red-600 mt-0.5">En falla: {i.out.join(', ')}</div>}
      {text && <div className="text-gray-700 mt-0.5 break-words">“{text}”</div>}
      {i.type === 'report' && !residential && (
        <button type="button" disabled={busy} onClick={onToggle} className="text-gray-500 underline mt-1 disabled:opacity-50">
          {i.hidden ? 'Oculto a usuarios · Volver a mostrar' : 'Ocultar a usuarios'}
        </button>
      )}
    </li>
  );
}
