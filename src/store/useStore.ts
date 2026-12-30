import { DEFAULT_CAR_COLOR, isCarColor } from '../data/vehicleAvatars';
import { create } from 'zustand';
import { chargerStations } from '../data/chargers';
import { fetchGTStations, findClosestLocal, ocmToLocalStatus, ocmConnTypeName } from '../utils/ocm';
import type { ChargerStation, ChargerStatus, Connector, ConnectorType, ChargerLevel, Vehicle, RatingInfo, StationType, StationKind, MyStation } from '../types';
import { stationKind } from '../utils/stationKind';
import { getAllRatings } from '../utils/reviewsApi';
import { vehicles as baseVehicles } from '../data/vehicles';
import type { IdentityStatus } from '../utils/identityApi';
import { chargeVia } from '../utils/compat';
import { workingConnectors } from '../utils/connectors';
import type { TripPlan, TripRoute } from '../utils/tripPlanner';

// Cuenta con sesión. identityStatus: verificación de identidad (DPI + placa),
// requisito para pedir un cargador en casa (oct 2026).
export interface CurrentUser {
  email: string;
  name: string;
  phone?: string;
  role: 'admin' | 'user';
  subscriptionEnd?: string;
  identityStatus?: IdentityStatus;
  identityPlate?: string;
  identityNote?: string;
}

async function fetchDynamicStations(): Promise<ChargerStation[] | null> {
  // Fuente principal: D1 (/api/stations). Si falla, degrada al endpoint
  // legado de Notion y, en última instancia, el caller usa la semilla estática.
  // Se manda el token si existe para que el Worker, si quien pregunta es
  // admin, incluya createdByName/createdByEmail (dato oculto al resto).
  const token = localStorage.getItem('ev_auth_token');
  const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
  for (const endpoint of ['/api/stations', '/api/stations/dynamic']) {
    try {
      const res = await fetch(endpoint, { headers });
      if (!res.ok) continue;
      return await res.json() as ChargerStation[];
    } catch {
      continue;
    }
  }
  return null;
}

const STORAGE_KEY = 'ev_gt_status_overrides';
const SAVED_KEY = 'ev_gt_saved_stations';

