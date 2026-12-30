import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useStore, vehicleFilterActive, type ThemeMode } from '../../store/useStore';
import type { ChargerStation, StationType } from '../../types';
import { getMyContributionStationIds } from '../../utils/myContributions';
import FiltersPanel from './FiltersPanel';
import TripPlanner from './TripPlanner';
import StationScreen from './StationScreen';
import StationCard from './StationCard';
import { RouteAlertCard, RouteModeBar } from './RouteMode';
import { startTripFollow, useRouteMode } from './routeEngine';
import { TripFollowBar } from './TripFollow';
import { CommunityPromo, CommunitySheetContent, HostPromo, HostSheetContent, JoinSheetContent } from './Growth';
import { countAppOpen, markCommunityOffered, shouldOfferCommunity, type CommunitySource } from '../../config/community';
import IdentityVerifyModal from '../IdentityVerifyModal';
import VerifiedBadge from '../VerifiedBadge';
import { MyStationsSection, StaleStatusSheetContent } from './MyStations';
import { CarGarage } from './CarAvatar';
import { VerifyMyCar } from './VerifyCar';
import { avatarFor } from '../../data/vehicleAvatars';
import { findStaleStation } from './ownerStatus';
import {
  Icon, STATUS_LABEL, TYPE_COLOR, TYPE_LABEL,
  connectorName, connectorTypes, distanceKm, distanceLabel, formatKw, googleMapsUrl, maxKw, stationType,
} from './shared';
import './mobile.css';

const EVMap = lazy(() => import('../Map'));

type Tab = 'map' | 'activity' | 'saved' | 'profile';
const IDENTITY_LABEL = { none: 'Sin verificar', pending: 'En revisión', verified: 'Identidad revisada', rejected: 'No aprobada' } as const;
const BACK_LABEL: Record<Tab, string> = { map: 'Mapa', activity: 'Actividad', saved: 'Guardadas', profile: 'Perfil' };

// Computadora (>= 1024 px): barra superior + lista fija a la izquierda + mapa
// (opción "A · Barra superior" elegida por Rafa, oct 2026). Celular: barra
// inferior flotante. Misma lógica y mismas pantallas en ambos.
const wideQuery = window.matchMedia('(min-width: 1024px)');
function useIsWide() {
  return useSyncExternalStore(
    (cb) => { wideQuery.addEventListener('change', cb); return () => wideQuery.removeEventListener('change', cb); },
    () => wideQuery.matches,
  );
}

// Navegación de la app (oct 2026). En celular: barra inferior con 4 pestañas y
// botón central "Aportar", Mapa/Lista arriba, tarjeta flotante al tocar un pin
// y ficha completa. En computadora: barra superior con las mismas secciones,
// lista siempre visible a la izquierda (donde también se abre la ficha) y el
// mapa a la derecha. El acomodo lo hace mobile.css; aquí solo cambia que en
// computadora tocar un pin abre la ficha directo (no hay tarjeta flotante).
const THEME_OPTIONS: { mode: ThemeMode; label: string }[] = [
  { mode: 'auto', label: 'Automático' },
  { mode: 'light', label: 'Claro' },
  { mode: 'dark', label: 'Oscuro' },
];

function AppearancePicker() {
  const { themeMode, setThemeMode } = useStore();
  return (
    <>
      <div className="m-sect">Apariencia</div>
      <div className="ev-seg m-theme" role="group" aria-label="Apariencia">
        {THEME_OPTIONS.map((o) => (
          <button key={o.mode} type="button" aria-pressed={themeMode === o.mode} onClick={() => setThemeMode(o.mode)}>{o.label}</button>
        ))}
      </div>
      <p className="m-note" style={{ margin: '6px 4px 0' }}>
        {themeMode === 'auto' ? 'Cambia sola entre claro y oscuro, igual que tu teléfono.' : 'Se queda así hasta que elijas otra opción.'}
      </p>
    </>
  );
}

