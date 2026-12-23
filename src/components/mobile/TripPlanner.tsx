import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import TripFeedback, { BetaBadge } from './TripFeedback';
import BatteryChart from './BatteryChart';
import { expectedPctAt, locateOnRoute, nextTarget, routeKm } from '../../utils/tripFollow';
import { useStore } from '../../store/useStore';
import type { ChargerStation } from '../../types';
import { formatDuration, planTrip, stationsNear, type TripPlan, type TripRoute } from '../../utils/tripPlanner';
import { workingConnectors } from '../../utils/connectors';
import { fetchTripRoute, needsStopRoute, planOnStopRoute, stopKey } from '../../utils/tripRoute';
import { Icon, connectorName, formatKw, stationType, TYPE_COLOR, TYPE_LABEL } from './shared';

// Planificador de viaje (dic 2026). Maqueta aprobada por Rafa:
// https://claude.ai/artifact/REZxdWv5fN6RZxPpWfkUab
// Eliges origen, destino y batería; la app pide la ruta al Worker
// (openrouteservice) y calcula en el teléfono si llegas, dónde cargar y cuánto.
// Para manejar se sigue usando Waze: cada tramo tiene su botón.

interface Place { name: string; detail?: string; lat: number; lng: number; stationId?: string }

const BATTERY_KEY = 'ev_trip_battery';
function loadBattery() {
  try { const n = Number(localStorage.getItem(BATTERY_KEY)); return n >= 5 && n <= 100 ? n : 80; } catch { return 80; }
}