function loadSaved(): string[] {
  try {
    const raw = localStorage.getItem(SAVED_KEY);
    const ids = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
// "Mi auto" (oct 2026): el id del vehículo elegido se recuerda en el teléfono
// y, si hay cuenta, también en el servidor (users.vehicle_id).
const VEHICLE_KEY = 'ev_gt_vehicle';
function loadVehicleId(): string | null {
  try { return localStorage.getItem(VEHICLE_KEY); } catch { return null; }
}
function storeVehicleId(id: string | null) {
  try { if (id) localStorage.setItem(VEHICLE_KEY, id); else localStorage.removeItem(VEHICLE_KEY); } catch { /* sin almacenamiento */ }
}
// "Mis adaptadores" (oct 2026): conectores de ESTACIÓN que el conductor puede
// usar con adaptadores propios (ej. GB/T → CCS2). Igual que "Mi auto": en el
// teléfono y, con cuenta, también en users.my_adapters.
const MY_ADAPTERS_KEY = 'ev_gt_my_adapters';
const ALL_CONNECTORS: ConnectorType[] = ['CCS2', 'CCS1', 'CHAdeMO', 'Type2', 'J1772', 'GBT'];
function cleanConnectorList(v: unknown): ConnectorType[] {
  if (!Array.isArray(v)) return [];
  return Array.from(new Set(v.filter((x): x is ConnectorType => ALL_CONNECTORS.includes(x as ConnectorType))));
}
function loadMyAdapters(): ConnectorType[] {
  try { return cleanConnectorList(JSON.parse(localStorage.getItem(MY_ADAPTERS_KEY) || '[]')); } catch { return []; }
}
// Interruptor "Filtrar por mi auto" (oct 2026): el auto y los adaptadores
// quedan guardados en el perfil; este interruptor solo decide si el mapa
// filtra con ellos. Se recuerda en el teléfono (encendido por defecto).
const VEHICLE_FILTER_KEY = 'ev_gt_vehicle_filter';
function loadVehicleFilter(): boolean {
  try { return localStorage.getItem(VEHICLE_FILTER_KEY) !== '0'; } catch { return true; }
}
function storeVehicleFilter(on: boolean) {
  try { localStorage.setItem(VEHICLE_FILTER_KEY, on ? '1' : '0'); } catch { /* sin almacenamiento */ }
}
function storeMyAdapters(list: ConnectorType[]) {
  try {
    if (list.length) localStorage.setItem(MY_ADAPTERS_KEY, JSON.stringify(list));
    else localStorage.removeItem(MY_ADAPTERS_KEY);
  } catch { /* sin almacenamiento */ }
}
// Color y nombre del auto (dic 2026): personalizan el avatar 3D. Igual que
// "Mi auto": en el teléfono y, con cuenta, en users.car_color / car_name.
const CAR_COLOR_KEY = 'ev_gt_car_color';
const CAR_NAME_KEY = 'ev_gt_car_name';
function loadCarColor(): string {
  try {
    const hex = localStorage.getItem(CAR_COLOR_KEY);
    return isCarColor(hex) ? hex : DEFAULT_CAR_COLOR;
  } catch { return DEFAULT_CAR_COLOR; }
}
function loadCarName(): string {
  try { return (localStorage.getItem(CAR_NAME_KEY) ?? '').slice(0, 20); } catch { return ''; }
}
type AccountUser = CurrentUser & { vehicleId?: string | null; savedIds?: string[]; myAdapters?: string[]; carColor?: string | null; carName?: string | null };
let carNameTimer: ReturnType<typeof setTimeout> | undefined;

const CUSTOM_KEY = 'ev_gt_custom_stations';

function loadOverrides(): Record<string, ChargerStatus> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveOverrides(overrides: Record<string, ChargerStatus>) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
}

function loadCustomStations(): ChargerStation[] {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveCustomStations(stations: ChargerStation[]) {
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(stations));
}

function applyOverrides(
  stations: ChargerStation[],
  overrides: Record<string, ChargerStatus>,
): ChargerStation[] {
  return stations.map((s) =>
    overrides[s.id] ? { ...s, status: overrides[s.id] } : s,
  );
}

export interface Filters {
  status: ChargerStatus | 'all';
  connectorTypes: ConnectorType[];
  level: ChargerLevel | 'all';
  stationType: StationKind | 'all';
  /** "Filtrar por mi auto": encendido + auto con conectores confirmados =
   *  el mapa muestra solo donde ese auto carga (ver vehicleFilterActive). */
  vehicleFilter: boolean;
}

/** El filtro por auto aplica solo si está encendido y la ficha del auto tiene
 *  conectores confirmados. Mientras aplica, "Tipo de conector" no se usa: el
 *  auto y los adaptadores ya dicen qué conectores sirven. */
export function vehicleFilterActive(filters: Filters, vehicle: Vehicle | null): boolean {
  return filters.vehicleFilter && !!vehicle?.compatible_connectors?.length;
}

/** Ruta del planificador dibujada en el mapa: línea + paradas numeradas. */
export interface TripView {
  line: [number, number][];
  from: { lat: number; lng: number };
  to: { lat: number; lng: number; name: string };
  stops: { lat: number; lng: number; stationId: string }[];
  seq: number;
}

/** "Seguir mi viaje": ruta y plan vigentes mientras el usuario maneja. Si
 *  actualiza su batería o recalcula, se reemplaza por lo que falta del camino. */
export interface TripFollow {
  route: TripRoute;
  plan: TripPlan;
  to: { lat: number; lng: number; name: string };
  /** Cambia en cada reemplazo (para reiniciar avisos de la barra). */
  seq: number;
}

export type ThemeMode = 'auto' | 'light' | 'dark';

interface AppState {
  // Stations
  stations: ChargerStation[];
  statusOverrides: Record<string, ChargerStatus>;
  setStationStatus: (id: string, status: ChargerStatus) => void;

  // Custom stations (legacy localStorage-only)
  customStations: ChargerStation[];
  addCustomStation: (station: ChargerStation) => void;

  // Dynamic stations from Notion (source of truth once loaded; shared across all users)
  dynamicStations: ChargerStation[];
  dynamicLoaded: boolean;
  addDynamicStation: (station: ChargerStation) => void;
  loadDynamicStations: () => Promise<void>;

  // Filters
  filters: Filters;
  setFilters: (filters: Partial<Filters>) => void;

  // Computed filtered stations
  filteredStations: ChargerStation[];

  // Catálogo de vehículos: lista base (src/data/vehicles.ts) + lo que el
  // admin agregó, corrigió u ocultó en D1 (GET /api/vehicles).
  vehicleCatalog: Vehicle[];
  loadVehicles: () => Promise<void>;

  // Vehicle selector
  selectedVehicle: Vehicle | null;
  myAdapters: ConnectorType[];
  setMyAdapters: (list: ConnectorType[]) => void;
  setSelectedVehicle: (vehicle: Vehicle | null) => void;
  /** Avatar 3D: color de pintura y nombre que el usuario le pone a su auto. */
  carColor: string;
  setCarColor: (hex: string) => void;
  carName: string;
  /** true si la cuenta guarda color y nombre (con sesión y la base al día). */
  carInAccount: boolean;
  setCarName: (name: string) => void;
  /** Pide a MobileShell abrir una hoja (p. ej. el botón de enchufe del mapa
   *  sin auto elegido abre "Filtros"). MobileShell la abre y la limpia. */
  sheetRequest: 'filters' | 'community' | null;
  setSheetRequest: (sheet: 'filters' | 'community' | null) => void;

  // Map / sidebar interaction
  selectedStationId: string | null;
  setSelectedStationId: (id: string | null) => void;
  /** "Ver en el mapa": marca la estación y pide al mapa acercarse a ella.
   *  `seq` cambia en cada pedido para que repetir el mismo vuelva a centrar. */
  mapFocus: { id: string; seq: number } | null;
  /** Cada aumento hace que el auto del mapa lance sus ondas ("aquí estoy"). */
  carPulse: number;
  pulseMyCar: () => void;
  focusStationOnMap: (id: string) => void;

  /** Planificador de viaje (dic 2026): ruta y paradas dibujadas en el mapa.
   *  `seq` cambia en cada plan nuevo para que el mapa la encuadre. */
  tripView: TripView | null;
  setTripView: (view: Omit<TripView, 'seq'> | null) => void;
  /** Pide a MobileShell abrir el planificador (botón del mapa). */
  tripOpenSeq: number;
  openTripPlanner: () => void;
  tripFollow: TripFollow | null;
  setTripFollow: (f: Omit<TripFollow, 'seq'> | null) => void;

  // User geolocation
  userLocation: { lat: number; lng: number } | null;
  setUserLocation: (loc: { lat: number; lng: number } | null) => void;
  /** Modo ruta (oct 2026): sigue la ubicación en vivo y avisa al pasar cerca
   *  de una estación. Solo en este dispositivo; la ubicación no se envía. */
  routeMode: boolean;
  setRouteMode: (on: boolean) => void;
  /** Modo ruta: true mientras el mapa sigue al usuario. Se pausa si mueve el
   *  mapa con el dedo o abre una estación; vuelve solo o con "Centrar". */
  routeFollow: boolean;
  setRouteFollow: (on: boolean) => void;
  routeRadiusKm: number;
  setRouteRadiusKm: (km: number) => void;

  // Dirección hacia donde va/mira el usuario (grados desde el norte, 0–360).
  // Viene del GPS en movimiento o de la brújula del teléfono. Solo vive en
  // el teléfono: no se manda a ningún lado.
  userHeading: number | null;
  setUserHeading: (deg: number | null) => void;
  // Modo ruta: el mapa gira con la dirección del usuario (true) o queda con
  // el norte arriba (false). Se recuerda en este teléfono.
  headingUp: boolean;
  setHeadingUp: (on: boolean) => void;
  // Apariencia: 'auto' (por defecto) sigue la configuración del teléfono y
  // cambia sola; 'light'/'dark' la fijan. Se recuerda en este teléfono
  // (localStorage.ev_theme_mode); index.html la aplica antes de pintar.
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  // Botón del mapa y del panel: automático → lo contrario al teléfono → lo
  // igual al teléfono fijo → automático. Así el primer toque siempre se nota.
  cycleThemeMode: () => void;
  // Lo que se ve ahora mismo.
  darkMode: boolean;

  // Sidebar visibility (mobile)
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;

  // Live status monitoring
  lastStatusCheck: Date | null;
  statusCheckLoading: boolean;
  statusCheckError: string | null;
  refreshStatus: () => Promise<void>;

  // Scan modal
  scanModalOpen: boolean;
  setScanModalOpen: (open: boolean) => void;

  // Add station modal
  addStationModalOpen: boolean;
  setAddStationModalOpen: (open: boolean) => void;
  /** Tipo con el que abre el formulario (el botón "Aportar" puede pedir
   *  directamente "Mi cargador en casa" = residencial). */
  addStationInitialType: StationType;
  openAddStation: (type?: StationType) => void;

  // Estaciones guardadas (favoritas) — solo en este navegador por ahora
  savedIds: string[];
  toggleSaved: (id: string) => void;

  // Admin flag — mirrors JWT role==='admin', set by login/register/loadCurrentUser
  isAdminAuthenticated: boolean;

  // User auth (JWT system)
  currentUser: AccountUser | null;
  /** Une "Mi auto" y "Guardadas" del teléfono con los de la cuenta al iniciar sesión. */
  syncAccountPrefs: (user: AccountUser) => void;
  authToken: string | null;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  /** Pestaña con la que abre la ventana de cuenta (registro o ingreso). */
  authStartTab: 'login' | 'register';
  openAuth: (tab: 'login' | 'register') => void;
  /** Invitación a crear cuenta según el momento (oct 2026, ver JoinSheet). */
  joinPrompt: JoinContext | null;
  setJoinPrompt: (ctx: JoinContext | null) => void;
  /** Lo que el visitante quería aportar antes de registrarse; se retoma solo
   *  apenas inicia sesión (MobileShell). */
  pendingAddType: StationType | null;
  setPendingAddType: (t: StationType | null) => void;
  loginUser: (email: string, password: string) => Promise<void>;
  registerUser: (email: string, password: string, name: string, phone: string, acceptedTerms: boolean) => Promise<void>;
  logoutUser: () => void;
  loadCurrentUser: () => Promise<void>;
  profileModalOpen: boolean;
  setProfileModalOpen: (open: boolean) => void;
  updateProfile: (name: string, phone: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;

  // Contact admin (public, no login required)
  contactAdminModalOpen: boolean;
  setContactAdminModalOpen: (open: boolean) => void;

  // Ratings (loaded from Worker API)
  ratings: Record<string, RatingInfo>;
  loadRatings: () => Promise<void>;

  // Mis estaciones (dueños): lista propia y estado publicado al instante
  myStations: MyStation[] | null;
  loadMyStations: () => Promise<void>;
  publishStationStatus: (id: string, status: ChargerStatus, note?: string) => Promise<void>;
  /** Admin: estado + nota + conectores en falla; deja revisados los reportes. */
  reviewStationStatus: (id: string, status: ChargerStatus, note: string, faults: object) => Promise<void>;
}

function computeFiltered(
  stations: ChargerStation[],
  filters: Filters,
  selectedVehicle: Vehicle | null,
  myAdapters: ConnectorType[],
): ChargerStation[] {
  return stations.filter((s) => {
    // "Ya no existe": solo el admin la recibe (para restaurarla); nunca va al mapa.
    if (s.status === 'gone') return false;
    if (filters.status !== 'all' && s.status !== filters.status) return false;
    if (filters.stationType !== 'all' && stationKind(s) !== filters.stationType) return false;
    if (filters.level !== 'all') {
      if (!workingConnectors(s).some((c) => c.level === filters.level)) return false;
    }
    if (vehicleFilterActive(filters, selectedVehicle)) {
      // Cuentan el conector del auto, el adaptador que presta la estación y los
      // adaptadores propios del conductor. "Tipo de conector" no se suma aquí:
      // antes recortaba lo que el auto + adaptador ya permitían (oct 2026).
      return chargeVia(s, selectedVehicle, myAdapters) !== null;
    }
    // Sin filtro por auto (apagado, sin auto, o ficha sin conectores
    // confirmados): filtro manual por tipo de conector. Un adaptador prestado
    // por la estación cuenta como conector disponible.
    const stationTypes = [...workingConnectors(s).map((c) => c.type), ...(s.adapters ?? [])];
    if (filters.connectorTypes.length > 0) {
      if (!filters.connectorTypes.some((t) => stationTypes.includes(t))) return false;
    }
    return true;
  });
}

const initialOverrides = loadOverrides();
const initialCustom = loadCustomStations();
const allInitial = applyOverrides([...chargerStations, ...initialCustom], initialOverrides);

function buildAllStations(
  overrides: Record<string, ChargerStatus>,
  custom: ChargerStation[],
  dynamic: ChargerStation[],
  dynamicLoaded: boolean,
): ChargerStation[] {
  // La API (D1) es la fuente de verdad: una vez que respondió, la semilla
  // estática no aporta nada. Antes se agregaban las de la semilla que NO
  // venían en la API, y así una estación eliminada (approval_status=
  // 'rejected') seguía en el mapa para siempre (visto 13 oct 2026 con
  // mix-mc-mixco). Antes de la primera respuesta se muestra la semilla para
  // que el mapa no salga vacío.
  const staticFallback = dynamicLoaded ? [] : chargerStations;
  return applyOverrides([...staticFallback, ...custom, ...dynamic], overrides);
}
const initialFilters: Filters = { status: 'all', connectorTypes: [], level: 'all', stationType: 'all', vehicleFilter: loadVehicleFilter() };

// Marca este navegador como "del admin" para el contador de visitas. A
// diferencia de ev_admin_auth, NO se borra al cerrar sesión: así las visitas
// de Rafa en sus dispositivos no se cuentan aunque luego entre sin sesión.
// Guarda "Mi auto" / "Guardadas" en la cuenta, sin bloquear la pantalla. Si
// falla (sin conexión o sin la migración), quedan igual en el teléfono.
function pushPrefs(token: string | null, body: { vehicleId?: string | null; savedIds?: string[]; myAdapters?: string[]; carColor?: string; carName?: string }) {
  if (!token) return;
  fetch('/api/auth/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    keepalive: true, // que llegue aunque se cierre la página justo después
  }).catch(() => {});
}

export type JoinContext = 'save' | 'aportar' | 'browse';

// Distancia de aviso del modo ruta elegida por el usuario (1, 2 o 5 km).
export const ROUTE_RADII = [1, 2, 5];
function loadRouteRadius(): number {
  try {
    const v = Number(localStorage.getItem('ev_route_radius'));
    if (ROUTE_RADII.includes(v)) return v;
  } catch { /* sin almacenamiento */ }
  return 2;
}

const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)');