export default function MobileShell() {
  const {
    stations, filteredStations, filters, setFilters, selectedVehicle, myAdapters,
    selectedStationId, setSelectedStationId, userLocation, ratings, savedIds,
    currentUser, isAdminAuthenticated, setAuthModalOpen, openAddStation,
    setProfileModalOpen, setContactAdminModalOpen, setScanModalOpen, logoutUser,
    joinPrompt, setJoinPrompt, openAuth, pendingAddType, setPendingAddType,
    myStations, loadMyStations, focusStationOnMap,
  } = useStore();

  const [tab, setTab] = useState<Tab>('map');
  const [mode, setMode] = useState<'map' | 'list'>('map');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailFrom, setDetailFrom] = useState<string>('Mapa');
  const [sheet, setSheet] = useState<'none' | 'aportar' | 'filters' | 'host' | 'community'>('none');
  const [communitySource, setCommunitySource] = useState<CommunitySource>('invitacion');
  // Hojas pedidas desde fuera (p. ej. el botón de enchufe del mapa).
  useEffect(() => useStore.subscribe((st) => {
    if (!st.sheetRequest) return;
    const req = st.sheetRequest;
    st.setSheetRequest(null);
    if (req === 'community') {
      // Invitación a la comunidad de WhatsApp: una sola vez por dispositivo.
      if (!shouldOfferCommunity()) return;
      markCommunityOffered();
      setCommunitySource('registro');
    }
    setSheet(req);
  }), []);
  // La invitación a crear cuenta (JoinSheet) se muestra cuando algo la pide
  // (guardar, aportar sin cuenta, 3.ª ficha) y tiene prioridad sobre las demás.
  // Recordatorio al dueño: "¿Tu cargador ya está activo?" si lleva 2+ semanas
  // en mantenimiento/fuera de servicio. Una vez por visita.
  const [staleDismissed, setStaleDismissed] = useState(() => {
    try { return sessionStorage.getItem('ev_stale_prompt') === '1'; } catch { return false; }
  });
  const staleStation = currentUser && !staleDismissed ? findStaleStation(myStations) : null;
  const activeSheet = joinPrompt && !currentUser ? 'join' : sheet === 'none' && staleStation ? 'stale' : sheet;
  function dismissStale() {
    setStaleDismissed(true);
    try { sessionStorage.setItem('ev_stale_prompt', '1'); } catch { /* sin almacenamiento */ }
  }
  // Computadora: lista de la izquierda plegable (se recuerda en este equipo).
  const [sideHidden, setSideHiddenState] = useState(() => {
    try { return localStorage.getItem('ev_side_hidden') === '1'; } catch { return false; }
  });
  function setSideHidden(hidden: boolean) {
    setSideHiddenState(hidden);
    try { localStorage.setItem('ev_side_hidden', hidden ? '1' : '0'); } catch { /* sin almacenamiento */ }
  }
  const [query, setQuery] = useState('');
  const [showIdentity, setShowIdentity] = useState(false);
  // Planificador de viaje (dic 2026). Se monta la primera vez que se abre y
  // queda montado: al volver de "Ver ruta en el mapa" el plan sigue ahí.
  const [tripOpen, setTripOpen] = useState(false);
  const [tripMounted, setTripMounted] = useState(false);
  const tripView = useStore((s) => s.tripView);
  const tripFollow = useStore((s) => s.tripFollow);
  const routeMode = useStore((s) => s.routeMode);
  // El botón del mapa pide abrirlo (openTripPlanner sube tripOpenSeq).
  useEffect(() => useStore.subscribe((st, prev) => {
    if (st.tripOpenSeq === prev.tripOpenSeq) return;
    setDetailId(null);
    setTab('map');
    setMode('map');
    setTripMounted(true);
    setTripOpen(true);
  }), []);

  const isWide = useIsWide();
  const [routeAlert, dismissRouteAlert] = useRouteMode();
  const byId = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);
  // En computadora, la estación elegida en el mapa se muestra directo en la
  // ficha del panel izquierdo (sin tarjeta flotante intermedia).
  const shownDetailId = detailId ?? (isWide && tab === 'map' ? selectedStationId : null);
  const detailStation = shownDetailId ? byId.get(shownDetailId) ?? null : null;
  const backLabel = isWide && tab === 'map' && !detailId ? (tripOpen ? 'Viaje' : 'Estaciones') : detailFrom;
  // Con la lista plegada, una ficha (tocar un pin) u otra pestaña la vuelven a
  // mostrar mientras estén abiertas; al cerrarlas, se pliega otra vez.
  const sideFolded = isWide && sideHidden && !shownDetailId && !tripOpen && tab === 'map';
  // Leaflet no se entera solo de que su caja cambió de ancho: al terminar la
  // animación se le avisa como si la ventana hubiera cambiado de tamaño.
  useEffect(() => {
    if (!isWide) return;
    const t = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 380);
    return () => window.clearTimeout(t);
  }, [isWide, sideFolded]);
  const peekStation = selectedStationId ? byId.get(selectedStationId) ?? null : null;
  const isAdmin = isAdminAuthenticated || currentUser?.role === 'admin';

  function openDetail(id: string) {
    maybeInviteAfterBrowsing(!!currentUser, setJoinPrompt);
    setDetailFrom(tripOpen ? 'Viaje' : tab === 'map' ? (mode === 'list' ? 'Lista' : 'Mapa') : BACK_LABEL[tab]);
    setDetailId(id);
    // En computadora el mapa queda visible: marcar y centrar la estación.
    if (isWide) setSelectedStationId(id);
  }
  // "Ver en el mapa": desde la ficha o cualquier lista, vuelve al mapa y lo
  // acerca a la estación (en celular queda con su tarjeta flotante abajo).
  function showOnMap(id: string) {
    setDetailId(null);
    setTab('map');
    setMode('map');
    focusStationOnMap(id);
  }
  // Enlace directo /?estacion=<id>: abre el mapa en esa estación. Se espera a
  // que llegue de la API (la semilla puede no tenerla) y se quita de la
  // dirección para que recargar no vuelva a saltar ahí.
  useEffect(() => {
    let linkedId = new URLSearchParams(window.location.search).get('estacion');
    if (!linkedId) return;
    const tryOpen = () => {
      if (!linkedId || !useStore.getState().stations.some((s) => s.id === linkedId)) return;
      const id = linkedId;
      linkedId = null;
      unsub();
      const url = new URL(window.location.href);
      url.searchParams.delete('estacion');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      setDetailId(null);
      setTab('map');
      setMode('map');
      useStore.getState().focusStationOnMap(id);
    };
    const unsub = useStore.subscribe(tryOpen);
    const t = window.setTimeout(tryOpen, 0);
    return () => { unsub(); window.clearTimeout(t); };
  }, []);
  function closeDetail() {
    setDetailId(null);
    if (isWide) setSelectedStationId(null);
  }
  function goTab(next: Tab) {
    if (next === 'profile' && currentUser) void loadMyStations();
    setTripOpen(false);
    setDetailId(null);
    if (isWide) setSelectedStationId(null);
    setTab(next);
  }
  function changeMode(next: 'map' | 'list') {
    setMode(next);
    if (next === 'list') setSelectedStationId(null);
  }
  function startAdd(type: StationType) {
    setSheet('none');
    if (!currentUser) {
      // Se recuerda lo que quería aportar y se retoma apenas cree su cuenta.
      setPendingAddType(type);
      setJoinPrompt('aportar');
      return;
    }
    openAddStation(type);
  }

  // Apenas inicia sesión, retoma lo que quería aportar.
  useEffect(() => {
    if (currentUser && pendingAddType) {
      openAddStation(pendingAddType);
      setPendingAddType(null);
    }
  }, [currentUser, pendingAddType, openAddStation, setPendingAddType]);
  // Mis estaciones: se cargan al iniciar sesión (y al abrir Perfil).
  const userEmail = currentUser?.email;
  useEffect(() => {
    if (userEmail) void loadMyStations();
  }, [userEmail, loadMyStations]);
  // Invitación única a la comunidad de WhatsApp para todos (con o sin
  // cuenta): desde la 2.ª vez que se abre la app en este dispositivo, a los
  // 8 s y solo si la persona no está en medio de algo (ficha, hoja o
  // ventana abierta). Si está ocupada, se intenta en la próxima visita.
  const busyRef = useRef(false);
  const busy = activeSheet !== 'none' || !!shownDetailId;
  useEffect(() => { busyRef.current = busy; }, [busy]);
  useEffect(() => {
    if (countAppOpen() < 2 || !shouldOfferCommunity()) return;
    try { if (localStorage.getItem('ev_no_count') === '1') return; } catch { return; }
    const t = window.setTimeout(() => {
      const st = useStore.getState();
      const modalOpen = st.authModalOpen || st.addStationModalOpen || st.profileModalOpen || st.contactAdminModalOpen || st.scanModalOpen;
      if (busyRef.current || modalOpen || !shouldOfferCommunity()) return;
      markCommunityOffered();
      setCommunitySource('invitacion');
      setSheet('community');
    }, 8000);
    return () => window.clearTimeout(t);
  }, []);
  function closeSheet() {
    if (activeSheet === 'stale') dismissStale();
    setSheet('none');
    if (joinPrompt) setJoinPrompt(null);
  }

  // Filtros rápidos (chips). Los avanzados (conector, nivel, vehículo) viven
  // en la hoja "Filtros", que reutiliza FilterBar y VehicleSelector.
  // El filtro por auto (auto + adaptadores) cuenta como uno solo, y mientras
  // está activo "Tipo de conector" no se usa, así que tampoco cuenta.
  const byVehicle = vehicleFilterActive(filters, selectedVehicle);
  const advancedCount =
    (byVehicle ? 1 : filters.connectorTypes.length) +
    (filters.level !== 'all' ? 1 : 0) +
    (filters.status !== 'all' && filters.status !== 'active' ? 1 : 0);
  // Sin filtro rápido por estado (oct 2026, a pedido de Rafa): no se conoce el
  // estado real de cada cargador en tiempo real, así que la app no ofrece
  // "Activas" ni cuenta "activas"; el verde/naranja/azul de los chips es el tipo.
  const allPressed = filters.stationType === 'all';

  const chipButtons = (
    <>
      <button type="button" className="m-chip m-glass" aria-pressed={allPressed}
        onClick={() => setFilters({ status: 'all', stationType: 'all' })}>Todas</button>
      <button type="button" className="m-chip m-glass" aria-pressed={filters.stationType === 'public'}
        onClick={() => setFilters({ stationType: filters.stationType === 'public' ? 'all' : 'public' })}>
        <i style={{ background: '#22c55e' }} />Públicas
      </button>
      <button type="button" className="m-chip m-glass" aria-pressed={filters.stationType === 'semi-public'}
        onClick={() => setFilters({ stationType: filters.stationType === 'semi-public' ? 'all' : 'semi-public' })}>
        <i style={{ background: '#f97316' }} />Semi-públicas
      </button>
      <button type="button" className="m-chip m-glass" aria-pressed={filters.stationType === 'residential'}
        onClick={() => setFilters({ stationType: filters.stationType === 'residential' ? 'all' : 'residential' })}>
        <i style={{ background: '#3b82f6' }} />Residenciales
      </button>
      <button type="button" className="m-chip m-glass m-chip-filters" aria-pressed={advancedCount > 0} aria-label="Filtros" onClick={() => setSheet('filters')}>
        {Icon.sliders}<span className="m-chip-label">Filtros</span>{advancedCount > 0 && <span className="n">{advancedCount}</span>}
      </button>
    </>
  );

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return filteredStations
      .filter((s) => !q || [s.name, s.zone, s.address, s.network].some((f) => (f ?? '').toLowerCase().includes(q)))
      .map((s) => ({ s, km: distanceKm(s, userLocation) }))
      .sort((a, b) => (a.km !== null && b.km !== null ? a.km - b.km : a.s.name.localeCompare(b.s.name)));
  }, [filteredStations, query, userLocation]);

  return (
    <div
      className="m-shell"
      data-mode={mode}
      data-side={sideFolded ? 'hidden' : 'shown'}
      // Pantalla de manejo: modo ruta en el mapa del celular (ver mobile.css).
      data-drive={routeMode && !isWide && tab === 'map' && mode === 'map' ? '' : undefined}
    >
      {/* Aviso del modo ruta: "Ver" vuelve al mapa con la estación marcada */}
      <RouteAlertCard
        alert={tripOpen ? null : routeAlert}
        onDismiss={dismissRouteAlert}
        onOpen={(id) => { goTab('map'); changeMode('map'); setSelectedStationId(id); }}
      />
      {/* ---------- Pestaña Mapa ---------- */}
      <section className={`m-view m-view-map${tab === 'map' ? ' on' : ''}${tab === 'map' && detailStation ? ' pushed' : ''}`} aria-hidden={tab !== 'map'}>
        <div className="m-mapwrap">
          <Suspense fallback={<div className="m-empty-line" style={{ paddingTop: '45vh' }}>Cargando mapa…</div>}>
            <EVMap variant="mobile" />
          </Suspense>
        </div>

        <div className="m-list m-scroll">
          <div className="m-listtop">
            <label className="m-search">
              {Icon.search}
              <input
                id="m-search"
                type="search"
                placeholder="Buscar por nombre, zona o red"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="m-chips-inline">{chipButtons}</div>
          </div>
          <div className="m-listbody">
            <div className="m-lhead">
              <span>{listed.length} {listed.length === 1 ? 'estación' : 'estaciones'} · {userLocation ? 'por cercanía' : 'por nombre'}</span>
            </div>
            {listed.map(({ s, km }) => (
              <StationCard key={s.id} station={s} km={km} rating={ratings[s.id]} onOpen={openDetail} onShowOnMap={showOnMap} selected={s.id === selectedStationId} />
            ))}
            {listed.length === 0 && <div className="m-empty-line">No hay estaciones con estos filtros.</div>}
          </div>
        </div>

        <div className="m-topfade" />
        {/* Franja sólida detrás de la hora/batería del celular (ver .m-statusbar) */}
        <div className="m-statusbar" aria-hidden="true" />
        <div className="m-topbar">
          <div className="m-brand m-glass"><i>{Icon.bolt}</i>EV Guatemala</div>
          <button
            type="button"
            className="m-count m-glass"
            onClick={() => changeMode('list')}
          >
            <span><b>{stations.length}</b> estaciones</span>{Icon.chevR}
          </button>
        </div>
        <div className="m-mode m-glass" data-v={mode} role="group" aria-label="Vista">
          <button type="button" aria-pressed={mode === 'map'} onClick={() => changeMode('map')}>{Icon.map}Mapa</button>
          <button type="button" aria-pressed={mode === 'list'} onClick={() => changeMode('list')}>{Icon.list}Lista</button>
        </div>
        <div className="m-chips">{chipButtons}</div>

        <Peek
          station={mode === 'map' ? peekStation : null}
          onOpen={openDetail}
        />
        {tripFollow ? (
          <TripFollowBar onOpenPlan={() => setTripOpen(true)} onOpenStation={(id) => openDetail(id)} />
        ) : <RouteModeBar />}
        {tripView && !tripOpen && !tripFollow && (
          <div className="m-tripbar m-glass" role="status">
            <span className="m-tripbar-ic">{Icon.nav}</span>
            <span className="m-tripbar-txt"><small>Viaje planeado</small><b>{tripView.to.name}</b></span>
            <button type="button" className="m-tripbar-open" onClick={() => setTripOpen(true)}>Ver plan</button>
            <button type="button" className="m-tripbar-x" aria-label="Quitar la ruta del mapa" onClick={() => useStore.getState().setTripView(null)}>×</button>
          </div>
        )}
      </section>

      {/* ---------- Pestaña Actividad ---------- */}
      <section className={`m-view${tab === 'activity' ? ' on' : ''}${tab === 'activity' && detailStation ? ' pushed' : ''}`} aria-hidden={tab !== 'activity'}>
        {tab === 'activity' && <ActivityTab onAportar={() => setSheet('aportar')} onHost={() => setSheet('host')} onOpen={openDetail} />}
      </section>

      {/* ---------- Pestaña Guardadas ---------- */}
      <section className={`m-view${tab === 'saved' ? ' on' : ''}${tab === 'saved' && detailStation ? ' pushed' : ''}`} aria-hidden={tab !== 'saved'}>
        <div className="m-screen m-scroll">
          <div className="m-lt">Guardadas</div>
          <p className="m-sub">{currentUser ? 'Sincronizadas con tu cuenta, en todos tus dispositivos' : 'Tus estaciones de siempre, a un toque'}</p>
          {savedIds.map((id) => byId.get(id)).filter((s): s is ChargerStation => !!s).map((s) => (
            <StationCard key={s.id} station={s} km={distanceKm(s, userLocation)} rating={ratings[s.id]} onOpen={openDetail} onShowOnMap={showOnMap} />
          ))}
          {savedIds.filter((id) => byId.has(id)).length === 0 && (
            <div className="m-empty">
              <div className="art">{Icon.star}</div>
              <b>Nada guardado todavía</b>
              <p>Abre una estación y toca la estrella para tenerla aquí.</p>
            </div>
          )}
        </div>
      </section>

      {/* ---------- Pestaña Perfil ---------- */}
      <section className={`m-view${tab === 'profile' ? ' on' : ''}${tab === 'profile' && detailStation ? ' pushed' : ''}`} aria-hidden={tab !== 'profile'}>
        <div className="m-screen m-scroll">
          <div className="m-lt">Perfil</div>
          <p className="m-sub">{currentUser ? 'Tu cuenta' : 'Ingresa para aportar al mapa'}</p>
          {currentUser ? (
            <>
              <div className="m-me">
                <div className="m-avatar">{currentUser.name.charAt(0).toUpperCase()}</div>
                <div>
                  <b>
                    {currentUser.name}
                    {currentUser.identityStatus === 'verified' && <VerifiedBadge size={16} className="m-vbadge" />}
                  </b>
                  <small>{currentUser.email}</small>
                </div>
              </div>
              <div className="m-sect">Datos</div>
              <div className="m-glist">
                <div className="r">Nombre<span>{currentUser.name}</span></div>
                <div className="r">Teléfono<span>{currentUser.phone || 'Sin registrar'}</span></div>
                <div className="r">Correo<span>{currentUser.email}</span></div>
                <button type="button" className="r accent" onClick={() => setProfileModalOpen(true)}>Editar perfil</button>
              </div>
              <div className="m-sect">Verificación de identidad</div>
              <div className="m-glist">
                <button type="button" className="r" onClick={() => setShowIdentity(true)}>
                  {IDENTITY_LABEL[currentUser.identityStatus ?? 'none']}
                  <span className={currentUser.identityStatus === 'verified' ? 'm-vp-approved' : undefined}>
                    {currentUser.identityStatus === 'verified'
                      ? `✓ ${currentUser.identityPlate ?? 'Revisada'}`
                      : currentUser.identityStatus === 'pending' ? 'Ver estado ›' : 'Verificar ›'}
                  </span>
                </button>
              </div>
              <p className="m-note" style={{ margin: '6px 4px 0' }}>Necesaria para pedir un cargador en casa. Tu DPI solo lo ve el administrador.</p>
              <MyStationsSection />
            </>
          ) : (
            <button type="button" className="m-cta" onClick={() => setAuthModalOpen(true)}>
              <span className="ic">{Icon.user}</span>
              <span><b>Ingresar o crear cuenta</b><small>Para proponer estaciones, confirmar y dejar reseñas</small></span>
              <span className="go">{Icon.chevR}</span>
            </button>
          )}
          <div className="m-sect">Mi auto</div>
          {avatarFor(selectedVehicle) ? (
            <CarGarage onChange={() => setSheet('filters')} />
          ) : (
            <button type="button" className="m-cta m-myauto" onClick={() => setSheet('filters')}>
              <span className="ic">{Icon.car}</span>
              {selectedVehicle ? (
                <span><b>{selectedVehicle.brand} {selectedVehicle.model}</b><small>{currentUser ? 'Guardado en tu cuenta · ' : ''}{myAdapters.length ? `Con adaptador: ${myAdapters.map(connectorName).join(', ')}` : 'El mapa te muestra dónde puede cargar'}</small></span>
              ) : (
                <span><b>Elige tu auto</b><small>Y el mapa te muestra solo dónde puede cargar</small></span>
              )}
              <span className="go">{selectedVehicle ? 'Cambiar' : Icon.chevR}</span>
            </button>
          )}
          <VerifyMyCar />
          <AppearancePicker />
          <div className="m-sect">Comunidad</div>
          <CommunityPromo source="perfil" />
          <HostPromo onOpen={() => setSheet('host')} />
          {isAdmin && (
            <>
              <div className="m-sect">Administración</div>
              <div className="m-glist">
                <a className="r" href="/admin">Panel de administrador<span>›</span></a>
                <button type="button" className="r" onClick={() => setScanModalOpen(true)}>Explorar red de cargadores<span>›</span></button>
              </div>
            </>
          )}
          <div className="m-sect">Ayuda</div>
          <div className="m-glist">
            <button type="button" className="r" onClick={() => setContactAdminModalOpen(true)}>Contáctanos<span>›</span></button>
            <a className="r" href="/terminos.html" target="_blank" rel="noopener noreferrer">Términos de uso<span>›</span></a>
            <a className="r" href="/privacidad.html" target="_blank" rel="noopener noreferrer">Política de privacidad<span>›</span></a>
          </div>
          {currentUser && (
            <>
              <div className="m-sect">&nbsp;</div>
              <div className="m-glist">
                <button type="button" className="r danger" onClick={logoutUser}>Cerrar sesión</button>
              </div>
            </>
          )}
        </div>
      </section>

      {/* ---------- Planificador de viaje ---------- */}
      <div className={`m-detail m-scroll m-tripwrap${tripOpen ? ' on' : ''}`} aria-hidden={!tripOpen}>
        {tripMounted && (
          <TripPlanner
            onBack={() => setTripOpen(false)}
            onOpenStation={(id) => openDetail(id)}
            onShowRoute={() => {
              if (!isWide) { setTripOpen(false); setSelectedStationId(null); }
              const t = useStore.getState().tripView;
              if (useStore.getState().tripFollow) useStore.getState().setRouteFollow(false);
              if (t) useStore.getState().setTripView({ line: t.line, from: t.from, to: t.to, stops: t.stops });
            }}
            onStartFollow={(route, plan, to) => {
              startTripFollow(route, plan, to);
              setTripOpen(false);
              setSelectedStationId(null);
            }}
          />
        )}
      </div>

      {/* ---------- Ficha completa ---------- */}
      <div className={`m-detail m-scroll${detailStation ? ' on' : ''}`} aria-hidden={!detailStation}>
        {detailStation && (
          <StationScreen key={detailStation.id} station={detailStation} backLabel={backLabel} onBack={closeDetail} onShowOnMap={showOnMap} />
        )}
      </div>

      {/* ---------- Barra superior (solo computadora) ---------- */}
      <header className="m-dtop">
        <button
          type="button"
          className="m-dside"
          aria-label={sideFolded ? 'Mostrar la lista' : 'Ocultar la lista y ver más mapa'}
          aria-pressed={!sideFolded}
          title={sideFolded ? 'Mostrar la lista' : 'Ocultar la lista'}
          onClick={() => {
            if (sideFolded) { setSideHidden(false); return; }
            // Ocultar: también cierra la ficha o la pestaña que estuviera abierta.
            setSideHidden(true);
            if (shownDetailId) closeDetail();
            if (tab !== 'map') goTab('map');
          }}
        >
          {sideFolded
            ? <svg viewBox="0 0 24 24"><path d="m6 7 5 5-5 5M13 7l5 5-5 5" /></svg>
            : <svg viewBox="0 0 24 24"><path d="m18 7-5 5 5 5M11 7l-5 5 5 5" /></svg>}
        </button>
        <div className="m-brand"><i>{Icon.bolt}</i>EV Guatemala</div>
        <nav className="m-dnav" role="tablist" aria-label="Secciones">
          <button type="button" role="tab" aria-selected={tab === 'map'} onClick={() => goTab('map')}>{Icon.map}Mapa</button>
          <button type="button" role="tab" aria-selected={tab === 'activity'} onClick={() => goTab('activity')}>{Icon.activity}Actividad</button>
          <button type="button" role="tab" aria-selected={tab === 'saved'} onClick={() => goTab('saved')}>{Icon.star}Guardadas</button>
        </nav>
        <div className="m-dright">
          <button type="button" className="m-dbtn" onClick={() => setContactAdminModalOpen(true)}>Contáctanos</button>
          <button type="button" className="m-dbtn go" onClick={() => setSheet('aportar')}>{Icon.plus}Aportar</button>
          <button
            type="button"
            className={`m-davatar${tab === 'profile' ? ' on' : ''}`}
            aria-label="Mi perfil"
            onClick={() => goTab('profile')}
          >
            {currentUser ? currentUser.name.charAt(0).toUpperCase() : Icon.user}
          </button>
        </div>
      </header>

      {/* ---------- Barra inferior (solo celular) ---------- */}
      <nav className="m-tabbar m-glass" role="tablist" aria-label="Secciones">
        <TabButton label="Mapa" icon={Icon.map} selected={tab === 'map'} onClick={() => goTab('map')} />
        <TabButton label="Actividad" icon={Icon.activity} selected={tab === 'activity'} onClick={() => goTab('activity')} />
        <div className="m-fabwrap">
          <button type="button" className="m-fab" aria-label="Aportar al mapa" onClick={() => setSheet('aportar')}>{Icon.plus}</button>
          <span>Aportar</span>
        </div>
        <TabButton label="Guardadas" icon={Icon.star} selected={tab === 'saved'} onClick={() => goTab('saved')} />
        <TabButton label="Perfil" icon={Icon.user} selected={tab === 'profile'} onClick={() => goTab('profile')} />
      </nav>

      {showIdentity && createPortal(<IdentityVerifyModal onClose={() => setShowIdentity(false)} />, document.body)}

      {/* ---------- Hojas ---------- */}
      <div className={`m-scrim${activeSheet !== 'none' ? ' on' : ''}`} onClick={closeSheet} />
      <div className={`m-sheet m-scroll${activeSheet === 'aportar' ? ' on' : ''}`} role="dialog" aria-label="Aportar al mapa" aria-hidden={activeSheet !== 'aportar'}>
        <div className="grab" />
        <h3>Aportar al mapa</h3>
        <p className="s">
          {currentUser ? 'Ayuda a otros conductores con información real.' : 'Necesitas una cuenta gratuita para aportar. Te pediremos ingresar.'}
        </p>
        <div className="m-opts">
          <button type="button" className="m-cta" onClick={() => startAdd('public')}>
            <span className="ic">{Icon.pin}</span>
            <span><b>Estación pública</b><small>En un comercio, parqueo o gasolinera</small></span>
            <svg className="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></svg>
          </button>
          <button type="button" className="m-cta" onClick={() => setSheet('host')}>
            <span className="ic b">{Icon.house}</span>
            <span><b>Mi cargador en casa</b><small>Compártelo con otros conductores</small></span>
            <svg className="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></svg>
          </button>
          <button type="button" className="m-cta" onClick={() => { setSheet('none'); goTab('map'); changeMode('list'); }}>
            <span className="ic n">{Icon.check}</span>
            <span><b>Confirmar una estación</b><small>Elige una y avisa si funciona o tiene un problema</small></span>
            <svg className="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></svg>
          </button>
        </div>
        <button type="button" className="m-cancel" onClick={() => setSheet('none')}>Cancelar</button>
      </div>
      <div className={`m-sheet m-scroll${activeSheet === 'filters' ? ' on' : ''}`} role="dialog" aria-label="Filtros" aria-hidden={activeSheet !== 'filters'}>
        <div className="grab" />
        <h3>Filtros</h3>
        <p className="s">Muestra solo las estaciones que le sirven a tu auto.</p>
        {activeSheet === 'filters' && <FiltersPanel onDone={() => setSheet('none')} />}
      </div>
      <div className={`m-sheet m-scroll${activeSheet === 'join' ? ' on' : ''}`} role="dialog" aria-label="Crear cuenta" aria-hidden={activeSheet !== 'join'}>
        <div className="grab" />
        {joinPrompt && (
          <JoinSheetContent
            ctx={joinPrompt}
            onRegister={() => { setSheet('none'); openAuth('register'); }}
            onLogin={() => { setSheet('none'); openAuth('login'); }}
            onClose={() => { closeSheet(); setPendingAddType(null); }}
          />
        )}
      </div>
      <div className={`m-sheet m-scroll${activeSheet === 'stale' ? ' on' : ''}`} role="dialog" aria-label="Estado de tu cargador" aria-hidden={activeSheet !== 'stale'}>
        <div className="grab" />
        {staleStation && <StaleStatusSheetContent station={staleStation} onDone={dismissStale} />}
      </div>
      <div className={`m-sheet m-scroll${activeSheet === 'host' ? ' on' : ''}`} role="dialog" aria-label="Comparte tu cargador" aria-hidden={activeSheet !== 'host'}>
        <div className="grab" />
        <HostSheetContent onStart={() => startAdd('residential')} onClose={closeSheet} />
      </div>
      <div className={`m-sheet m-scroll${activeSheet === 'community' ? ' on' : ''}`} role="dialog" aria-label="Comunidad de WhatsApp" aria-hidden={activeSheet !== 'community'}>
        <div className="grab" />
        <CommunitySheetContent source={communitySource} onClose={closeSheet} />
      </div>
    </div>
  );
}

