import { useState, useEffect, useCallback } from 'react';
import { useStore } from '../store/useStore';
import type { ChargerStatus, ConnectorType, ChargerLevel, StationType , Vehicle } from '../types';
import AdaptersField, { adaptersError, cleanAdapters, type AdaptersValue } from './AdaptersField';
import PriceField from './PriceField';
import { formatPrice, parsePriceInput, PRICE_ERROR } from '../utils/price';
import { connectorName } from './mobile/shared';
import type { ChargerStation } from '../types';
import EditStationModal from './EditStationModal';
import VehiclesTab from './admin/VehiclesTab';
import { CarThumb } from './mobile/CarAvatar';
import { CAR_COLORS, DEFAULT_CAR_COLOR } from '../data/vehicleAvatars';
import IdentityTab from './admin/IdentityTab';
import ReportsTab from './admin/ReportsTab';
import { ADMIN_STATUS_OPTIONS } from '../utils/stationStatus';
import ProposalReview from './admin/ProposalReview';
import VerifiedBadge from './VerifiedBadge';
import StationKindPicker from './StationKindPicker';
import { stationKind } from '../utils/stationKind';

// ─── Types ────────────────────────────────────────────────────────────────────

type Tab = 'stations' | 'add' | 'pending' | 'reports' | 'users' | 'identity' | 'visits' | 'vehicles';

interface UserInfo {
  email: string;
  name: string;
  phone?: string;
  role: 'admin' | 'user';
  createdAt: string;
  subscriptionEnd?: string;
  identityStatus?: 'none' | 'pending' | 'verified' | 'rejected';
  identityPlate?: string;
  identityVerifiedAt?: string;
  vehicleId?: string;
  carColor?: string;
  carName?: string;
}

interface TermsAcceptance {
  context: 'register' | 'identity' | 'request_use' | 'host_station';
  version: string;
  acceptedAt: string;
  stationName?: string;
}

const TERMS_CONTEXT_LABEL: Record<TermsAcceptance['context'], string> = {
  register: 'Al crear su cuenta',
  identity: 'Al verificar su identidad',
  request_use: 'Al solicitar un cargador en casa',
  host_station: 'Al publicar su cargador en casa',
};