function loadThemeMode(): ThemeMode {
  try {
    const v = localStorage.getItem('ev_theme_mode');
    if (v === 'light' || v === 'dark') return v;
  } catch { /* sin almacenamiento */ }
  return 'auto';
}

function isDark(mode: ThemeMode): boolean {
  return mode === 'auto' ? !!systemDark?.matches : mode === 'dark';
}

// Solo cambia lo que se ve; no guarda nada.
function applyTheme(dark: boolean) {
  const root = document.documentElement;
  if (dark) root.dataset.theme = 'dark'; else delete root.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : '#f2f2f7');
}

function loadHeadingUp(): boolean {
  try { return localStorage.getItem('ev_heading_up') !== '0'; } catch { return true; }
}

function markNoCountDevice() {
  try { localStorage.setItem('ev_no_count', '1'); } catch { /* sin almacenamiento: no pasa nada */ }
}

function sqlNow(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

// Un estado recién guardado se refleja de inmediato en este dispositivo (la
// lista del servidor puede tardar hasta un minuto por su caché). Un estado
// viejo guardado solo en este navegador ya no debe taparlo.
function showStatusNow(id: string, patch: Partial<ChargerStation> & { status: ChargerStatus; statusUpdatedAt: string }) {
  const st = useStore.getState();
  const overrides = { ...st.statusOverrides };
  delete overrides[id];
  saveOverrides(overrides);
  const base = st.stations.find((x) => x.id === id);
  const dynamic = st.dynamicStations.some((d) => d.id === id)
    ? st.dynamicStations.map((d) => (d.id === id ? { ...d, ...patch } : d))
    : base ? [...st.dynamicStations, { ...base, ...patch }] : st.dynamicStations;
  const stations = buildAllStations(overrides, st.customStations, dynamic, st.dynamicLoaded);
  useStore.setState({
    statusOverrides: overrides,
    dynamicStations: dynamic,
    stations,
    filteredStations: computeFiltered(stations, st.filters, st.selectedVehicle, st.myAdapters),
    myStations: st.myStations?.map((m) => (m.id === id
      ? { ...m, status: patch.status, statusNote: patch.statusNote ?? null, statusUpdatedAt: patch.statusUpdatedAt, statusByOwner: !!patch.statusByOwner }
      : m)) ?? null,
  });
}

export const useStore = create<AppState>((set, get) => ({
  stations: allInitial,
  statusOverrides: initialOverrides,

  setStationStatus: (id, status) => {
    const overrides = { ...get().statusOverrides, [id]: status };
    saveOverrides(overrides);
    const stations = buildAllStations(overrides, get().customStations, get().dynamicStations, get().dynamicLoaded);
    const filteredStations = computeFiltered(stations, get().filters, get().selectedVehicle, get().myAdapters);
    set({ statusOverrides: overrides, stations, filteredStations });
  },

  customStations: initialCustom,
  addCustomStation: (station) => {
    const custom = [...get().customStations, station];
    saveCustomStations(custom);
    const stations = buildAllStations(get().statusOverrides, custom, get().dynamicStations, get().dynamicLoaded);
    const filteredStations = computeFiltered(stations, get().filters, get().selectedVehicle, get().myAdapters);
    set({ customStations: custom, stations, filteredStations });
  },

  dynamicStations: [],
  dynamicLoaded: false,
  addDynamicStation: (station) => {
    const dynamic = [...get().dynamicStations.filter(d => d.id !== station.id), station];
    const stations = buildAllStations(get().statusOverrides, get().customStations, dynamic, get().dynamicLoaded);
    const filteredStations = computeFiltered(stations, get().filters, get().selectedVehicle, get().myAdapters);
    set({ dynamicStations: dynamic, stations, filteredStations });
  },
  loadDynamicStations: async () => {
    const dynamic = await fetchDynamicStations();
    if (dynamic === null) return; // fetch failed — keep showing the static fallback
    const stations = buildAllStations(get().statusOverrides, get().customStations, dynamic, true);
    const filteredStations = computeFiltered(stations, get().filters, get().selectedVehicle, get().myAdapters);
    set({ dynamicStations: dynamic, dynamicLoaded: true, stations, filteredStations });
  },

  filters: initialFilters,
  setFilters: (partial) => {
    const filters = { ...get().filters, ...partial };
    if (partial.vehicleFilter !== undefined) storeVehicleFilter(partial.vehicleFilter);
    const filteredStations = computeFiltered(get().stations, filters, get().selectedVehicle, get().myAdapters);
    set({ filters, filteredStations });
  },

  filteredStations: computeFiltered(allInitial, initialFilters, null, []),

  vehicleCatalog: baseVehicles,
  loadVehicles: async () => {
    try {
      const res = await fetch('/api/vehicles');
      if (!res.ok) return;
      const rows = await res.json() as (Vehicle & { status?: string })[];
      if (!Array.isArray(rows)) return;
      const byId = new Map(baseVehicles.map((v) => [v.id, v]));
      for (const r of rows) {
        if (r.status === 'hidden') { byId.delete(r.id); continue; }
        const { status: _status, ...v } = r;
        void _status;
        byId.set(v.id, v);
      }
      const catalog = Array.from(byId.values())
        .sort((a, b) => a.brand.localeCompare(b.brand) || a.model.localeCompare(b.model));
      set({ vehicleCatalog: catalog });
      // El auto guardado puede ser uno agregado desde el panel (solo en D1), o
      // uno de la lista base que el admin corrigió: se compara el objeto, no
      // el id, para tomar siempre la ficha actualizada (antes un S07 corregido
      // a Tipo 2 seguía filtrando con el GB/T de la lista base, 24 oct 2026).
      const wanted = get().currentUser?.vehicleId ?? loadVehicleId();
      if (wanted) {
        const v = catalog.find((x) => x.id === wanted);
        if (v && v !== get().selectedVehicle) set({ selectedVehicle: v, filteredStations: computeFiltered(get().stations, get().filters, v, get().myAdapters) });
      }
    } catch {
      // sin API (desarrollo local con vite) se queda la lista base
    }
  },

  selectedVehicle: baseVehicles.find((v) => v.id === loadVehicleId()) ?? null,
  setSelectedVehicle: (vehicle) => {
    // Elegir un auto enciende el filtro: es lo que el conductor espera ver.
    const filters = vehicle ? { ...get().filters, vehicleFilter: true } : get().filters;
    if (vehicle) storeVehicleFilter(true);
    const filteredStations = computeFiltered(get().stations, filters, vehicle, get().myAdapters);
    set({ selectedVehicle: vehicle, filters, filteredStations });
    storeVehicleId(vehicle?.id ?? null);
    if (get().currentUser) pushPrefs(get().authToken, { vehicleId: vehicle?.id ?? null });
  },

  carColor: loadCarColor(),
  setCarColor: (hex) => {
    try { localStorage.setItem(CAR_COLOR_KEY, hex); } catch { /* sin almacenamiento */ }
    set({ carColor: hex });
    if (get().currentUser) pushPrefs(get().authToken, { carColor: hex });
  },
  carName: loadCarName(),
  carInAccount: false,
  setCarName: (name) => {
    const clean = name.slice(0, 20);
    try { localStorage.setItem(CAR_NAME_KEY, clean); } catch { /* sin almacenamiento */ }
    set({ carName: clean });
    // Se escribe letra por letra: se guarda en la cuenta al hacer una pausa.
    clearTimeout(carNameTimer);
    if (get().currentUser) carNameTimer = setTimeout(() => pushPrefs(get().authToken, { carName: clean }), 600);
  },

  sheetRequest: null,
  setSheetRequest: (sheet) => set({ sheetRequest: sheet }),

  myAdapters: loadMyAdapters(),
  setMyAdapters: (list) => {
    const clean = cleanConnectorList(list);
    set({ myAdapters: clean, filteredStations: computeFiltered(get().stations, get().filters, get().selectedVehicle, clean) });
    storeMyAdapters(clean);
    if (get().currentUser) pushPrefs(get().authToken, { myAdapters: clean });
  },

  selectedStationId: null,
  setSelectedStationId: (id) => set({ selectedStationId: id }),
  mapFocus: null,
  carPulse: 0,
  pulseMyCar: () => set({ carPulse: get().carPulse + 1 }),
  focusStationOnMap: (id) => set({ selectedStationId: id, mapFocus: { id, seq: (get().mapFocus?.seq ?? 0) + 1 } }),

  tripView: null,
  setTripView: (view) => set({ tripView: view ? { ...view, seq: (get().tripView?.seq ?? 0) + 1 } : null }),
  tripOpenSeq: 0,
  openTripPlanner: () => set({ tripOpenSeq: get().tripOpenSeq + 1 }),
  tripFollow: null,
  setTripFollow: (f) => set({ tripFollow: f ? { ...f, seq: (get().tripFollow?.seq ?? 0) + 1 } : null }),

  userLocation: null,
  setUserLocation: (loc) => set({ userLocation: loc }),
  routeMode: false,
  // Apagar el modo ruta también termina "Seguir mi viaje" (necesita la ubicación en vivo).
  setRouteMode: (on) => set({ routeMode: on, routeFollow: true, ...(on ? {} : { tripFollow: null }) }),
  routeFollow: true,
  setRouteFollow: (on) => set({ routeFollow: on }),
  userHeading: null,
  setUserHeading: (deg) => set({ userHeading: deg }),
  headingUp: loadHeadingUp(),
  setHeadingUp: (on) => {
    try { localStorage.setItem('ev_heading_up', on ? '1' : '0'); } catch { /* sin almacenamiento */ }
    set({ headingUp: on });
  },
  themeMode: loadThemeMode(),
  setThemeMode: (mode) => {
    try { localStorage.setItem('ev_theme_mode', mode); } catch { /* sin almacenamiento */ }
    const dark = isDark(mode);
    applyTheme(dark);
    set({ themeMode: mode, darkMode: dark });
  },
  darkMode: isDark(loadThemeMode()),
  cycleThemeMode: () => {
    const { themeMode, setThemeMode } = get();
    const [same, other]: ThemeMode[] = isDark('auto') ? ['dark', 'light'] : ['light', 'dark'];
    setThemeMode(themeMode === 'auto' ? other : themeMode === other ? same : 'auto');
  },
  routeRadiusKm: loadRouteRadius(),
  setRouteRadiusKm: (km) => {
    try { localStorage.setItem('ev_route_radius', String(km)); } catch { /* sin almacenamiento */ }
    set({ routeRadiusKm: km });
  },

  sidebarOpen: typeof window !== 'undefined' && window.innerWidth >= 1024,
  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  lastStatusCheck: null,
  statusCheckLoading: false,
  statusCheckError: null,

  refreshStatus: async () => {
    if (get().statusCheckLoading) return;
    set({ statusCheckLoading: true, statusCheckError: null });
    try {
      const ocmData = await fetchGTStations();
      const allStations = buildAllStations(get().statusOverrides, get().customStations, get().dynamicStations, get().dynamicLoaded);
      const newOverrides = { ...get().statusOverrides };

      let matched = 0;
      for (const ocm of ocmData) {
        const local = findClosestLocal(
          ocm.AddressInfo.Latitude,
          ocm.AddressInfo.Longitude,
          allStations,
        );
        if (local) {
          newOverrides[local.id] = ocmToLocalStatus(ocm);
          matched++;
        }
      }

      saveOverrides(newOverrides);
      const stations = buildAllStations(newOverrides, get().customStations, get().dynamicStations, get().dynamicLoaded);
      const filteredStations = computeFiltered(stations, get().filters, get().selectedVehicle, get().myAdapters);
      set({
        statusOverrides: newOverrides,
        stations,
        filteredStations,
        lastStatusCheck: new Date(),
        statusCheckLoading: false,
        statusCheckError: matched === 0 ? 'Sin datos en tiempo real para este momento.' : null,
      });
    } catch (e) {
      const msg = e instanceof Error && e.message === 'NO_API_KEY'
        ? 'Falta API key de OpenChargeMap.'
        : 'Error de conexión con OpenChargeMap.';
      set({ statusCheckLoading: false, statusCheckError: msg });
    }
  },

  scanModalOpen: false,
  setScanModalOpen: (open) => set({ scanModalOpen: open }),

  addStationModalOpen: false,
  setAddStationModalOpen: (open) => set({ addStationModalOpen: open }),
  addStationInitialType: 'public',
  openAddStation: (type = 'public') => set({ addStationInitialType: type, addStationModalOpen: true }),

  savedIds: loadSaved(),
  toggleSaved: (id) => {
    const cur = get().savedIds;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(next)); } catch { /* almacenamiento bloqueado */ }
    set({ savedIds: next });
    if (get().currentUser) pushPrefs(get().authToken, { savedIds: next });
  },

  syncAccountPrefs: (user) => {
    const token = get().authToken;
    // Guardadas: se suman las del teléfono y las de la cuenta (no se pierde nada).
    const server = user.savedIds ?? [];
    const merged = Array.from(new Set([...server, ...get().savedIds]));
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(merged)); } catch { /* */ }
    set({ savedIds: merged });
    if (merged.length !== server.length) pushPrefs(token, { savedIds: merged });
    // Mi auto: manda el de la cuenta; si la cuenta no tiene, se sube el del teléfono.
    if (user.vehicleId) {
      const v = get().vehicleCatalog.find((x) => x.id === user.vehicleId);
      storeVehicleId(user.vehicleId);
      if (v && v !== get().selectedVehicle) {
        set({ selectedVehicle: v, filteredStations: computeFiltered(get().stations, get().filters, v, get().myAdapters) });
      }
    } else if (get().selectedVehicle) {
      pushPrefs(token, { vehicleId: get().selectedVehicle!.id });
    }
    // Mis adaptadores: se suman los del teléfono y los de la cuenta.
    const serverAdapters = cleanConnectorList(user.myAdapters);
    const adapters = Array.from(new Set([...serverAdapters, ...get().myAdapters]));
    if (adapters.length !== get().myAdapters.length) {
      storeMyAdapters(adapters);
      set({ myAdapters: adapters, filteredStations: computeFiltered(get().stations, get().filters, get().selectedVehicle, adapters) });
    }
    if (adapters.length !== serverAdapters.length) pushPrefs(token, { myAdapters: adapters });
    // Color y nombre del auto: manda la cuenta; si aún no tiene, sube lo local.
    // (undefined = la base todavía no tiene las columnas.)
    const inAccount = user.carColor !== undefined;
    set({ carInAccount: inAccount });
    if (!inAccount) return;
    if (user.carColor || user.carName) {
      const color = isCarColor(user.carColor) ? user.carColor : DEFAULT_CAR_COLOR;
      const name = user.carName ?? '';
      try { localStorage.setItem(CAR_COLOR_KEY, color); localStorage.setItem(CAR_NAME_KEY, name); } catch { /* sin almacenamiento */ }
      set({ carColor: color, carName: name });
    } else if (get().carColor !== DEFAULT_CAR_COLOR || get().carName) {
      pushPrefs(token, { carColor: get().carColor, carName: get().carName });
    }
  },

  isAdminAuthenticated: localStorage.getItem('ev_admin_auth') === '1',

  currentUser: null,
  authToken: localStorage.getItem('ev_auth_token'),
  authModalOpen: false,
  setAuthModalOpen: (open) => set(open ? { authModalOpen: true } : { authModalOpen: false, authStartTab: 'login' }),
  authStartTab: 'login',
  openAuth: (tab) => set({ authModalOpen: true, authStartTab: tab, joinPrompt: null }),
  joinPrompt: null,
  setJoinPrompt: (ctx) => set({ joinPrompt: ctx }),
  pendingAddType: null,
  setPendingAddType: (t) => set({ pendingAddType: t }),

  loginUser: async (email, password) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json() as { token?: string; user?: AccountUser; error?: string };
    if (!res.ok || !data.token || !data.user) throw new Error(data.error ?? 'Error al iniciar sesión');
    localStorage.setItem('ev_auth_token', data.token);
    if (data.user.role === 'admin') {
      localStorage.setItem('ev_admin_auth', '1');
      markNoCountDevice();
      set({ isAdminAuthenticated: true });
    }
    set({ authToken: data.token, currentUser: data.user });
    get().syncAccountPrefs(data.user);
    // Vuelve a pedir las estaciones con el token ya guardado: si es admin,
    // la respuesta ahora trae quién dio de alta cada una.
    if (data.user.role === 'admin') await get().loadDynamicStations();
  },

  registerUser: async (email, password, name, phone, acceptedTerms) => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, name, phone, acceptedTerms }),
    });
    const data = await res.json() as { token?: string; user?: AccountUser; error?: string };
    if (!res.ok || !data.token || !data.user) throw new Error(data.error ?? 'Error al registrarse');
    localStorage.setItem('ev_auth_token', data.token);
    if (data.user.role === 'admin') {
      localStorage.setItem('ev_admin_auth', '1');
      markNoCountDevice();
      set({ isAdminAuthenticated: true });
    }
    set({ authToken: data.token, currentUser: data.user });
    get().syncAccountPrefs(data.user);
    // Recién creada la cuenta: invitar a la comunidad de WhatsApp (una vez por
    // dispositivo; MobileShell decide). Si venía a aportar una estación, se
    // abre el alta y no se interrumpe con la invitación.
    if (!get().pendingAddType) set({ sheetRequest: 'community' });
  },

  logoutUser: () => {
    localStorage.removeItem('ev_auth_token');
    localStorage.removeItem('ev_admin_auth');
    set({ authToken: null, currentUser: null, isAdminAuthenticated: false, myStations: null, carInAccount: false });
  },

  loadCurrentUser: async () => {
    const token = localStorage.getItem('ev_auth_token');
    if (!token) return;
    try {
      const res = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) { localStorage.removeItem('ev_auth_token'); set({ authToken: null, currentUser: null }); return; }
      const user = await res.json() as AccountUser;
      if (user.role === 'admin') {
        localStorage.setItem('ev_admin_auth', '1');
        markNoCountDevice();
        set({ isAdminAuthenticated: true });
      }
      set({ currentUser: user, authToken: token });
      get().syncAccountPrefs(user);
    } catch { /* silently fail */ }
  },

  profileModalOpen: false,
  setProfileModalOpen: (open) => set({ profileModalOpen: open }),

  updateProfile: async (name, phone) => {
    const token = get().authToken;
    if (!token) throw new Error('No autenticado');
    const res = await fetch('/api/auth/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name, phone }),
    });
    const data = await res.json() as AccountUser & { error?: string };
    if (!res.ok) throw new Error(data.error ?? 'Error al actualizar el perfil');
    set({ currentUser: data });
  },

  changePassword: async (currentPassword, newPassword) => {
    const token = get().authToken;
    if (!token) throw new Error('No autenticado');
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = await res.json() as { ok?: boolean; error?: string };
    if (!res.ok) throw new Error(data.error ?? 'Error al cambiar la contraseña');
  },

  contactAdminModalOpen: false,
  setContactAdminModalOpen: (open) => set({ contactAdminModalOpen: open }),


  myStations: null,
  loadMyStations: async () => {
    const token = get().authToken;
    if (!token) { set({ myStations: null }); return; }
    try {
      const res = await fetch('/api/my-stations', { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return;
      const data = await res.json() as MyStation[];
      if (Array.isArray(data)) set({ myStations: data });
    } catch { /* sin conexión: se intenta de nuevo al volver a Perfil */ }
  },
  publishStationStatus: async (id, status, note = '') => {
    const token = get().authToken;
    if (!token) throw new Error('Debes iniciar sesión');
    const res = await fetch(`/api/stations/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status, note }),
    });
    const data = await res.json().catch(() => ({})) as { error?: string; statusNote?: string | null };
    if (!res.ok) throw new Error(data.error ?? 'No se pudo guardar el estado');
    const mine = get().myStations?.some((m) => m.id === id) ?? false;
    showStatusNow(id, {
      status, statusNote: data.statusNote ?? undefined, statusUpdatedAt: sqlNow(), statusByOwner: mine || undefined,
      statusByAdmin: !mine || undefined,
    });
  },
  reviewStationStatus: async (id, status, note, faults) => {
    const token = get().authToken;
    if (!token) throw new Error('Debes iniciar sesión');
    const res = await fetch(`/api/stations/${encodeURIComponent(id)}/reports/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status, note, ...faults }),
    });
    const data = await res.json().catch(() => ({})) as { error?: string; statusNote?: string | null; connectors?: Connector[] };
    if (!res.ok) throw new Error(data.error ?? 'No se pudo guardar el estado');
    const now = sqlNow();
    showStatusNow(id, {
      status, statusNote: data.statusNote ?? undefined, statusUpdatedAt: now, statusByOwner: undefined, statusByAdmin: true,
      openReports: 0,
      ...(data.connectors ? { connectors: data.connectors } : {}),
      ...(status === 'active' ? { lastConfirmedAt: now } : {}),
    });
  },
  ratings: {},
  loadRatings: async () => {
    try {
      const data = await getAllRatings();
      set({ ratings: data });
    } catch {
      // silently fail when Worker isn't running (e.g. local dev with vite only)
    }
  },
}));