const waze = (lat: number, lng: number) => `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
const pctLabel = (n: number) => `${Math.max(0, Math.round(n))}%`;

export default function TripPlanner({ onBack, onOpenStation, onShowRoute, onStartFollow }: {
  onBack: () => void;
  onOpenStation: (id: string) => void;
  onShowRoute: () => void;
  onStartFollow: (route: TripRoute, plan: TripPlan, to: { lat: number; lng: number; name: string }) => void;
}) {
  const { stations, selectedVehicle, myAdapters, userLocation, setUserLocation, setSheetRequest, setTripView } = useStore();
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const [battery, setBattery] = useState(loadBattery);
  const [route, setRoute] = useState<TripRoute | null>(null);
  const [routeFor, setRouteFor] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [fbSeq, setFbSeq] = useState(0);

  // "Mi ubicación" como origen por defecto.
  const origin: Place | null = from ?? (userLocation ? { name: 'Mi ubicación', ...userLocation } : null);
  // Con "Mi ubicación" la clave no lleva las coordenadas: el GPS se mueve
  // unos metros a cada rato (sobre todo con el modo ruta) y eso borraba el
  // resultado recién calculado. El plan usa el punto guardado al calcular.
  const key = origin && to ? `${from ? `${from.lat.toFixed(4)},${from.lng.toFixed(4)}` : 'me'}>${to.lat.toFixed(4)},${to.lng.toFixed(4)}` : '';
  const [calcOrigin, setCalcOrigin] = useState<Place | null>(null);
  const planOrigin = calcOrigin ?? origin;

  function saveBattery(n: number) {
    setBattery(n);
    try { localStorage.setItem(BATTERY_KEY, String(n)); } catch { /* sin almacenamiento */ }
  }

  function locate() {
    if (!navigator.geolocation) { setError('Tu navegador no permite usar la ubicación. Busca el punto de partida.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLocating(false); setFrom(null); setRouteFor(''); setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }); },
      () => { setLocating(false); setError('No pudimos obtener tu ubicación. Busca el punto de partida.'); },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  async function calculate() {
    if (!origin || !to) return;
    const o = origin;
    setLoading(true);
    setError(null);
    try {
      setRoute(await fetchTripRoute(o, to));
      setCalcOrigin(o);
      setRouteFor(key);
    } catch (e) {
      setRoute(null);
      setError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'Sin conexión. Revisa tu internet e intenta de nuevo.');
    } finally {
      setLoading(false);
    }
  }

  // Si después de calcular te moviste lejos (más de 3 km), el plan ya no sale
  // de donde estás: se vuelve a pedir "Planear viaje".
  const movedFar = !from && !!calcOrigin && !!userLocation && kmBetween(calcOrigin, userLocation) > 3;
  const fresh = route && routeFor === key && !movedFar ? route : null;
  const directPlan = useMemo<TripPlan | null>(
    () => (fresh ? planTrip(fresh, stations, selectedVehicle, myAdapters, battery) : null),
    [fresh, stations, selectedVehicle, myAdapters, battery],
  );
  // Si las paradas quedan fuera de la línea, se pide la ruta que pasa por
  // ellas (una vez por combinación de paradas) y el plan se recalcula ahí.
  const sKey = fresh && needsStopRoute(directPlan) ? `${key}#${stopKey(directPlan)}` : '';
  const [stopRoutes, setStopRoutes] = useState<Record<string, TripRoute | 'error'>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!sKey || asked.current.has(sKey) || !planOrigin || !to || !directPlan) return;
    asked.current.add(sKey);
    const via = directPlan.stops.map((st) => ({ lat: st.candidate.station.lat, lng: st.candidate.station.lng }));
    fetchTripRoute(planOrigin, to, via)
      .then((r) => setStopRoutes((prev) => ({ ...prev, [sKey]: r })))
      .catch(() => setStopRoutes((prev) => ({ ...prev, [sKey]: 'error' })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sKey]);
  const stopRoute = sKey ? stopRoutes[sKey] : undefined;
  const adjusting = !!sKey && stopRoute === undefined;
  const shown = useMemo(() => {
    if (!fresh || !directPlan) return null;
    if (stopRoute && stopRoute !== 'error') {
      const p = planOnStopRoute(stopRoute, directPlan, stations, selectedVehicle, myAdapters, battery);
      if (p) return { route: stopRoute, plan: p };
    }
    return { route: fresh, plan: directPlan };
  }, [fresh, directPlan, stopRoute, stations, selectedVehicle, myAdapters, battery]);
  const plan = adjusting ? null : shown?.plan ?? null;
  const planRoute = shown?.route ?? null;
  const nearEnd = useMemo(
    () => (to && fresh ? stationsNear(to.lat, to.lng, stations, selectedVehicle, myAdapters) : []),
    [to, fresh, stations, selectedVehicle, myAdapters],
  );

  // La ruta y las paradas se dibujan en el mapa mientras haya un plan.
  useEffect(() => {
    if (!planRoute || !plan || !planOrigin || !to) return;
    setTripView({
      line: planRoute.coords.map(([lat, lng]) => [lat, lng] as [number, number]),
      from: { lat: planOrigin.lat, lng: planOrigin.lng },
      to: { lat: to.lat, lng: to.lng, name: to.name },
      stops: (plan?.stops ?? []).map((s) => ({ lat: s.candidate.station.lat, lng: s.candidate.station.lng, stationId: s.candidate.station.id })),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planRoute, plan]);

  const noCar = !selectedVehicle || !(selectedVehicle.range_km > 0);

  // "Ver plan" siguiendo el viaje (Rafa, 18 dic): muestra el viaje en curso,
  // no el formulario vacío. "Planear otro viaje" vuelve al formulario.
  const tripFollow = useStore((s) => s.tripFollow);
  const [newTrip, setNewTrip] = useState(false);
  useEffect(() => { if (!tripFollow) setNewTrip(false); }, [tripFollow]);
  if (tripFollow && !newTrip) {
    return <FollowOverview onBack={onBack} onOpenStation={onOpenStation} onNewTrip={() => setNewTrip(true)} onFeedback={() => setFbSeq((n) => n + 1)} fbSeq={fbSeq} />;
  }

  return (
    <div className="m-trip">
      <div className="m-trip-head">
        <div className="m-dbar">
          <button type="button" className="m-back" onClick={onBack}>{Icon.chevL}Mapa</button>
        </div>
        <h2>Planificar viaje <BetaBadge /></h2>
        <p className="m-sub">Te decimos si llegas, dónde cargar y cuánto tiempo. Para manejar, usa Waze en cada tramo. <button type="button" className="m-fb-link" onClick={() => setFbSeq((n) => n + 1)}>Opinar</button></p>
      </div>

      <div className="m-trip-body">
        <div className="m-trip-od">
          <PlaceField
            id="trip-from"
            dot="from"
            placeholder="¿Desde dónde sales?"
            value={origin}
            onChange={(p) => setFrom(p)}
            stations={stations}
            extra={!from && !userLocation ? (
              <button type="button" className="m-trip-loc" onClick={locate} disabled={locating}>{Icon.nav}{locating ? 'Buscando…' : 'Usar mi ubicación'}</button>
            ) : from && userLocation ? (
              <button type="button" className="m-trip-loc" onClick={() => setFrom(null)}>{Icon.nav}Mi ubicación</button>
            ) : null}
          />
          <PlaceField id="trip-to" dot="to" placeholder="¿A dónde vas?" value={to} onChange={setTo} stations={stations} />
        </div>

        <div className="m-trip-card">
          <button type="button" className="m-trip-car" onClick={() => setSheetRequest('filters')}>
            <span className="ic">{Icon.car}</span>
            {noCar ? (
              <span><b>Elige tu auto</b><small>Para calcular su batería y dónde puede cargar</small></span>
            ) : (
              <span>
                <b>{selectedVehicle!.brand} {selectedVehicle!.model}</b>
                <small>
                  {selectedVehicle!.battery_kwh ? `${String(selectedVehicle!.battery_kwh).replace('.', ',')} kWh · ` : ''}
                  {selectedVehicle!.compatible_connectors?.length
                    ? selectedVehicle!.compatible_connectors.map(connectorName).join(' · ')
                    : 'Conectores sin confirmar'}
                  {myAdapters.length ? ` · adaptador ${myAdapters.map(connectorName).join(', ')}` : ''}
                </small>
              </span>
            )}
            <span className="go">{noCar ? Icon.chevR : 'Cambiar'}</span>
          </button>
          <label className="m-trip-batt" htmlFor="trip-battery">
            <span>Batería al salir</span>
            <b>{battery}%</b>
          </label>
          <input
            id="trip-battery"
            type="range"
            min={5}
            max={100}
            step={5}
            value={battery}
            onChange={(e) => saveBattery(Number(e.target.value))}
            style={{ ['--fill' as string]: `${battery}%` }}
          />
        </div>

        {!fresh && (
          <button
            type="button"
            className="m-trip-go"
            disabled={!origin || !to || noCar || loading}
            onClick={() => void calculate()}
          >
            {loading ? 'Calculando la ruta…' : 'Planear viaje'}
          </button>
        )}
        {noCar && <p className="m-note m-trip-hint">Elige tu auto para planear el viaje.</p>}
        {error && <p className="m-trip-error" role="alert">{error}</p>}

        {adjusting && <p className="m-note m-trip-hint">Ajustando la ruta para que pase por las estaciones de carga…</p>}
        {plan && planRoute && to && planOrigin && (
          <TripResult
            plan={plan} route={planRoute} origin={planOrigin} to={to} nearEnd={nearEnd} onOpenStation={onOpenStation}
            actions={
              // Justo debajo del resumen, a la vista sin bajar (Rafa veía
              // "Ver ruta en el mapa" escondido; fija abajo tapaba el plan).
              <div className="m-trip-actions">
                <button type="button" className="m-trip-map" onClick={onShowRoute}>{Icon.map}Ver ruta en el mapa</button>
                {(plan.kind === 'direct' || plan.kind === 'stops') && (
                  <button
                    type="button"
                    className="m-trip-follow"
                    onClick={() => onStartFollow(planRoute, plan, { lat: to.lat, lng: to.lng, name: to.name })}
                  >
                    {Icon.nav}Seguir mi viaje
                  </button>
                )}
              </div>
            }
          />
        )}

        <TripFeedback plan={plan} battery={battery} dest={to?.name ?? null} screen="Planificador" openSeq={fbSeq} />
      </div>
    </div>
  );
}

// ---------- Viaje en curso ----------
function FollowOverview({ onBack, onOpenStation, onNewTrip, onFeedback, fbSeq }: {
  onBack: () => void;
  onOpenStation: (id: string) => void;
  onNewTrip: () => void;
  onFeedback: () => void;
  fbSeq: number;
}) {
  const { stations, selectedVehicle, myAdapters, userLocation: loc } = useStore();
  const follow = useStore((s) => s.tripFollow)!;
  const { plan, route, to } = follow;
  const cum = useMemo(() => routeKm(route), [route]);
  const total = cum[cum.length - 1] || route.distanceKm;
  const pos = loc && cum.length ? locateOnRoute(route, cum, loc.lat, loc.lng) : null;
  const km = pos ? Math.min(total, pos.km) : null;
  const now = km != null ? expectedPctAt(plan, km) : null;
  const target = km != null ? nextTarget(plan, total, km) : null;
  const nearEnd = useMemo(() => stationsNear(to.lat, to.lng, stations, selectedVehicle, myAdapters), [to, stations, selectedVehicle, myAdapters]);
  const ok = plan.kind === 'direct' || plan.kind === 'stops';
  const start: Place = { name: 'Punto de salida', lat: route.coords[0][0], lng: route.coords[0][1] };
  const dest: Place = { name: to.name, lat: to.lat, lng: to.lng };

  const live = (
    <div className="m-live">
      <div className="m-live-prog" aria-hidden="true"><i style={{ width: `${km != null && total ? (km / total) * 100 : 0}%` }} /></div>
      <div className="m-live-grid">
        <div><b>{km != null ? Math.round(km) : '–'}<small> / {Math.round(total)} km</small></b><small>recorrido</small></div>
        <div><b>{now != null ? `≈ ${Math.round(now)}%` : '–'}</b><small>batería estimada</small></div>
        <div><b>{ok ? pctLabel(plan.arrivePct) : '–'}</b><small>al llegar</small></div>
      </div>
      {target && (
        <div className="m-live-next">
          {target.kind === 'stop'
            ? <>Próxima parada: <b>{target.stop.candidate.station.name}</b> en {Math.round(target.kmLeft)} km · carga hasta {pctLabel(target.stop.chargeToPct)} (≈ {formatDuration(target.stop.chargeMin)})</>
            : <>Faltan <b>{Math.round(target.kmLeft)} km</b> para {to.name}.</>}
        </div>
      )}
      {!pos && <div className="m-live-next">Buscando tu ubicación para marcar dónde vas…</div>}
    </div>
  );

  return (
    <div className="m-trip">
      <div className="m-trip-head">
        <div className="m-dbar">
          <button type="button" className="m-back" onClick={onBack}>{Icon.chevL}Mapa</button>
        </div>
        <h2>Tu viaje en curso <BetaBadge /></h2>
        <p className="m-sub">Hacia {to.name}. La batería es una estimación: si la tuya es otra, toca «Mi batería» en la barra del viaje. <button type="button" className="m-fb-link" onClick={onFeedback}>Opinar</button></p>
      </div>
      <div className="m-trip-body">
        <TripResult
          plan={plan} route={route} origin={start} to={dest} nearEnd={nearEnd} onOpenStation={onOpenStation}
          hereKm={km} live={live}
          actions={
            <div className="m-trip-actions">
              <button type="button" className="m-trip-map" onClick={onBack}>{Icon.map}Volver al mapa</button>
              <button type="button" className="m-trip-map" onClick={onNewTrip}>Planear otro viaje</button>
            </div>
          }
        />
        <TripFeedback plan={plan} battery={plan.startPct} dest={to.name} screen="Viaje en curso" openSeq={fbSeq} />
      </div>
    </div>
  );
}

// ---------- Origen / destino con búsqueda ----------
function PlaceField({ id, dot, placeholder, value, onChange, stations, extra }: {
  id: string;
  dot: 'from' | 'to';
  placeholder: string;
  value: Place | null;
  onChange: (p: Place | null) => void;
  stations: ChargerStation[];
  extra?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [q, setQ] = useState('');
  const [places, setPlaces] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Estaciones del mapa que coinciden (no gastan búsquedas del servicio).
  const stationHits = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    return stations
      .filter((s) => s.status !== 'gone' && !s.approximate)
      .filter((s) => [s.name, s.zone].some((f) => (f ?? '').toLowerCase().includes(t)))
      .slice(0, 3)
      .map((s): Place => ({ name: s.name, detail: s.zone, lat: s.lat, lng: s.lng, stationId: s.id }));
  }, [q, stations]);

  useEffect(() => {
    const t = q.trim();
    if (t.length < 3) return;
    let alive = true;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/trip/places?q=${encodeURIComponent(t)}`);
        const data = await res.json().catch(() => null);
        if (!alive) return;
        if (!res.ok || !Array.isArray(data)) { setPlaces([]); setSearchError((data as { error?: string } | null)?.error ?? 'No se pudo buscar el lugar.'); return; }
        setSearchError(null);
        setPlaces(data as Place[]);
      } catch {
        if (alive) setSearchError('Sin conexión para buscar lugares.');
      } finally {
        if (alive) setSearching(false);
      }
    }, 350);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [q]);

  function pick(p: Place) {
    onChange(p);
    setEditing(false);
    setQ('');
  }

  if (!editing) {
    return (
      <div className="m-trip-field">
        <i className={`m-trip-dot ${dot}`} />
        <button type="button" className="m-trip-value" onClick={() => { setEditing(true); window.setTimeout(() => inputRef.current?.focus(), 0); }}>
          {value ? <><b>{value.name}</b>{value.detail && <small>{value.detail}</small>}</> : <span className="ph">{placeholder}</span>}
        </button>
        {extra}
      </div>
    );
  }
  // Con menos de 3 letras no se busca: se ignora lo de una búsqueda anterior.
  const long = q.trim().length >= 3;
  const results = [...stationHits, ...(long ? places : [])];
  return (
    <div className="m-trip-field editing">
      <i className={`m-trip-dot ${dot}`} />
      <div className="m-trip-search">
        <input
          ref={inputRef}
          id={id}
          type="search"
          autoComplete="off"
          placeholder="Ciudad, lugar o estación"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); if (e.key === 'Enter' && results[0]) pick(results[0]); }}
        />
        <button type="button" className="m-trip-cancel" onClick={() => { setEditing(false); setQ(''); }}>Cancelar</button>
        {(results.length > 0 || (long && (searching || searchError)) || long) && (
          <ul className="m-trip-results">
            {results.map((p, i) => (
              <li key={`${p.stationId ?? 'p'}-${i}`}>
                <button type="button" onClick={() => pick(p)}>
                  <span className={`m-trip-ric${p.stationId ? ' st' : ''}`}>{p.stationId ? Icon.bolt : Icon.pin}</span>
                  <span><b>{p.name}</b>{p.detail && <small>{p.detail}</small>}</span>
                </button>
              </li>
            ))}
            {searching && <li className="m-trip-rnote">Buscando…</li>}
            {!searching && long && searchError && <li className="m-trip-rnote">{searchError}</li>}
            {!searching && !searchError && results.length === 0 && q.trim().length >= 3 && <li className="m-trip-rnote">Sin resultados. Prueba con el nombre del municipio.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}

// ---------- Resultado ----------
function TripResult({ plan, route, origin, to, nearEnd, onOpenStation, actions, hereKm, live }: {
  actions: ReactNode;
  /** Siguiendo el viaje: dónde va el usuario (km) y la tarjeta en vivo. */
  hereKm?: number | null;
  live?: ReactNode;
  plan: TripPlan;
  route: TripRoute;
  origin: Place;
  to: Place;
  nearEnd: ReturnType<typeof stationsNear>;
  onOpenStation: (id: string) => void;
}) {
  const { selectedVehicle } = useStore();
  const ok = plan.kind === 'direct' || plan.kind === 'stops';

  return (
    <>
      {live}
      {!live && plan.kind === 'direct' && (
        <Verdict tone="ok" mark="✓" title="Llegas sin parar" text={`Llegas a ${to.name} con ${pctLabel(plan.arrivePct)} de batería.`} />
      )}
      {!live && plan.kind === 'stops' && (
        <Verdict
          tone="stop"
          mark={String(plan.stops.length)}
          title={plan.stops.length === 1 ? 'Una parada para cargar' : `${plan.stops.length} paradas para cargar`}
          text={`Cargando unos ${formatDuration(plan.chargeMin)} en total, llegas a ${to.name} con ${pctLabel(plan.arrivePct)}.`}
        />
      )}
      {!live && plan.kind === 'charge-first' && (
        <Verdict tone="no" mark="!" title="Carga antes de salir"
          text={`Con ${plan.startPct}% no llegas con reserva ni a la primera estación del camino que le sirve a tu auto. Sal con al menos ${plan.needStartPct}%.`} />
      )}
      {!live && plan.kind === 'no-station' && (
        <Verdict tone="no" mark="!" title="No hay estaciones para tu auto en este camino"
          text={`Te quedarías en la reserva cerca del km ${Math.round(plan.runOutKm ?? 0)}. ${plan.candidates.length ? 'Las estaciones del camino quedan demasiado lejos entre sí para tu batería.' : 'No encontramos estaciones compatibles con tu auto a lo largo de la ruta.'}`} />
      )}

      {ok && !live && (
        <div className="m-trip-sum">
          <div><b>{Math.round(plan.totalKm)} km</b><small>distancia</small></div>
          <div><b>{formatDuration(plan.driveMin + plan.chargeMin)}</b><small>{plan.chargeMin ? 'con las cargas' : 'manejando'}</small></div>
          <div><b>{pctLabel(plan.arrivePct)}</b><small>al llegar</small></div>
        </div>
      )}
      {actions}

      {ok && (
        <>
          <div className="m-sect">Tu viaje</div>
          <ol className="m-trip-tl">
            <li>
              <span className="m start" />
              <div className="t"><b>{origin.name}</b><small>Sales con {plan.startPct}%</small></div>
              <div className="p">km 0</div>
            </li>
            {plan.stops.map((s) => {
              const st = s.candidate.station;
              const t = stationType(st);
              return (
                <li key={st.id}>
                  <span className="m chg">{Icon.bolt}</span>
                  <div className="t">
                    <b>{st.name}</b>
                    <small>
                      {st.zone ? `${st.zone} · ` : ''}{s.candidate.dc ? 'Carga rápida' : 'Carga normal'} {formatKw(s.candidate.stationKw)}
                      {t !== 'public' ? ` · ${TYPE_LABEL[t].toLowerCase()}` : ''}
                      {s.candidate.detourKm >= 1 ? ` · desvío de ${Math.round(s.candidate.detourKm)} km` : ''}
                    </small>
                    <div className="m-trip-stop">
                      Llegas con {pctLabel(s.arrivePct)} · carga hasta <b>{pctLabel(s.chargeToPct)}</b> · unos <b>{formatDuration(s.chargeMin)}</b>
                      {s.candidate.via === 'station-adapter' && <em>Usa el adaptador que presta la estación: pídelo al llegar.</em>}
                      {s.candidate.via === 'my-adapter' && <em>Con tu adaptador: llévalo contigo.</em>}
                      {s.candidate.via === 'unknown' && <em>Tu auto no tiene conectores confirmados: revisa que esta estación te sirva.</em>}
                      {st.status === 'partial' && <em>La estación funciona parcialmente.</em>}
                      {t === 'semi-public' && <em>Acceso restringido (clientes o huéspedes): confirma antes de ir.</em>}
                      <div className="row">
                        <a className="m-trip-waze" href={waze(st.lat, st.lng)} target="_blank" rel="noopener noreferrer">{Icon.nav}Ir en Waze hasta aquí</a>
                        <button type="button" className="m-trip-ghost" onClick={() => onOpenStation(st.id)}>Ver estación</button>
                      </div>
                    </div>
                  </div>
                  <div className="p">km {Math.round(s.candidate.km)}</div>
                </li>
              );
            })}
            <li>
              <span className="m end" />
              <div className="t">
                <b>{to.name}</b>
                <small>Llegas con {pctLabel(plan.arrivePct)}</small>
                <div className="row">
                  <a className="m-trip-waze" href={waze(to.lat, to.lng)} target="_blank" rel="noopener noreferrer">
                    {Icon.nav}{plan.stops.length ? 'Ir en Waze al destino' : 'Ir en Waze'}
                  </a>
                </div>
              </div>
              <div className="p">km {Math.round(route.distanceKm)}</div>
            </li>
          </ol>
        </>
      )}

      <div className="m-sect">Tu batería en el camino</div>
      <BatteryChart plan={plan} hereKm={hereKm} />

      {nearEnd.length > 0 && (
        <>
          <div className="m-sect">Al llegar a {to.name}</div>
          <div className="m-trip-list">
            {nearEnd.map(({ station: s, km, via }) => {
              const t = stationType(s);
              return (
                <button key={s.id} type="button" className="m-trip-near" onClick={() => onOpenStation(s.id)}>
                  <i style={{ background: TYPE_COLOR[t] }} />
                  <span>
                    <b>{s.name}</b>
                    <small>{workingConnectors(s).map((c) => (c.power_kw > 0 ? `${connectorName(c.type)} ${formatKw(c.power_kw)}` : connectorName(c.type))).join(' · ')} · a {km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1).replace('.', ',')} km`}</small>
                    {via === null
                      ? <em className="no">No es compatible con tu auto</em>
                      : via === 'unknown' ? null
                        : <em className="ok">{via === 'native' ? 'Tu auto carga aquí' : via === 'station-adapter' ? 'Con el adaptador de la estación' : 'Con tu adaptador'}</em>}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {ok && plan.candidates.length > plan.stops.length && (
        <>
          <div className="m-sect">Otras estaciones en el camino</div>
          <div className="m-trip-list">
            {plan.candidates.filter((c) => !plan.stops.some((s) => s.candidate.station.id === c.station.id)).slice(0, 8).map((c) => (
              <button key={c.station.id} type="button" className="m-trip-near" onClick={() => onOpenStation(c.station.id)}>
                <i style={{ background: TYPE_COLOR[stationType(c.station)] }} />
                <span>
                  <b>{c.station.name}</b>
                  <small>km {Math.round(c.km)} · {c.dc ? 'rápida' : 'normal'} {formatKw(c.stationKw)}{c.detourKm >= 1 ? ` · desvío ${Math.round(c.detourKm)} km` : ''}</small>
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <p className="m-note m-trip-foot">
        Es una estimación con {plan.car.batteryKnown ? '' : 'una batería aproximada (la ficha de tu auto no la tiene confirmada), '}10% de reserva y la autonomía de {selectedVehicle?.model ?? 'tu auto'} ajustada a carretera. El consumo real cambia con la velocidad, el aire acondicionado y la carga. Confirma el estado de cada estación antes de ir. Ruta: openrouteservice / OpenStreetMap.
      </p>
    </>
  );
}

function Verdict({ tone, mark, title, text }: { tone: 'ok' | 'stop' | 'no'; mark: string; title: string; text: string }) {
  return (
    <div className={`m-trip-verdict ${tone}`}>
      <span className="dot">{mark}</span>
      <div><b>{title}</b><p>{text}</p></div>
    </div>
  );
}

function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180;
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371;
}