// Fechas de D1: texto en UTC ("2026-10-09 23:03:35") → hora de Guatemala.
function gtDateTime(sql: string): string {
  return new Date(sql.replace(' ', 'T') + 'Z').toLocaleString('es-GT', {
    timeZone: 'America/Guatemala', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

interface PendingStation {
  notionId: string;
  id: string;
  type?: StationType;
  name: string;
  address: string;
  zone: string;
  lat: number;
  lng: number;
  connectors: Array<{ type: string; power_kw: number; level: string }>;
  adapters?: string[];
  network: string;
  access: string;
  submittedBy: string;
  createdAt: string;
  notes?: string;
  pricePerKwh?: number | null;
  kind: 'new' | 'correction';
  status?: ChargerStatus;
  /** Evidencia de la investigación (solo estaciones nuevas). */
  verificationLog?: string | null;
  proposedLat?: number | null;
  proposedLng?: number | null;
  proposedVerification?: 'pending' | 'verified' | 'error';
  proposedChanges?: Record<string, unknown> | null;
}

const CHANGE_LABELS: Record<string, string> = {
  name: 'Nombre',
  address: 'Dirección',
  zone: 'Zona',
  network: 'Operador',
  access: 'Acceso',
  status: 'Estado',
  type: 'Tipo',
  lat: 'Latitud',
  lng: 'Longitud',
  connectors: 'Conectores',
  adapters: 'Adaptadores',
  notes: 'Notas',
  pricePerKwh: 'Precio por kWh',
};

const TYPE_LABELS: Record<string, string> = {
  public: '🔌 Pública',
  residential: '🏠 Residencial',
};

const KIND_EMOJI: Record<string, string> = { public: '🔌', 'semi-public': '🏨', residential: '🏠' };
const KIND_DOT: Record<string, string> = { public: 'bg-green-500', 'semi-public': 'bg-orange-500', residential: 'bg-blue-500' };

function formatChangeValue(value: unknown, key?: string): string {
  if (value == null || value === '') return '—';
  if (key === 'type' && typeof value === 'string') return TYPE_LABELS[value] ?? value;
  if (key === 'pricePerKwh' && typeof value === 'number') return formatPrice(value);
  if (key === 'adapters' && Array.isArray(value)) {
    return value.length ? value.map(t => connectorName(String(t))).join(', ') : 'Ninguno';
  }
  if (Array.isArray(value)) {
    return value
      .map(c => {
        const conn = c as { type?: string; power_kw?: number };
        return `${conn.type ?? '?'}${conn.power_kw ? ` ${conn.power_kw}kW` : ''}`;
      })
      .join(', ');
  }
  if (typeof value === 'number') return String(value);
  return String(value);
}

function currentChangeValue(station: PendingStation, key: string): unknown {
  switch (key) {
    case 'name': return station.name;
    case 'address': return station.address;
    case 'zone': return station.zone;
    case 'network': return station.network;
    case 'access': return station.access;
    case 'type': return station.type;
    case 'lat': return station.lat;
    case 'lng': return station.lng;
    case 'connectors': return station.connectors;
    case 'adapters': return station.adapters ?? [];
    case 'notes': return station.notes;
    case 'pricePerKwh': return station.pricePerKwh;
    default: return undefined;
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Color del punto de la lista por estado (activo usa el color de tipo).
const STATUS_DOT: Record<string, string> = {
  partial: 'bg-amber-300', maintenance: 'bg-amber-400', closed: 'bg-red-400', offline: 'bg-red-500', gone: 'bg-gray-300',
};

const CONNECTOR_TYPES: ConnectorType[] = ['CCS2', 'CCS1', 'CHAdeMO', 'Type2', 'J1772', 'GBT'];
const POWER_OPTIONS = [3.7, 7.4, 11, 22, 28, 50, 100, 150, 350];

interface ConnectorRow { type: ConnectorType; power_kw: number | null; }
function levelFromKw(kw: number | null): ChargerLevel | null { if (kw == null) return null; return kw > 22 ? 'DC' : kw >= 11 ? 'L2' : 'L1'; }

function generateId(name: string, zone: string): string {
  const z = zone.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '').slice(0, 4);
  const n = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
  return `${z || 'gt'}-${n}`;
}

// ─── Add Station Form ─────────────────────────────────────────────────────────

function AddStationForm({ onSuccess }: { onSuccess: (name: string) => void }) {
  const { loadDynamicStations, authToken } = useStore();

  const [type, setType] = useState<StationType>('public');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [zone, setZone] = useState('');
  const [mapsUrl, setMapsUrl] = useState('');
  const [lat, setLat] = useState<number | null>(null);
  const [lng, setLng] = useState<number | null>(null);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [network, setNetwork] = useState('');
  const [access, setAccess] = useState<'public' | 'semi-public' | 'private'>('public');
  const [notes, setNotes] = useState('');
  const [price, setPrice] = useState('');
  const [connectors, setConnectors] = useState<ConnectorRow[]>([{ type: 'Type2', power_kw: null }]);
  const [adapters, setAdapters] = useState<AdaptersValue>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addConnector() { setConnectors(p => [...p, { type: 'Type2', power_kw: null }]); }
  function removeConnector(i: number) { setConnectors(p => p.filter((_, idx) => idx !== i)); }
  function updateConnector(i: number, field: keyof ConnectorRow, value: string) {
    setConnectors(p => p.map((c, idx) => idx === i ? { ...c, [field]: field === 'power_kw' ? (value === '' ? null : Number(value)) : value } : c));
  }

  async function resolveLocation() {
    if (!mapsUrl.trim()) return;
    setResolving(true); setResolveError(null); setLat(null); setLng(null);
    try {
      const res = await fetch(`/api/resolve-location?url=${encodeURIComponent(mapsUrl.trim())}`);
      const data = await res.json() as { lat?: number; lng?: number; error?: string };
      if (!res.ok || data.error) { setResolveError(data.error ?? 'No se pudo resolver'); return; }
      if (data.lat == null || data.lng == null) { setResolveError('Respuesta inesperada'); return; }
      setLat(data.lat); setLng(data.lng);
    } catch { setResolveError('Error de red'); } finally { setResolving(false); }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) { setError('El nombre es obligatorio'); return; }
    if (lat == null || lng == null) { setError('Resuelve la ubicación primero'); return; }
    if (lat < 13 || lat > 18 || lng < -93 || lng > -88) { setError('Coordenadas fuera de Guatemala'); return; }
    if (connectors.length === 0) { setError('Agrega al menos un conector'); return; }
    const adaptersMsg = adaptersError(adapters);
    if (adaptersMsg) { setError(adaptersMsg); return; }
    const pricePerKwh = parsePriceInput(price);
    if (pricePerKwh === undefined) { setError(PRICE_ERROR); return; }

    setSubmitting(true);
    try {
      const res = await fetch('/api/stations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) },
        body: JSON.stringify({
          id: generateId(name, zone), type, name: name.trim(), address: address.trim(),
          zone: zone.trim() || 'Guatemala', lat, lng,
          network: network.trim() || 'Desconocido', status: 'active',
          connectors: connectors.map(c => ({ type: c.type, ...(c.power_kw != null && { power_kw: c.power_kw, level: levelFromKw(c.power_kw) }) })),
          adapters: cleanAdapters(adapters, connectors.map(c => c.type)),
          access, source: 'Manual', ...(notes.trim() && { notes: notes.trim() }),
          ...(pricePerKwh != null && { pricePerKwh }),
        }),
      });
      if (!res.ok) { const e = await res.json() as { error?: string }; throw new Error(e.error ?? `Error ${res.status}`); }
      await loadDynamicStations();
      const savedName = name.trim();
      setType('public');
      setName(''); setAddress(''); setZone(''); setMapsUrl(''); setLat(null); setLng(null);
      setNetwork(''); setNotes(''); setPrice(''); setAccess('public'); setConnectors([{ type: 'Type2', power_kw: null }]); setAdapters(null);
      onSuccess(savedName);
    } catch (e) { setError(e instanceof Error ? e.message : 'Error al guardar'); }
    finally { setSubmitting(false); }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 max-w-lg">
      {/* Type */}
      <div>
        <label className="block text-xs font-medium text-gray-700 mb-1">Tipo de estación</label>
        <StationKindPicker type={type} access={access} setType={setType} setAccess={setAccess} />
      </div>

      {/* Name */}
      <div>
        <label className="block text-xs font-medium text-gray-700 mb-1">Nombre *</label>
        <input type="text" value={name} onChange={e => setName(e.target.value)}
          placeholder="ej. Pollo Campero Chimaltenango"
          className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-green-400" />
      </div>

      {/* Address + Zone */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">Dirección</label>
          <input type="text" value={address} onChange={e => setAddress(e.target.value)}
            placeholder="ej. Km 54 CA-1"
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-green-400" />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">Municipio / Zona</label>
          <input type="text" value={zone} onChange={e => setZone(e.target.value)}
            placeholder="ej. Chimaltenango"
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-green-400" />
        </div>
      </div>

      {/* Google Maps URL resolver */}
      <div>
        <label className="block text-xs font-medium text-gray-700 mb-1">
          Ubicación * <span className="font-normal text-gray-400">— Copia el link de Google Maps y presiona Resolver</span>
        </label>
        <div className="flex gap-2">
          <input type="url" value={mapsUrl} onChange={e => { setMapsUrl(e.target.value); setResolveError(null); setLat(null); setLng(null); }}
            placeholder="https://maps.app.goo.gl/..."
            className="flex-1 text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-green-400" />
          <button type="button" onClick={resolveLocation} disabled={resolving || !mapsUrl.trim()}
            className="px-3 py-2 text-xs font-medium bg-gray-100 hover:bg-gray-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap">
            {resolving ? 'Buscando…' : 'Resolver'}
          </button>
        </div>
        {resolveError && <p className="text-xs text-red-500 mt-1">{resolveError}</p>}
        {lat != null && lng != null && (
          <p className="text-xs text-green-600 mt-1 font-medium">✓ Coordenadas: {lat.toFixed(5)}, {lng.toFixed(5)}</p>
        )}
      </div>

      {/* Network + Access */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">Red / Operador</label>
          <input type="text" value={network} onChange={e => setNetwork(e.target.value)}
            placeholder="ej. Electron Power"
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-green-400" />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">Acceso</label>
          <select value={access} onChange={e => setAccess(e.target.value as typeof access)}
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-green-400">
            <option value="public">Público</option>
            <option value="semi-public">Semi-público</option>
            <option value="private">Privado</option>
          </select>
        </div>
      </div>

      {/* Connectors */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="text-xs font-medium text-gray-700">Conectores *</label>
          <button type="button" onClick={addConnector} className="text-xs text-green-600 hover:text-green-800 font-medium">+ Agregar</button>
        </div>
        <div className="space-y-2">
          {connectors.map((c, i) => (
            <div key={i} className="flex items-center gap-2">
              <select value={c.type} onChange={e => updateConnector(i, 'type', e.target.value)}
                className="flex-1 text-sm border border-gray-200 rounded-lg px-2 py-2 focus:outline-none focus:border-green-400">
                {CONNECTOR_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
              <select value={c.power_kw ?? ''} onChange={e => updateConnector(i, 'power_kw', e.target.value)}
                className="w-24 text-sm border border-gray-200 rounded-lg px-2 py-2 focus:outline-none focus:border-green-400">
                <option value="">— kW</option>
                {POWER_OPTIONS.map(p => <option key={p} value={p}>{p} kW</option>)}
              </select>
              <span className="text-xs text-gray-400 w-7 text-center">{levelFromKw(c.power_kw) ?? '—'}</span>
              {connectors.length > 1 && (
                <button type="button" onClick={() => removeConnector(i)} className="text-gray-300 hover:text-red-400 transition-colors">
                  <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <AdaptersField value={adapters} onChange={setAdapters} stationConnectors={connectors.map(c => c.type)} />

      <PriceField value={price} onChange={setPrice} />

      {/* Notes */}
      <div>
        <label className="block text-xs font-medium text-gray-700 mb-1">Notas (opcional, visibles para todos)</label>
        <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} maxLength={1000}
          placeholder="ej. Clientes individuales · Horario 6am–10pm"
          className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-green-400 resize-none" />
      </div>

      {error && <p className="text-xs text-red-500 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}

      <button type="submit" disabled={submitting}
        className="w-full py-3 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition-colors">
        {submitting ? 'Guardando en Notion…' : 'Guardar estación en mapa y Notion'}
      </button>
    </form>
  );
}

// Etiqueta de estado de la lista de Estaciones (oct 2026, opción "A" que
// eligió Rafa): pequeña y de color, bajo el nombre. Encima lleva la lista
// real del teléfono, invisible (16 px para que iOS no haga zoom al tocarla).
const STATUS_PILL: Record<string, { bg: string; fg: string; dot?: string }> = {
  active: { bg: 'rgba(52,199,89,.14)', fg: 'var(--st-ok, #1f8a3b)' },
  partial: { bg: 'rgba(255,159,10,.15)', fg: 'var(--st-warn, #a15c00)', dot: 'linear-gradient(90deg,#ff9f0a 50%,#fff 50%)' },
  maintenance: { bg: 'rgba(255,159,10,.15)', fg: 'var(--st-warn, #a15c00)', dot: '#ff9f0a' },
  closed: { bg: 'rgba(255,69,58,.13)', fg: 'var(--st-bad, #c4281d)', dot: '#ff453a' },
  offline: { bg: 'rgba(255,69,58,.13)', fg: 'var(--st-bad, #c4281d)', dot: '#ff453a' },
  gone: { bg: 'rgba(120,120,128,.14)', fg: 'var(--st-gone, #6b6b73)', dot: '#aeaeb2' },
};

function StatusPicker({ station, onChange }: { station: ChargerStation; onChange: (s: ChargerStatus) => void }) {
  const look = STATUS_PILL[station.status] ?? STATUS_PILL.active;
  const label = ADMIN_STATUS_OPTIONS.find(o => o.value === station.status)?.label.replace(' (quitar del mapa)', '') ?? station.status;
  return (
    <label className="relative mt-1 inline-flex items-center gap-1 rounded-full pl-2 pr-1.5 py-0.5 text-[11.5px] font-medium cursor-pointer focus-within:ring-2 focus-within:ring-green-500"
      style={{ background: look.bg, color: look.fg }}>
      {look.dot && <span className="w-1.5 h-1.5 rounded-full" style={{ background: look.dot }} />}
      {label}
      <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true" style={{ opacity: .6 }}>
        <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <select value={station.status} onChange={e => onChange(e.target.value as ChargerStatus)}
        aria-label={`Estado de ${station.name}`}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" style={{ fontSize: 16 }}>
        {ADMIN_STATUS_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
      </select>
    </label>
  );
}

// ─── Stations Tab ─────────────────────────────────────────────────────────────

function StationsTab() {
  const { stations, publishStationStatus, currentUser } = useStore();
  const [search, setSearch] = useState('');
  const [editStation, setEditStation] = useState<ChargerStation | null>(null);
  const [ownerFor, setOwnerFor] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  // Antes estos puntos solo cambiaban lo que veía este navegador; ahora
  // guardan el estado en la base real (mismo endpoint que usan los dueños).
  async function changeStatus(station: ChargerStation, status: ChargerStatus) {
    if (station.status === status) return;
    try {
      await publishStationStatus(station.id, status);
      showSaved(`"${station.name}" ahora: ${ADMIN_STATUS_OPTIONS.find(o => o.value === status)?.label ?? status}`);
    } catch (e) {
      showSaved(e instanceof Error ? e.message : 'No se pudo cambiar el estado');
    }
  }

  const filtered = stations.filter(s =>
    !search ||
    s.name.toLowerCase().includes(search.toLowerCase()) ||
    s.zone.toLowerCase().includes(search.toLowerCase())
  );

  function showSaved(msg: string) {
    setSavedMsg(msg); setTimeout(() => setSavedMsg(null), 4000);
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-3 gap-3">
        <p className="text-xs text-gray-500">{stations.length} estaciones en total</p>
        {savedMsg && <span className="text-xs text-green-600 font-medium bg-green-50 px-3 py-1.5 rounded-xl border border-green-100">✓ {savedMsg}</span>}
        <input type="text" value={search} onChange={e => setSearch(e.target.value)}
          placeholder="Buscar estación…"
          className="text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 w-44 focus:outline-none focus:border-green-400" />
      </div>

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {filtered.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-gray-400">Sin resultados para "{search}"</p>
        )}
        {filtered.map((station, idx) => (
          <div key={station.id} className={idx < filtered.length - 1 ? 'border-b border-gray-100' : ''}>
          <div className="flex items-center gap-3 px-4 py-3">
            <span className={`w-2 h-2 rounded-full flex-shrink-0 ${
              station.status === 'active'
                ? KIND_DOT[stationKind(station)]
                : STATUS_DOT[station.status] ?? 'bg-red-500'}`} />

            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-gray-900 truncate">
                {KIND_EMOJI[stationKind(station)]} {station.name}
              </div>
              <div className="text-xs text-gray-400 truncate">{station.zone} · {station.id}</div>
              <div className="flex items-center gap-1.5">
                <StatusPicker station={station} onChange={status => changeStatus(station, status)} />
                {/* Abre el mapa de la app acercado a esta estación */}
                <a href={`/?estacion=${encodeURIComponent(station.id)}`} title="Ver en el mapa"
                  className="mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors">
                  <svg width="11" height="11" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14" />
                  </svg>
                  Ver en mapa
                </a>
              </div>
            </div>

            {/* Edit button */}
            {currentUser?.role === 'admin' && (
              <button onClick={() => setEditStation(station)} title="Editar"
                className="p-1.5 text-gray-300 hover:text-blue-500 hover:bg-blue-50 rounded-lg transition-colors flex-shrink-0">
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z" />
                </svg>
              </button>
            )}

            {/* Asignar dueño */}
            {currentUser?.role === 'admin' && (
              <button onClick={() => setOwnerFor(ownerFor === station.id ? null : station.id)} title="Asignar dueño"
                aria-expanded={ownerFor === station.id}
                className="p-1.5 text-gray-300 hover:text-blue-500 hover:bg-blue-50 rounded-lg transition-colors flex-shrink-0">
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <circle cx="12" cy="8" r="4" /><path strokeLinecap="round" d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
                </svg>
              </button>
            )}
          </div>
          {ownerFor === station.id && (
            <OwnerEditor station={station} onDone={(msg) => { setOwnerFor(null); if (msg) showSaved(msg); }} />
          )}
          </div>
        ))}
      </div>

      {/* Status legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-3">
        {ADMIN_STATUS_OPTIONS.map(opt => (
          <div key={opt.value} className="flex items-center gap-1.5 text-xs text-gray-400">
            <span className={`w-2 h-2 rounded-full ${opt.value === 'active' ? 'bg-green-500' : STATUS_DOT[opt.value]}`} />
            {opt.value === 'active' ? 'Activo (pública)' : opt.label.replace(' (quitar del mapa)', '')}
          </div>
        ))}
        <div className="flex items-center gap-1.5 text-xs text-gray-400">
          <span className="w-2 h-2 rounded-full bg-blue-500" />
          Activo (residencial)
        </div>
      </div>

      {editStation && (
        <EditStationModal
          station={editStation}
          onClose={() => setEditStation(null)}
          onSaved={() => { setEditStation(null); showSaved(`"${editStation.name}" actualizada`); }}
        />
      )}
    </div>
  );
}

// El admin asigna el dueño de una estación (la persona debe tener cuenta).
// Desde ahí la ve en "Mis estaciones" y puede publicar su estado.
function OwnerEditor({ station, onDone }: { station: ChargerStation; onDone: (msg?: string) => void }) {
  const { authToken, loadDynamicStations } = useStore();
  const [current, setCurrent] = useState<{ ownerEmail: string | null; ownerName: string | null } | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/stations/${encodeURIComponent(station.id)}/owner`, { headers: { Authorization: `Bearer ${authToken}` } })
      .then(r => r.json())
      .then((d: { ownerEmail?: string | null; ownerName?: string | null }) => {
        setCurrent({ ownerEmail: d.ownerEmail ?? null, ownerName: d.ownerName ?? null });
        setEmail(d.ownerEmail ?? '');
      })
      .catch(() => setCurrent({ ownerEmail: null, ownerName: null }));
  }, [station.id, authToken]);

  async function save(next: string) {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/stations/${encodeURIComponent(station.id)}/owner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ email: next }),
      });
      const d = await res.json() as { error?: string; ownerName?: string | null };
      if (!res.ok) throw new Error(d.error ?? 'No se pudo guardar');
      await loadDynamicStations();
      onDone(next ? `Dueño de "${station.name}": ${d.ownerName ?? next}` : `"${station.name}" ya no tiene dueño asignado`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar');
      setBusy(false);
    }
  }

  return (
    <div className="px-4 pb-3">
      <div className="bg-gray-50 rounded-xl p-3">
        <p className="text-xs text-gray-500 mb-2">
          {current === null ? 'Cargando…'
            : current.ownerEmail ? <>Dueño actual: <b className="text-gray-800">{current.ownerName ?? current.ownerEmail}</b> ({current.ownerEmail})</>
            : 'Sin dueño asignado. El dueño ve la estación en "Mis estaciones" y puede publicar si está activa, en mantenimiento o fuera de servicio.'}
        </p>
        <div className="flex gap-2">
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="correo@de-su-cuenta.com"
            className="flex-1 min-w-0 text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-green-400" />
          <button type="button" disabled={busy || !email.trim()} onClick={() => save(email.trim())}
            className="px-3 py-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg">
            Asignar
          </button>
        </div>
        {current?.ownerEmail && (
          <button type="button" disabled={busy} onClick={() => save('')} className="mt-2 text-xs text-red-500 hover:underline">
            Quitar dueño
          </button>
        )}
        {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
      </div>
    </div>
  );
}

// ─── Pending Stations Tab ─────────────────────────────────────────────────────

function PendingTab() {
  const { authToken, loadDynamicStations } = useStore();
  const [stations, setStations] = useState<PendingStation[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [processing, setProcessing] = useState<string | null>(null);
  // Revisión de ubicación en el mapa (abierta por defecto si la propuesta
  // trae ubicación) y pin movido por el admin antes de aprobar.
  const [reviewToggled, setReviewToggled] = useState<Record<string, boolean>>({});
  const [adjusted, setAdjusted] = useState<Record<string, { lat: number; lng: number }>>({});
  // Estación nueva que el admin corrige antes de aprobar (conectores,
  // potencia, ubicación…). Sigue pendiente: nadie la ve hasta aprobarla.
  const [editing, setEditing] = useState<PendingStation | null>(null);

  const loadPending = useCallback(() => {
    return fetch('/api/stations/pending', { headers: { Authorization: `Bearer ${authToken}` } })
      .then(r => r.json())
      .then(data => { if (Array.isArray(data)) setStations(data as PendingStation[]); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [authToken]);

  useEffect(() => { loadPending(); }, [loadPending]);

  async function handleAction(station: PendingStation, action: 'approve' | 'reject') {
    setProcessing(station.id);
    const fix = action === 'approve' ? adjusted[station.id] : undefined;
    try {
      const res = await fetch(`/api/stations/${station.id}/${action}`, {
        method: 'POST',
        headers: fix
          ? { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' }
          : { Authorization: `Bearer ${authToken}` },
        ...(fix ? { body: JSON.stringify(fix) } : {}),
      });
      if (!res.ok) throw new Error('Error en la acción');
      setStations(prev => prev.filter(s => s.id !== station.id));
      await loadDynamicStations();
      if (action === 'approve') {
        setActionMsg((station.kind === 'correction'
          ? `Corrección de "${station.name}" aplicada`
          : `"${station.name}" aprobada y publicada en el mapa`) + (fix ? ' con la ubicación que ajustaste' : ''));
      } else {
        setActionMsg(station.kind === 'correction'
          ? `Corrección de "${station.name}" descartada`
          : `"${station.name}" rechazada y eliminada`);
      }
      setTimeout(() => setActionMsg(null), 5000);
    } catch {
      setActionMsg('Error procesando la acción');
      setTimeout(() => setActionMsg(null), 4000);
    } finally {
      setProcessing(null);
    }
  }

  if (loading) return <p className="text-sm text-gray-400 py-8 text-center">Cargando propuestas…</p>;

  return (
    <div>
      {actionMsg && (
        <div className="mb-3 text-xs text-green-700 bg-green-50 border border-green-100 rounded-xl px-4 py-2">
          ✓ {actionMsg}
        </div>
      )}

      {stations.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 px-4 py-10 text-center">
          <div className="w-10 h-10 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3">
            <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} className="text-gray-400">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
            </svg>
          </div>
          <p className="text-sm font-medium text-gray-700">Sin propuestas pendientes</p>
          <p className="text-xs text-gray-400 mt-1">Cuando los usuarios propongan estaciones aparecerán aquí</p>
        </div>
      ) : (
        <div className="space-y-3">
          {stations.map(station => (
            <div key={station.id} className="bg-white rounded-xl border border-amber-200 overflow-hidden">
              <div className="px-4 py-3 bg-amber-50 border-b border-amber-100 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-amber-400 flex-shrink-0" />
                  <span className="text-xs font-medium text-amber-700">
                    {station.kind !== 'correction' ? 'Estación nueva pendiente de revisión'
                      : station.proposedChanges ? 'Corrección de datos pendiente'
                      : 'Corrección de ubicación pendiente'}
                  </span>
                </div>
                <span className="text-[10px] text-gray-400">
                  {new Date(station.createdAt).toLocaleDateString('es-GT')} · por {station.submittedBy}
                </span>
              </div>
              <div className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-gray-900">
                      {KIND_EMOJI[stationKind(station)]} {station.name}
                    </p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {[station.address, station.zone].filter(Boolean).join(' · ')}
                    </p>
                    {station.kind === 'correction' ? (
                      <div className="mt-2 space-y-1">
                        {station.proposedVerification === 'error' && (
                          <p className="text-[11px] text-red-600 font-medium">⚠ Reportada como ubicación errónea</p>
                        )}
                        {station.proposedChanges && (
                          <div className="space-y-0.5">
                            {Object.entries(station.proposedChanges).map(([key, value]) => (
                              <p key={key} className="text-[10px] leading-relaxed">
                                <span className="text-gray-500 font-medium">{CHANGE_LABELS[key] ?? key}:</span>{' '}
                                <span className="text-gray-400 line-through">{formatChangeValue(currentChangeValue(station, key), key)}</span>
                                {' → '}
                                <span className="text-blue-600 font-medium">{formatChangeValue(value, key)}</span>
                              </p>
                            ))}
                          </div>
                        )}
                        {!station.proposedChanges && (
                          <p className="text-[10px] text-gray-400 font-mono">
                            Actual: {station.lat.toFixed(5)}, {station.lng.toFixed(5)}
                          </p>
                        )}
                        {station.proposedLat != null && station.proposedLng != null && (
                          <p className="text-[10px] text-blue-600 font-mono">
                            Propuesta: {station.proposedLat.toFixed(5)}, {station.proposedLng.toFixed(5)}
                          </p>
                        )}
                      </div>
                    ) : (
                      <>
                        <p className="text-xs text-gray-400 mt-0.5">
                          Red: {station.network} · Acceso: {station.access}
                        </p>
                        <div className="flex flex-wrap gap-1 mt-2">
                          {station.connectors.map((c, i) => (
                            <span key={i} className="text-[10px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded font-medium">
                              {c.type}{c.power_kw ? ` ${c.power_kw}kW` : ''}
                            </span>
                          ))}
                          {station.adapters?.map(t => (
                            <span key={`a-${t}`} className="text-[10px] bg-green-50 text-green-700 px-1.5 py-0.5 rounded font-medium">
                              Adaptador → {connectorName(t)}
                            </span>
                          ))}
                        </div>
                        <p className="text-[10px] text-gray-400 mt-1 font-mono">
                          {station.lat.toFixed(5)}, {station.lng.toFixed(5)}
                        </p>
                        {station.notes && (
                          <p className="text-xs text-gray-500 mt-1"><span className="text-gray-400">Nota para usuarios:</span> {station.notes}</p>
                        )}
                        {station.verificationLog && (
                          <details className="mt-2 rounded-lg bg-gray-50 px-2.5 py-1.5 text-xs text-gray-600">
                            <summary className="cursor-pointer font-medium text-gray-700">Evidencia de la investigación</summary>
                            <p className="mt-1 whitespace-pre-line break-words">{station.verificationLog}</p>
                          </details>
                        )}
                      </>
                    )}
                    {(() => {
                      const hasLocation = station.kind !== 'correction' || station.proposedLat != null;
                      const open = reviewToggled[station.id] ?? hasLocation;
                      const proposed = station.kind !== 'correction'
                        ? { lat: station.lat, lng: station.lng }
                        : station.proposedLat != null && station.proposedLng != null
                          ? { lat: station.proposedLat, lng: station.proposedLng } : null;
                      return (
                        <>
                          <button type="button"
                            onClick={() => setReviewToggled(prev => ({ ...prev, [station.id]: !open }))}
                            className="mt-2 text-xs font-medium text-blue-600 hover:underline">
                            {open ? 'Ocultar mapa' : '🗺 Revisar ubicación en el mapa'}
                          </button>
                          {open && (
                            <ProposalReview
                              stationId={station.id}
                              name={station.name}
                              address={[station.address, station.zone].filter(Boolean).join(', ')}
                              proposed={proposed}
                              current={station.kind === 'correction' ? { lat: station.lat, lng: station.lng } : null}
                              adjusted={adjusted[station.id] ?? null}
                              onAdjust={p => setAdjusted(prev => {
                                const next = { ...prev };
                                if (p) next[station.id] = p; else delete next[station.id];
                                return next;
                              })}
                            />
                          )}
                        </>
                      );
                    })()}
                  </div>
                  <div className="flex flex-col gap-2 flex-shrink-0">
                    <button
                      onClick={() => handleAction(station, 'approve')}
                      disabled={processing === station.id}
                      className="px-3 py-1.5 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5">
                      <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                      </svg>
                      Aprobar
                    </button>
                    {station.kind === 'new' && (
                      <button
                        onClick={() => setEditing(station)}
                        disabled={processing === station.id}
                        className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 disabled:opacity-50 text-gray-700 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5">
                        <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Z" />
                        </svg>
                        Editar
                      </button>
                    )}
                    <button
                      onClick={() => handleAction(station, 'reject')}
                      disabled={processing === station.id}
                      className="px-3 py-1.5 bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-500 text-xs font-medium rounded-lg border border-red-100 transition-colors flex items-center gap-1.5">
                      <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                      </svg>
                      Rechazar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-gray-400 mt-3">
        {stations.length} propuesta{stations.length !== 1 ? 's' : ''} pendiente{stations.length !== 1 ? 's' : ''}
      </p>

      {editing && (
        <EditStationModal
          station={{
            ...editing,
            status: editing.status ?? 'active',
            connectors: editing.connectors as ChargerStation['connectors'],
            adapters: editing.adapters as ChargerStation['adapters'],
            access: (['public', 'semi-public', 'private'].includes(editing.access) ? editing.access : 'public') as ChargerStation['access'],
            notes: editing.notes,
            pricePerKwh: editing.pricePerKwh ?? undefined,
            verificationLog: editing.verificationLog ?? undefined,
          }}
          onClose={() => setEditing(null)}
          onSaved={() => {
            const name = editing.name;
            // Si movió la ubicación en el formulario, el ajuste previo del pin ya no aplica.
            setAdjusted(prev => { const next = { ...prev }; delete next[editing.id]; return next; });
            setEditing(null);
            loadPending();
            setActionMsg(`"${name}" corregida. Sigue pendiente: apruébala cuando esté lista`);
            setTimeout(() => setActionMsg(null), 5000);
          }}
        />
      )}
    </div>
  );
}

// ─── Users Tab ────────────────────────────────────────────────────────────────

// El auto de cada usuario, con el color y el nombre que él mismo eligió.
function UserCar({ user, catalog }: { user: UserInfo; catalog: Vehicle[] }) {
  const v = catalog.find((x) => x.id === user.vehicleId);
  if (!v) return null;
  const color = CAR_COLORS.find((c) => c.hex === user.carColor);
  return (
    <div className="flex items-center gap-2.5 my-1.5">
      <div className="w-16 h-10 rounded-lg bg-gray-100 overflow-hidden flex-shrink-0 flex items-center justify-center text-gray-400 text-[10px]">
        <CarThumb vehicle={v} color={color?.hex ?? DEFAULT_CAR_COLOR} fallback="Sin foto" />
      </div>
      <div className="min-w-0 text-xs">
        <div className="font-medium text-gray-900 break-words">{user.carName || `${v.brand} ${v.model}`}</div>
        <div className="text-gray-500">{user.carName && `${v.brand} ${v.model} · `}{color ? color.name : 'Color sin elegir'}</div>
      </div>
    </div>
  );
}

function UsersTab() {
  const { authToken, currentUser, vehicleCatalog } = useStore();
  const [users, setUsers] = useState<UserInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingEmail, setEditingEmail] = useState<string | null>(null);
  const [subEnd, setSubEnd] = useState('');
  const [saving, setSaving] = useState(false);
  const [savingRoleEmail, setSavingRoleEmail] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [confirmDeleteEmail, setConfirmDeleteEmail] = useState<string | null>(null);
  const [deletingEmail, setDeletingEmail] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [confirmResetEmail, setConfirmResetEmail] = useState<string | null>(null);
  const [resettingEmail, setResettingEmail] = useState<string | null>(null);
  const [tempPasswords, setTempPasswords] = useState<Record<string, string>>({});
  // Aceptaciones del aviso/términos por usuario (se cargan al abrirlas).
  const [termsOpenEmail, setTermsOpenEmail] = useState<string | null>(null);
  const [termsByEmail, setTermsByEmail] = useState<Record<string, TermsAcceptance[] | 'error'>>({});

  async function toggleTerms(email: string) {
    if (termsOpenEmail === email) { setTermsOpenEmail(null); return; }
    setTermsOpenEmail(email);
    try {
      const res = await fetch(`/api/auth/terms-acceptances?email=${encodeURIComponent(email)}`, { headers: { Authorization: `Bearer ${authToken}` } });
      if (!res.ok) throw new Error();
      const rows = await res.json() as TermsAcceptance[];
      setTermsByEmail(prev => ({ ...prev, [email]: rows }));
    } catch {
      setTermsByEmail(prev => ({ ...prev, [email]: 'error' }));
    }
  }

  useEffect(() => {
    fetch('/api/auth/users', { headers: { Authorization: `Bearer ${authToken}` } })
      .then(r => r.json())
      .then(data => { if (Array.isArray(data)) setUsers(data as UserInfo[]); setLoading(false); })
      .catch(() => setLoading(false));
  }, [authToken]);

  async function saveSubscription(email: string) {
    setSaving(true);
    try {
      await fetch('/api/auth/set-subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ email, subscriptionEnd: subEnd || null }),
      });
      setUsers(prev => prev.map(u => u.email === email ? { ...u, subscriptionEnd: subEnd || undefined } : u));
      setEditingEmail(null);
      setSavedMsg(`Suscripción de ${email} actualizada`);
      setTimeout(() => setSavedMsg(null), 4000);
    } finally { setSaving(false); }
  }

  async function saveRole(email: string, role: 'admin' | 'user') {
    setSavingRoleEmail(email);
    try {
      const res = await fetch('/api/auth/set-role', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ email, role }),
      });
      if (!res.ok) {
        const err = await res.json() as { error?: string };
        throw new Error(err.error ?? `Error ${res.status}`);
      }
      setUsers(prev => prev.map(u => u.email === email ? { ...u, role } : u));
      setSavedMsg(`Rol de ${email} actualizado a ${role === 'admin' ? 'Admin' : 'Usuario'}`);
      setTimeout(() => setSavedMsg(null), 4000);
    } catch (e) {
      setSavedMsg(e instanceof Error ? e.message : 'Error al cambiar el rol');
      setTimeout(() => setSavedMsg(null), 4000);
    } finally {
      setSavingRoleEmail(null);
    }
  }

  async function deleteUser(email: string) {
    setDeletingEmail(email);
    try {
      const res = await fetch('/api/auth/delete-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const err = await res.json() as { error?: string };
        throw new Error(err.error ?? `Error ${res.status}`);
      }
      setUsers(prev => prev.filter(u => u.email !== email));
      setConfirmDeleteEmail(null);
      setSavedMsg(`Usuario ${email} eliminado`);
      setTimeout(() => setSavedMsg(null), 4000);
    } catch (e) {
      setSavedMsg(e instanceof Error ? e.message : 'Error al eliminar el usuario');
      setTimeout(() => setSavedMsg(null), 4000);
    } finally {
      setDeletingEmail(null);
    }
  }

  async function resetPassword(email: string) {
    setResettingEmail(email);
    try {
      const res = await fetch('/api/auth/admin-reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ email }),
      });
      const data = await res.json() as { tempPassword?: string; error?: string };
      if (!res.ok || !data.tempPassword) throw new Error(data.error ?? `Error ${res.status}`);
      setTempPasswords(prev => ({ ...prev, [email]: data.tempPassword! }));
      setConfirmResetEmail(null);
    } catch (e) {
      setSavedMsg(e instanceof Error ? e.message : 'Error al restablecer la contraseña');
      setTimeout(() => setSavedMsg(null), 4000);
    } finally {
      setResettingEmail(null);
    }
  }

  if (loading) return <p className="text-sm text-gray-400 py-8 text-center">Cargando usuarios…</p>;

  const q = search.trim().toLowerCase();
  const filteredUsers = q
    ? users.filter(u =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.phone ?? '').toLowerCase().includes(q))
    : users;

  return (
    <div>
      {savedMsg && (
        <div className="mb-3 text-xs text-green-700 bg-green-50 border border-green-100 rounded-xl px-4 py-2">
          ✓ {savedMsg}
        </div>
      )}

      <div className="relative mb-3">
        <svg
          className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          width="14" height="14" fill="none" viewBox="0 0 24 24"
          stroke="#9ca3af" strokeWidth={2.5}
        >
          <circle cx="11" cy="11" r="8" />
          <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-4.35-4.35" />
        </svg>
        <input
          type="text"
          placeholder="Buscar por nombre, email o teléfono…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="w-full pl-9 pr-8 py-2 text-sm border border-gray-200 rounded-xl bg-white focus:outline-none focus:border-green-400 transition-colors"
        />
        {search && (
          <button
            onClick={() => setSearch('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
          >
            <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {filteredUsers.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-gray-400">
            {search ? `Sin resultados para "${search}"` : 'No hay usuarios registrados'}
          </p>
        )}
        {filteredUsers.map((user, idx) => (
          <div key={user.email}
            className={`px-4 py-3 ${idx < filteredUsers.length - 1 ? 'border-b border-gray-100' : ''}`}>
            <div className="flex items-center gap-3 flex-wrap">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold flex-shrink-0 ${user.role === 'admin' ? 'bg-green-600' : 'bg-blue-500'}`}>
                {user.name.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-[160px]">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-gray-900 inline-flex items-center gap-1">
                    {user.name}
                    {user.identityStatus === 'verified' && <VerifiedBadge size={15} />}
                  </span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                    user.role === 'admin' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                    {user.role === 'admin' ? 'Admin' : 'Usuario'}
                  </span>
                </div>
                <div className="text-xs text-gray-400">{user.email}</div>
                {user.phone && <div className="text-xs text-gray-400">📞 {user.phone}</div>}
                {user.identityStatus === 'verified' && (
                  <div className="text-xs text-blue-600">
                    Identidad revisada{user.identityPlate && ` · Placa ${user.identityPlate}`}
                    {user.identityVerifiedAt && ` · ${gtDateTime(user.identityVerifiedAt)}`}
                  </div>
                )}
                {user.identityStatus === 'pending' && <div className="text-xs text-amber-600">Verificación de identidad en revisión</div>}
                <UserCar user={user} catalog={vehicleCatalog} />
                <div className="text-xs text-gray-400 mt-0.5">
                  Registro: {new Date(user.createdAt).toLocaleDateString('es-GT')}
                  {user.subscriptionEnd && (
                    <span className={`ml-2 font-medium ${new Date(user.subscriptionEnd) > new Date() ? 'text-green-600' : 'text-red-500'}`}>
                      · Suscripción: {new Date(user.subscriptionEnd) > new Date() ? 'activa hasta' : 'venció'} {new Date(user.subscriptionEnd).toLocaleDateString('es-GT')}
                    </span>
                  )}
                  {!user.subscriptionEnd && <span className="ml-2 text-gray-300">· Sin suscripción</span>}
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-end">
                {user.email !== currentUser?.email && (
                  <button
                    onClick={() => saveRole(user.email, user.role === 'admin' ? 'user' : 'admin')}
                    disabled={savingRoleEmail === user.email}
                    title={user.role === 'admin' ? 'Quitar rol de administrador' : 'Hacer administrador'}
                    className="text-xs px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 disabled:opacity-50 rounded-lg transition-colors text-gray-600 flex-shrink-0"
                  >
                    {savingRoleEmail === user.email ? 'Guardando…' : user.role === 'admin' ? 'Quitar admin' : 'Hacer admin'}
                  </button>
                )}
                <button onClick={() => toggleTerms(user.email)}
                  className="text-xs px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors text-gray-600 flex-shrink-0">
                  {termsOpenEmail === user.email ? 'Ocultar aceptaciones' : 'Ver aceptaciones'}
                </button>
                <button onClick={() => { setEditingEmail(editingEmail === user.email ? null : user.email); setSubEnd(user.subscriptionEnd ?? ''); }}
                  className="text-xs px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors text-gray-600 flex-shrink-0">
                  {editingEmail === user.email ? 'Cancelar' : 'Suscripción'}
                </button>
                <button onClick={() => { setConfirmResetEmail(confirmResetEmail === user.email ? null : user.email); setTempPasswords(prev => Object.fromEntries(Object.entries(prev).filter(([e]) => e !== user.email))); }}
                  className="text-xs px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 rounded-lg transition-colors text-amber-700 flex-shrink-0">
                  {confirmResetEmail === user.email ? 'Cancelar' : 'Restablecer contraseña'}
                </button>
                {user.email !== currentUser?.email && (
                  <button onClick={() => setConfirmDeleteEmail(confirmDeleteEmail === user.email ? null : user.email)}
                    className="text-xs px-2.5 py-1.5 bg-red-50 hover:bg-red-100 rounded-lg transition-colors text-red-600 flex-shrink-0">
                    {confirmDeleteEmail === user.email ? 'Cancelar' : 'Eliminar'}
                  </button>
                )}
              </div>
            </div>

            {/* Aceptaciones del aviso / términos (prueba de cuándo aceptó) */}
            {termsOpenEmail === user.email && (
              <div className="mt-3 pt-3 border-t border-gray-100">
                <p className="text-xs font-medium text-gray-700 mb-1.5">Aceptaciones del aviso y los términos (hora de Guatemala)</p>
                {!termsByEmail[user.email] ? (
                  <p className="text-xs text-gray-400">Cargando…</p>
                ) : termsByEmail[user.email] === 'error' ? (
                  <p className="text-xs text-red-500">No se pudieron cargar.</p>
                ) : (termsByEmail[user.email] as TermsAcceptance[]).length === 0 ? (
                  <p className="text-xs text-gray-400">Sin aceptaciones registradas (cuenta creada antes del aviso, 9 oct 2026).</p>
                ) : (
                  <ul className="space-y-1">
                    {(termsByEmail[user.email] as TermsAcceptance[]).map((t, i) => (
                      <li key={i} className="text-xs text-gray-600 flex flex-wrap gap-x-2">
                        <span className="font-medium text-gray-800">{gtDateTime(t.acceptedAt)}</span>
                        <span>{TERMS_CONTEXT_LABEL[t.context] ?? t.context}{t.stationName && ` · ${t.stationName}`}</span>
                        <span className="text-gray-400">versión {t.version}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Reset password confirmation */}
            {confirmResetEmail === user.email && (
              <div className="mt-3 pt-3 border-t border-gray-100 flex items-center gap-3">
                <p className="flex-1 text-xs text-gray-500">
                  ¿Generar una contraseña temporal nueva para <span className="font-medium text-gray-700">{user.name}</span>?
                  La contraseña anterior dejará de funcionar de inmediato.
                </p>
                <button onClick={() => resetPassword(user.email)} disabled={resettingEmail === user.email}
                  className="text-xs px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-lg transition-colors flex-shrink-0">
                  {resettingEmail === user.email ? 'Generando…' : 'Confirmar restablecimiento'}
                </button>
              </div>
            )}

            {/* Revealed temp password — shown once, right after generating it */}
            {tempPasswords[user.email] && (
              <div className="mt-3 pt-3 border-t border-gray-100">
                <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5">
                  <p className="text-xs text-amber-800 mb-1.5">
                    Contraseña temporal — cópiala y compártela con {user.name} por otro medio (teléfono, WhatsApp). No volverá a mostrarse.
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-sm font-mono font-semibold text-amber-900 bg-white border border-amber-200 rounded px-2.5 py-1.5 select-all">
                      {tempPasswords[user.email]}
                    </code>
                    <button
                      onClick={() => navigator.clipboard.writeText(tempPasswords[user.email])}
                      className="text-xs px-2.5 py-1.5 bg-amber-100 hover:bg-amber-200 rounded-lg transition-colors text-amber-800 flex-shrink-0"
                    >
                      Copiar
                    </button>
                    <button
                      onClick={() => setTempPasswords(prev => Object.fromEntries(Object.entries(prev).filter(([e]) => e !== user.email)))}
                      className="text-xs px-2.5 py-1.5 bg-white hover:bg-gray-50 border border-amber-200 rounded-lg transition-colors text-amber-700 flex-shrink-0"
                    >
                      Ocultar
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Delete confirmation */}
            {confirmDeleteEmail === user.email && (
              <div className="mt-3 pt-3 border-t border-gray-100 flex items-center gap-3">
                <p className="flex-1 text-xs text-gray-500">
                  ¿Eliminar la cuenta de <span className="font-medium text-gray-700">{user.name}</span> ({user.email})?
                  Ya no podrá iniciar sesión ni aparecerá en este listado.
                </p>
                <button onClick={() => deleteUser(user.email)} disabled={deletingEmail === user.email}
                  className="text-xs px-3 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg transition-colors flex-shrink-0">
                  {deletingEmail === user.email ? 'Eliminando…' : 'Confirmar eliminación'}
                </button>
              </div>
            )}

            {/* Subscription editor */}
            {editingEmail === user.email && (
              <div className="mt-3 pt-3 border-t border-gray-100 flex items-center gap-3">
                <div className="flex-1">
                  <label className="block text-xs font-medium text-gray-600 mb-1">
                    Fecha de vencimiento de suscripción
                    <span className="font-normal text-gray-400 ml-1">(vacío = sin suscripción)</span>
                  </label>
                  <input type="date" value={subEnd} onChange={e => setSubEnd(e.target.value)}
                    min={new Date().toISOString().split('T')[0]}
                    className="text-sm border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:border-green-400 w-48" />
                </div>
                <button onClick={() => saveSubscription(user.email)} disabled={saving}
                  className="px-4 py-1.5 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors mt-4">
                  {saving ? 'Guardando…' : 'Guardar'}
                </button>
                {subEnd && (
                  <button onClick={() => { setSubEnd(''); saveSubscription(user.email); }} disabled={saving}
                    className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-500 text-xs font-medium rounded-lg transition-colors mt-4 border border-red-100">
                    Quitar
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="text-xs text-gray-400 mt-3">
        {search
          ? `${filteredUsers.length} de ${users.length} usuario${users.length !== 1 ? 's' : ''}`
          : `${users.length} usuario${users.length !== 1 ? 's' : ''} registrado${users.length !== 1 ? 's' : ''}`}
      </p>
    </div>
  );
}

// Botón luna/sol para el modo oscuro (el mismo del mapa, store darkMode).
function ThemeToggle() {
  const { darkMode, setDarkMode } = useStore();
  return (
    <button type="button" className="adm-back adm-theme" onClick={() => setDarkMode(!darkMode)}
      aria-label={darkMode ? 'Pasar a modo claro' : 'Pasar a modo oscuro'} aria-pressed={darkMode} title={darkMode ? 'Modo claro' : 'Modo oscuro'}>
      {darkMode
        ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></svg>
        : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></svg>}
    </button>
  );
}

// ─── Visits Tab ───────────────────────────────────────────────────────────────

interface VisitStats {
  total: number;
  today: number;
  last7Days: number;
  last30Days: number;
  daily: Array<{ day: string; count: number }>;
  byCountry: Array<{ country: string; count: number }>;
  byRegion: Array<{ region: string; country: string; count: number }>;
  byCity: Array<{ city: string; country: string; count: number }>;
  geoSource: { gps: number; ip: number };
}

function VisitsTab() {
  const { authToken } = useStore();
  const [stats, setStats] = useState<VisitStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/visits', { headers: { Authorization: `Bearer ${authToken}` } })
      .then(async r => {
        if (!r.ok) { const e = await r.json() as { error?: string }; throw new Error(e.error ?? `Error ${r.status}`); }
        return r.json() as Promise<VisitStats>;
      })
      .then(data => setStats(data))
      .catch(e => setError(e instanceof Error ? e.message : 'Error al cargar visitas'))
      .finally(() => setLoading(false));
  }, [authToken]);

  if (loading) return <p className="text-sm text-gray-400 py-8 text-center">Cargando visitas…</p>;
  if (error) return <p className="text-sm text-red-500 bg-red-50 border border-red-100 rounded-xl px-4 py-3">{error}</p>;
  if (!stats) return null;

  const maxDaily = Math.max(1, ...stats.daily.map(d => d.count));
  const daysDesc = [...stats.daily].reverse();

  return (
    <div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {[
          { label: 'Hoy', value: stats.today },
          { label: 'Últimos 7 días', value: stats.last7Days },
          { label: 'Últimos 30 días', value: stats.last30Days },
          { label: 'Total histórico', value: stats.total },
        ].map(card => (
          <div key={card.label} className="bg-white rounded-xl border border-gray-200 px-4 py-3">
            <div className="text-xl font-semibold text-gray-900">{card.value.toLocaleString('es-GT')}</div>
            <div className="text-xs text-gray-400 mt-0.5">{card.label}</div>
          </div>
        ))}
      </div>

      <CommunityClicksCard />

      <div className="bg-white rounded-xl border border-gray-200 px-4 py-4 mb-6">
        <p className="text-xs font-medium text-gray-700 mb-3">Visitas por día (últimos 30 días, hora de Guatemala)</p>
        {stats.daily.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-6">Todavía no hay visitas registradas</p>
        ) : (
          <>
            <div className="flex items-end gap-[3px] h-32">
              {stats.daily.map(d => (
                <div key={d.day} className="flex-1 flex flex-col items-center justify-end h-full group relative">
                  <div
                    title={`${new Date(d.day + 'T00:00:00').toLocaleDateString('es-GT', { day: 'numeric', month: 'short' })}: ${d.count} visita${d.count !== 1 ? 's' : ''}`}
                    className="w-full bg-green-500 hover:bg-green-600 rounded-t transition-colors min-h-[2px]"
                    style={{ height: `${(d.count / maxDaily) * 100}%` }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-4 max-h-40 overflow-y-auto divide-y divide-gray-100">
              {daysDesc.map(d => (
                <div key={d.day} className="flex items-center justify-between py-1.5 text-xs">
                  <span className="text-gray-500">
                    {new Date(d.day + 'T00:00:00').toLocaleDateString('es-GT', { weekday: 'short', day: 'numeric', month: 'short' })}
                  </span>
                  <span className="font-medium text-gray-900">{d.count.toLocaleString('es-GT')}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-3">
        <div className="bg-white rounded-xl border border-gray-200 px-4 py-4">
          <p className="text-xs font-medium text-gray-700 mb-3">Por país</p>
          {stats.byCountry.length === 0 ? (
            <p className="text-xs text-gray-400 text-center py-4">Sin datos todavía</p>
          ) : (
            <div className="space-y-1.5">
              {stats.byCountry.map(c => (
                <div key={c.country} className="flex items-center justify-between text-xs">
                  <span className="text-gray-600">{countryName(c.country)}</span>
                  <span className="font-medium text-gray-900">{c.count.toLocaleString('es-GT')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="bg-white rounded-xl border border-gray-200 px-4 py-4">
          <p className="text-xs font-medium text-gray-700 mb-3">Por departamento</p>
          {stats.byRegion.length === 0 ? (
            <p className="text-xs text-gray-400 text-center py-4">Sin datos todavía</p>
          ) : (
            <div className="space-y-1.5">
              {stats.byRegion.map(c => (
                <div key={`${c.region}-${c.country}`} className="flex items-center justify-between text-xs">
                  <span className="text-gray-600">{c.region}{c.country && c.country !== 'GT' ? `, ${countryName(c.country)}` : ''}</span>
                  <span className="font-medium text-gray-900">{c.count.toLocaleString('es-GT')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="bg-white rounded-xl border border-gray-200 px-4 py-4">
          <p className="text-xs font-medium text-gray-700 mb-3">Por ciudad</p>
          {stats.byCity.length === 0 ? (
            <p className="text-xs text-gray-400 text-center py-4">Sin datos todavía</p>
          ) : (
            <div className="space-y-1.5">
              {stats.byCity.map(c => (
                <div key={`${c.city}-${c.country}`} className="flex items-center justify-between text-xs">
                  <span className="text-gray-600">{c.city}{c.country ? `, ${countryName(c.country)}` : ''}</span>
                  <span className="font-medium text-gray-900">{c.count.toLocaleString('es-GT')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {(stats.geoSource.gps > 0 || stats.geoSource.ip > 0) && (
        <p className="text-xs text-gray-500 bg-gray-100 rounded-xl px-4 py-3 mb-3">
          De las visitas con ubicación registrada: <strong>{stats.geoSource.gps.toLocaleString('es-GT')}</strong> usaron
          la ubicación real del navegador (el visitante aceptó el permiso — mucho más precisa) y{' '}
          <strong>{stats.geoSource.ip.toLocaleString('es-GT')}</strong> son aproximadas por IP (el visitante no dio
          permiso, o su navegador no lo soporta).
        </p>
      )}

      <p className="text-xs text-gray-400 mt-3">
        Se cuenta cada carga del mapa público (no incluye el panel de admin). El navegador le pide, de forma opcional,
        permiso de ubicación al visitante — si lo acepta, se usa esa ubicación real; si lo rechaza o lo ignora, el mapa
        funciona exactamente igual y se usa una aproximación por IP (Cloudflare) en su lugar. En ningún caso se guardan
        coordenadas exactas, IP, ni ningún otro dato que identifique a quien visita — solo el nombre del país/departamento/
        ciudad ya resuelto. En zonas rurales o con datos móviles, la aproximación por IP puede reflejar la ubicación del
        proveedor de internet en vez de la del usuario exacto. Las visitas de antes del 19 de agosto de 2026 no tienen
        esta información registrada.
      </p>
    </div>
  );
}

// Comunidad de WhatsApp (dic 2026): cuántas veces tocaron un enlace a la
// comunidad (botones de la app, QR, videos, mensajes compartidos). Es un
// clic, no un miembro nuevo: cuántos entraron de verdad lo dice WhatsApp.
const COMMUNITY_SOURCE_LABEL: Record<string, string> = {
  perfil: 'Perfil', actividad: 'Actividad', invitacion: 'Invitación automática', registro: 'Al crear cuenta',
  contacto: 'Contáctanos', compartir: 'Estación compartida', qr: 'Código QR', video: 'Video', enlace: 'Enlace directo',
};
interface CommunityStats { total: number; today: number; last7Days: number; last30Days: number; bySource: { source: string; count: number }[] }

function CommunityClicksCard() {
  const { authToken } = useStore();
  const [stats, setStats] = useState<CommunityStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/community-clicks', { headers: { Authorization: `Bearer ${authToken}` } })
      .then(async r => {
        if (!r.ok) { const e = await r.json().catch(() => ({})) as { error?: string }; throw new Error(e.error ?? `Error ${r.status}`); }
        return r.json() as Promise<CommunityStats>;
      })
      .then(setStats)
      .catch(e => setError(e instanceof Error ? e.message : 'Error'));
  }, [authToken]);
  return (
    <div className="bg-white rounded-xl border border-gray-200 px-4 py-4 mb-6">
      <p className="text-xs font-medium text-gray-700 mb-1">Comunidad de WhatsApp · clics en "Unirme"</p>
      <p className="text-[11px] text-gray-400 mb-3">Cuántas veces abrieron el enlace (no cuántos entraron: eso lo ves en WhatsApp). Sin datos de quién.</p>
      {error ? <p className="text-xs text-gray-400">{error}</p> : !stats ? <p className="text-xs text-gray-400">Cargando…</p> : (
        <>
          <div className="grid grid-cols-4 gap-2 mb-3">
            {[['Hoy', stats.today], ['7 días', stats.last7Days], ['30 días', stats.last30Days], ['Total', stats.total]].map(([l, v]) => (
              <div key={l} className="text-center">
                <div className="text-lg font-semibold text-gray-900">{Number(v).toLocaleString('es-GT')}</div>
                <div className="text-[11px] text-gray-400">{l}</div>
              </div>
            ))}
          </div>
          {stats.bySource.length === 0 ? <p className="text-xs text-gray-400 text-center py-2">Todavía nadie ha tocado el enlace</p> : (
            <div className="space-y-1.5">
              {stats.bySource.map(r => (
                <div key={r.source} className="flex items-center justify-between text-xs">
                  <span className="text-gray-600">{COMMUNITY_SOURCE_LABEL[r.source] ?? r.source}</span>
                  <span className="font-medium text-gray-900">{r.count.toLocaleString('es-GT')}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const regionNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl
  ? new Intl.DisplayNames(['es'], { type: 'region' })
  : null;

function countryName(code: string): string {
  if (!code || code === 'Desconocido') return 'Desconocido';
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

// ─── Main Admin Panel ─────────────────────────────────────────────────────────

export default function AdminPanel() {
  const { currentUser, logoutUser, authToken, loadCurrentUser, isAdminAuthenticated } = useStore();
  const [tab, setTab] = useState<Tab>('stations');
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    loadCurrentUser();
  }, []);

  function handleStationAdded(name: string) {
    setSuccessMsg(`"${name}" guardada correctamente`);
    setTimeout(() => setSuccessMsg(null), 5000);
    setTab('stations');
  }

  // Still loading auth from server (token exists but user data not fetched yet)
  if (authToken && !currentUser) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-green-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-gray-500">Cargando panel…</span>
        </div>
      </div>
    );
  }

  // Access: admin via JWT role OR via legacy admin flag (set on login)
  const hasAdminAccess = currentUser?.role === 'admin' || isAdminAuthenticated;

  if (!hasAdminAccess) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-8 max-w-sm w-full text-center">
          <div className="w-12 h-12 bg-red-50 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg width="22" height="22" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} className="text-red-500">
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z" />
            </svg>
          </div>
          <h2 className="text-base font-semibold text-gray-900 mb-1">Acceso restringido</h2>
          <p className="text-sm text-gray-400 mb-5">Necesitas iniciar sesión con una cuenta de administrador para acceder a este panel.</p>
          <a href="/" className="block w-full py-2.5 bg-green-600 hover:bg-green-700 text-white text-sm font-medium rounded-xl transition-colors">
            Ir al mapa e iniciar sesión
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Barra superior con el mismo estilo que la app (oct 2026) */}
      <header className="adm-top">
        <div className="adm-bar">
          <a href="/" className="adm-back" aria-label="Volver al mapa">
            <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </a>
          <span className="adm-logo" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M13.2 2 5 13.4h6l-1.2 8.6L18 10.6h-6z" /></svg>
          </span>
          <div className="adm-title">
            <b>EV Guatemala <i>Admin</i></b>
            <small>Panel de administración</small>
          </div>
          <div className="adm-user">
            <ThemeToggle />
            <span className="adm-avatar" title={currentUser?.name ?? 'Administrador'}>
              {(currentUser?.name ?? 'A').trim().charAt(0).toUpperCase()}
            </span>
            <button type="button" onClick={logoutUser} className="adm-out">Salir</button>
          </div>
        </div>

        <nav className="adm-tabs" aria-label="Secciones del panel">
          {([
            { id: 'stations', label: 'Estaciones', icon: 'M17.657 16.657 13.414 20.9a1.998 1.998 0 0 1-2.827 0l-4.244-4.243a8 8 0 1 1 11.314 0z' },
            { id: 'add', label: 'Agregar', icon: 'M12 4v16m8-8H4' },
            { id: 'pending', label: 'Pendientes', icon: 'M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z' },
            { id: 'reports', label: 'Reportes', icon: 'M3 3v1.5M3 21v-6m0 0 2.77-.693a9 9 0 0 1 6.208.682l.108.054a9 9 0 0 0 6.086.71l3.114-.732a48.524 48.524 0 0 1-.005-10.499l-3.11.732a9 9 0 0 1-6.085-.711l-.108-.054a9 9 0 0 0-6.208-.682L3 4.5M3 15V4.5' },
            { id: 'users', label: 'Usuarios', icon: 'M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z' },
            { id: 'identity', label: 'Identidad', icon: 'M15 9h3.75M15 12h3.75M15 15h3.75M4.5 19.5h15a2.25 2.25 0 0 0 2.25-2.25V6.75A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25v10.5A2.25 2.25 0 0 0 4.5 19.5Zm6-10.125a1.875 1.875 0 1 1-3.75 0 1.875 1.875 0 0 1 3.75 0Zm1.294 6.336a6.721 6.721 0 0 1-3.17.789 6.721 6.721 0 0 1-3.168-.789 3.376 3.376 0 0 1 6.338 0Z' },
            { id: 'visits', label: 'Visitas', icon: 'M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z' },
            { id: 'vehicles', label: 'Vehículos', icon: 'M8.25 18.75a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 0 1-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 0 0-3.213-9.193 2.056 2.056 0 0 0-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 0 0-10.026 0 1.106 1.106 0 0 0-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12' },
          ] as const).map(t => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)} className="adm-tab" aria-pressed={tab === t.id}>
              <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d={t.icon} />
              </svg>
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Contenido */}
      <div className="adm-page">
        {successMsg && (
          <div className="mb-4 text-xs text-green-700 bg-green-50 border border-green-100 rounded-xl px-4 py-3 flex items-center gap-2">
            <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
            </svg>
            {successMsg}
          </div>
        )}

        {tab === 'stations' && <StationsTab />}

        {tab === 'add' && (
          <div>
            <h2 className="text-sm font-semibold text-gray-900 mb-1">Nueva estación de carga</h2>
            <p className="text-xs text-gray-400 mb-5">Se guarda en Notion y aparece en el mapa para todos los usuarios</p>
            <AddStationForm onSuccess={handleStationAdded} />
          </div>
        )}

        {tab === 'pending' && (
          <div>
            <h2 className="text-sm font-semibold text-gray-900 mb-1">Propuestas pendientes</h2>
            <p className="text-xs text-gray-400 mb-5">Revisa y aprueba o rechaza las estaciones propuestas por usuarios</p>
            <PendingTab />
          </div>
        )}

        {tab === 'reports' && (
          <div>
            <h2 className="text-sm font-semibold text-gray-900 mb-1">Reportes de usuarios</h2>
            <p className="text-xs text-gray-400 mb-5">Lo que contestaron en "¿Cómo encontraste el punto de carga?". Investiga, elige el estado y márcalos como revisados. En "En falla" e "Historial" queda todo registrado.</p>
            <ReportsTab />
          </div>
        )}

        {tab === 'users' && (
          <div>
            <h2 className="text-sm font-semibold text-gray-900 mb-1">Usuarios registrados</h2>
            <p className="text-xs text-gray-400 mb-5">Gestiona las cuentas y suscripciones de los usuarios</p>
            <UsersTab />
          </div>
        )}

        {tab === 'identity' && (
          <div>
            <h2 className="text-sm font-semibold text-gray-900 mb-1">Verificación de identidad</h2>
            <p className="text-xs text-gray-400 mb-5">Conductores que quieren pedir un cargador en casa (DPI, selfie con DPI y carro con placa)</p>
            <IdentityTab />
          </div>
        )}

        {tab === 'visits' && (
          <div>
            <h2 className="text-sm font-semibold text-gray-900 mb-1">Visitas</h2>
            <p className="text-xs text-gray-400 mb-5">Cuántas veces se ha abierto el mapa</p>
            <VisitsTab />
          </div>
        )}

        {tab === 'vehicles' && (
          <div>
            <h2 className="text-sm font-semibold text-gray-900 mb-1">Vehículos</h2>
            <p className="text-xs text-gray-400 mb-5">Propuestas de usuarios y catálogo de autos (fotos solo propias o con permiso)</p>
            <VehiclesTab />
          </div>
        )}
      </div>
    </div>
  );
}