// Helper to build a ChargerStation from an OCM station (used in ScanModal)
export function ocmStationToLocal(ocm: import('../utils/ocm').OCMStation): ChargerStation {
  const connections = (ocm.Connections ?? []).filter((c) => c.ConnectionType);
  const connectors = connections.slice(0, 4).map((c) => ({
    type: ocmConnTypeName(c) as ConnectorType,
    power_kw: c.PowerKW ?? 7.4,
    level: ((c.PowerKW ?? 0) > 22 ? 'DC' : 'L2') as ChargerLevel,
  }));

  return {
    id: `ocm-${ocm.ID}`,
    name: ocm.AddressInfo.Title,
    address: [ocm.AddressInfo.AddressLine1, ocm.AddressInfo.Town]
      .filter(Boolean)
      .join(', '),
    zone: ocm.AddressInfo.Town ?? 'Guatemala',
    lat: ocm.AddressInfo.Latitude,
    lng: ocm.AddressInfo.Longitude,
    status: ocmToLocalStatus(ocm),
    connectors: connectors.length > 0
      ? connectors
      : [{ type: 'Type2', power_kw: 7.4, level: 'L2' }],
    network: ocm.OperatorInfo?.Title ?? 'Desconocido',
    access: 'public',
  };
}

// Si el color o el nombre del auto cambian en otra pestaña (p. ej. el perfil
// con el panel de admin abierto al lado), se actualizan aquí sin recargar.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === CAR_COLOR_KEY) useStore.setState({ carColor: loadCarColor() });
    else if (e.key === CAR_NAME_KEY) useStore.setState({ carName: loadCarName() });
  });
}

// En 'auto' la app cambia en cuanto cambia el teléfono. Se revisa también al
// volver a la app, por si el cambio ocurrió con ella en segundo plano.
function followSystemTheme() {
  const { themeMode, darkMode } = useStore.getState();
  if (themeMode !== 'auto' || darkMode === isDark('auto')) return;
  applyTheme(!darkMode);
  useStore.setState({ darkMode: !darkMode });
}
systemDark?.addEventListener?.('change', followSystemTheme);
document.addEventListener('visibilitychange', () => { if (!document.hidden) followSystemTheme(); });