function TabButton({ label, icon, selected, onClick }: { label: string; icon: ReactNode; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" role="tab" className="m-tab" aria-selected={selected} onClick={onClick}>
      {icon}{label}
    </button>
  );
}

function Peek({ station, onOpen }: { station: ChargerStation | null; onOpen: (id: string) => void }) {
  const { userLocation, ratings } = useStore();
  // Se conserva la última estación mientras la tarjeta baja, para que no se
  // vacíe de golpe antes de terminar la animación.
  const [last, setLast] = useState<ChargerStation | null>(station);
  if (station && station !== last) setLast(station);
  const s = station ?? last;
  if (!s) return <div className="m-peek m-glass" />;
  const t = stationType(s);
  const dist = distanceLabel(distanceKm(s, userLocation));
  const kw = maxKw(s);
  const rating = ratings[s.id];
  return (
    <div className={`m-peek m-glass${station ? ' on' : ''}`}>
      <div key={s.id} className="m-fade">
        <div className="m-eyebrow"><i style={{ background: TYPE_COLOR[t] }} />{TYPE_LABEL[t]}</div>
        <div className="m-phead">
          <div><h3>{s.name}</h3><p className="m-addr">{s.zone || s.address}</p></div>
          <span className={`m-pill ${s.status}`}>{STATUS_LABEL[s.status]}</span>
        </div>
        <div className="m-meta">
          {dist && <span><b>{s.approximate ? `≈ ${dist}` : dist}</b></span>}
          {kw > 0 && <span><b>{formatKw(kw)}</b> · {connectorTypes(s).join(', ')}</span>}
          {rating && rating.count > 0 && <span><b>★ {rating.avg.toFixed(1).replace('.', ',')}</b> ({rating.count})</span>}
        </div>
        <div className="m-actions">
          {s.approximate ? (
            <button type="button" className="m-btn primary" onClick={() => onOpen(s.id)}>Ver y solicitar uso</button>
          ) : (
            <>
              <a className="m-btn primary" href={googleMapsUrl(s, userLocation)} target="_blank" rel="noopener noreferrer">{Icon.nav}Cómo llegar</a>
              <button type="button" className="m-btn ghost" onClick={() => onOpen(s.id)}>Ver estación</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface MyVehicleProposal {
  id: number;
  vehicleId: string | null;
  data: { brand?: string; model?: string; year?: string };
  status: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
}
const PROPOSAL_STATUS: Record<string, string> = { pending: 'En revisión', approved: 'Aprobada', rejected: 'No aprobada' };

function ActivityTab({ onAportar, onHost, onOpen }: { onAportar: () => void; onHost: () => void; onOpen: (id: string) => void }) {
  const { stations, userLocation, ratings, authToken, currentUser } = useStore();
  const byId = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);

  // Vehículos que este usuario propuso (solo con sesión).
  const [vehicleProposals, setVehicleProposals] = useState<MyVehicleProposal[]>([]);
  useEffect(() => {
    if (!currentUser || !authToken) return;
    let alive = true;
    fetch('/api/vehicle-proposals?mine=1', { headers: { Authorization: `Bearer ${authToken}` } })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => { if (alive && Array.isArray(rows)) setVehicleProposals(rows as MyVehicleProposal[]); })
      .catch(() => {});
    return () => { alive = false; };
  }, [currentUser, authToken]);

  // Estaciones que necesitan que alguien confirme si funcionan: sin
  // confirmación reciente, nunca verificadas o reportadas por la comunidad.
  const toVerify = useMemo(() => stations
    .filter((s) => s.status !== 'gone')
    .filter((s) => s.freshness ? s.freshness !== 'verified' : s.verification !== 'verified')
    .map((s) => ({ s, km: distanceKm(s, userLocation) }))
    .sort((a, b) => (a.km !== null && b.km !== null ? a.km - b.km : a.s.name.localeCompare(b.s.name)))
    .slice(0, 5), [stations, userLocation]);

  const mine = useMemo(() => {
    const { reviews, photos } = getMyContributionStationIds();
    const ids = Array.from(new Set([...reviews, ...photos]));
    return ids.map((id) => ({
      s: byId.get(id),
      what: [reviews.includes(id) && 'Reseña', photos.includes(id) && 'Foto'].filter(Boolean).join(' y '),
    })).filter((x): x is { s: ChargerStation; what: string } => !!x.s);
  }, [byId]);

  return (
    <div className="m-screen m-scroll">
      <div className="m-lt">Actividad</div>
      <p className="m-sub">Tus aportes al mapa</p>
      <button type="button" className="m-cta" onClick={onAportar}>
        <span className="ic">{Icon.plus}</span>
        <span><b>Agregar una estación</b><small>¿Conoces un cargador que no está en el mapa?</small></span>
        <span className="go">{Icon.chevR}</span>
      </button>
      <HostPromo onOpen={onHost} />
      <CommunityPromo source="actividad" />

      <div className="m-sect">Ayuda a verificar{userLocation ? ' cerca de ti' : ''}</div>
      {toVerify.length > 0
        ? toVerify.map(({ s, km }) => <StationCard key={s.id} station={s} km={km} rating={ratings[s.id]} onOpen={onOpen} />)
        : <div className="m-empty-line">Todas las estaciones están confirmadas. ¡Gracias!</div>}

      <div className="m-sect">Lo que has aportado</div>
      {mine.length > 0 ? (
        <div className="m-glist">
          {mine.map(({ s, what }) => (
            <button key={s.id} type="button" className="r" onClick={() => onOpen(s.id)}>{s.name}<span>{what}</span></button>
          ))}
        </div>
      ) : (
        <div className="m-empty">
          <div className="art">{Icon.clock}</div>
          <b>Aún no tienes aportes</b>
          <p>Cuando dejes una reseña o una foto desde este teléfono, aparecerá aquí.</p>
        </div>
      )}

      {currentUser && vehicleProposals.length > 0 && (
        <>
          <div className="m-sect">Vehículos que enviaste a verificar</div>
          <div className="m-glist">
            {vehicleProposals.map((p) => (
              <div key={p.id} className="r">
                {[p.data.brand, p.data.model, p.data.year].filter(Boolean).join(' ')}
                <span className={`m-vp-${p.status}`}>{PROPOSAL_STATUS[p.status] ?? p.status}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// Invitación suave a crear cuenta: al abrir la 3.ª ficha de la visita, como
// máximo una vez cada 7 días por navegador. Nunca a quien ya tiene sesión.
let fichasThisVisit = 0;
function maybeInviteAfterBrowsing(loggedIn: boolean, invite: (ctx: 'browse') => void) {
  if (loggedIn) return;
  fichasThisVisit += 1;
  if (fichasThisVisit !== 3) return;
  try {
    const last = Number(localStorage.getItem('ev_join_browse_at') || 0);
    if (Date.now() - last < 7 * 24 * 3600 * 1000) return;
    localStorage.setItem('ev_join_browse_at', String(Date.now()));
  } catch { /* sin almacenamiento: se invita igual una vez */ }
  invite('browse');
}
