import { useMemo, useState } from 'react';
import { useStore } from '../../store/useStore';
import { haversineKm } from '../../utils/geo';
import { formatDuration, type TripPlan, type TripRoute } from '../../utils/tripPlanner';
import { fetchTripRoute, planThroughStops } from '../../utils/tripRoute';
import {
  expectedPctAt, lastPassedStop, locateOnRoute, nextTarget, remainingRoute, routeKm,
} from '../../utils/tripFollow';
import { Icon } from './shared';
import BatteryChart from './BatteryChart';

// "Seguir mi viaje" (dic 2026, nivel 1 que eligió Rafa): con un viaje
// planeado, el mapa sigue al usuario sobre la ruta (modo ruta) y esta barra
// dice cuánto falta para la próxima parada o el destino y con cuánta batería
// llegaría. Si se sale de la ruta, ofrece recalcularla; si dice su batería
// real, se recalcula el plan con lo que falta (en el teléfono, sin gastar
// cupo del servicio de rutas). Para las vueltas exactas sigue Waze.

const waze = (lat: number, lng: number) => `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
const pct = (n: number) => `${Math.max(0, Math.round(n))}%`;
const km1 = (n: number) => (n < 10 ? n.toFixed(1).replace('.', ',') : String(Math.round(n)));
const round5 = (n: number) => Math.min(100, Math.max(5, Math.round(n / 5) * 5));
/** Más lejos que esto de la línea = fuera de la ruta (el GPS rara vez se
 *  equivoca tanto; la línea va por el centro de la carretera). */
const OFF_ROUTE_KM = 0.5;
const ARRIVED_KM = 0.3;

type Dest = { lat: number; lng: number; name: string };

/** Línea, paradas y destino para dibujar en el mapa. */
function viewFor(route: TripRoute, plan: TripPlan, to: Dest) {
  return {
    line: route.coords.map(([lat, lng]) => [lat, lng] as [number, number]),
    from: { lat: route.coords[0][0], lng: route.coords[0][1] },
    to,
    stops: plan.stops.map((s) => ({ lat: s.candidate.station.lat, lng: s.candidate.station.lng, stationId: s.candidate.station.id })),
  };
}

export function TripFollowBar({ onOpenPlan, onOpenStation }: { onOpenPlan: () => void; onOpenStation: (id: string) => void }) {
  const follow = useStore((s) => s.tripFollow);
  const loc = useStore((s) => s.userLocation);
  const routeFollow = useStore((s) => s.routeFollow);
  const setRouteFollow = useStore((s) => s.setRouteFollow);
  const cum = useMemo(() => (follow ? routeKm(follow.route) : []), [follow]);
  const pos = useMemo(
    () => (follow && loc && cum.length ? locateOnRoute(follow.route, cum, loc.lat, loc.lng) : null),
    [follow, cum, loc],
  );
  const [editing, setEditing] = useState(false);
  const [battery, setBattery] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Respuestas del usuario a los avisos (se guardan por plan, con su seq).
  const [ignoredOffAt, setIgnoredOffAt] = useState<{ seq: number; km: number } | null>(null);
  const [answered, setAnswered] = useState<{ seq: number; ids: string[] }>({ seq: 0, ids: [] });

  if (!follow) return null;
  const { plan, route, to } = follow;
  const total = cum[cum.length - 1] || route.distanceKm;
  const st = useStore.getState;

  function end() {
    st().setTripFollow(null);
    st().setRouteMode(false);
  }

  function openBattery() {
    setError(null);
    setBattery(round5(pos ? expectedPctAt(plan, pos.km) : plan.startPct));
    setEditing(true);
  }

  /** Reemplaza el plan por uno nuevo con lo que falta del camino; si las
   *  paradas nuevas quedan fuera de la línea, la ruta pasa por ellas. */
  async function replan(newRoute: TripRoute, startPct: number): Promise<boolean> {
    const s = st();
    const here = loc ?? { lat: newRoute.coords[0][0], lng: newRoute.coords[0][1] };
    const r = await planThroughStops(newRoute, here, to, s.stations, s.selectedVehicle, s.myAdapters, startPct);
    if (!r) { setError('No pudimos recalcular con tu auto. Revisa que esté elegido.'); return false; }
    s.setTripFollow({ route: r.route, plan: r.plan, to });
    s.setTripView(viewFor(r.route, r.plan, to));
    s.setRouteFollow(true);
    return true;
  }

  async function applyBattery() {
    if (!loc || !pos) { setError('Aún no tenemos tu ubicación.'); return; }
    setBusy(true);
    setError(null);
    try {
      if (await replan(remainingRoute(route, cum, pos, loc.lat, loc.lng), battery)) setEditing(false);
    } finally {
      setBusy(false);
    }
  }

  /** Fuera de la ruta: pide una ruta nueva desde donde está. */
  async function reroute() {
    if (!loc) return;
    setBusy(true);
    setError(null);
    try {
      const fresh = await fetchTripRoute(loc, to);
      const b = editing ? battery : round5(pos ? expectedPctAt(plan, pos.km) : plan.startPct);
      if (await replan(fresh, b)) setEditing(false);
    } catch (e) {
      setError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'Sin conexión para recalcular la ruta.');
    } finally {
      setBusy(false);
    }
  }

  // ---- Estado del viaje ----
  const target = pos ? nextTarget(plan, total, pos.km) : null;
  const arrived = !!loc && (haversineKm(loc.lat, loc.lng, to.lat, to.lng) < ARRIVED_KM || (target?.kind === 'dest' && target.kmLeft < ARRIVED_KM && (pos?.offKm ?? 9) < ARRIVED_KM));
  const off = !!pos && pos.offKm > OFF_ROUTE_KM && !arrived;
  const offIgnored = off && ignoredOffAt?.seq === follow.seq && Math.abs(ignoredOffAt.km - (pos?.km ?? 0)) < 5;
  const answeredIds = answered.seq === follow.seq ? answered.ids : [];
  const passed = pos && !off ? lastPassedStop(plan, pos.km) : null;
  const askCharged = !!passed && !answeredIds.includes(passed.candidate.station.id) && !editing;
  const doneKm = pos ? Math.min(total, pos.km) : 0;
  const stopCount = plan.stops.length;

  let main;
  if (!loc || !pos) {
    main = <div className="m-follow-main"><div className="m-follow-txt"><b>Buscando tu ubicación…</b><span>Deja la app abierta y permite la ubicación.</span></div></div>;
  } else if (arrived) {
    main = (
      <div className="m-follow-main">
        <span className="m-follow-ic dest">{Icon.check}</span>
        <div className="m-follow-txt"><small>Llegaste</small><b>{to.name}</b><span>Buen viaje. Toca Terminar para apagar el seguimiento.</span></div>
      </div>
    );
  } else if (target?.kind === 'stop') {
    const s = target.stop;
    main = (
      <div className="m-follow-main">
        <span className="m-follow-ic stop">{target.index + 1}</span>
        <button type="button" className="m-follow-txt" onClick={() => onOpenStation(s.candidate.station.id)}>
          <small>Próxima parada{stopCount > 1 ? ` · ${target.index + 1} de ${stopCount}` : ''}</small>
          <b>{s.candidate.station.name}</b>
          <span>Llegas con ≈ {pct(s.arrivePct)} · carga hasta {pct(s.chargeToPct)} · ≈ {formatDuration(s.chargeMin)}</span>
        </button>
        <div className="m-follow-km"><b>{km1(target.kmLeft)}</b><small>km</small></div>
      </div>
    );
  } else {
    main = (
      <div className="m-follow-main">
        <span className="m-follow-ic dest">{Icon.pin}</span>
        <div className="m-follow-txt">
          <small>Destino</small>
          <b>{to.name}</b>
          <span>{plan.kind === 'direct' || plan.kind === 'stops' ? `Llegas con ≈ ${pct(plan.arrivePct)}` : 'Con esta batería no llegas: busca dónde cargar'}</span>
        </div>
        <div className="m-follow-km"><b>{km1(target?.kmLeft ?? 0)}</b><small>km</small></div>
      </div>
    );
  }

  const goal = target?.kind === 'stop' ? target.stop.candidate.station : null;
  const wazeHref = goal ? waze(goal.lat, goal.lng) : waze(to.lat, to.lng);

  return (
    <div className="m-follow m-glass" role="status">
      <div className="m-follow-top">
        <span className="m-route-dot" aria-hidden="true" />
        <b>Siguiendo tu viaje</b>
        <small>{km1(doneKm)} de {km1(total)} km</small>
        {!routeFollow && <button type="button" className="m-route-center" onClick={() => setRouteFollow(true)}>Centrar</button>}
        <button type="button" className="m-follow-end" onClick={end}>Terminar</button>
      </div>
      <div className="m-follow-prog" aria-hidden="true"><i style={{ width: `${total ? (doneKm / total) * 100 : 0}%` }} /></div>
      {main}

      {off && !offIgnored && (
        <div className="m-follow-alert">
          <span>Estás a {km1(pos!.offKm)} km de la ruta.</span>
          <button type="button" className="pri" onClick={() => void reroute()} disabled={busy}>{busy ? 'Calculando…' : 'Recalcular ruta'}</button>
          <button type="button" onClick={() => setIgnoredOffAt({ seq: follow.seq, km: pos!.km })}>Ignorar</button>
        </div>
      )}
      {askCharged && passed && (
        <div className="m-follow-alert info">
          <span>¿Cargaste en {passed.candidate.station.name}? Dinos tu batería y ajustamos el resto.</span>
          <button type="button" className="pri" onClick={openBattery}>Mi batería</button>
          <button type="button" onClick={() => setAnswered({ seq: follow.seq, ids: [...answeredIds, passed.candidate.station.id] })}>Como planeado</button>
        </div>
      )}

      {editing && (
        <div className="m-follow-batt">
          <label htmlFor="follow-battery"><span>Batería ahora</span><b>{battery}%</b></label>
          <input
            id="follow-battery"
            type="range"
            min={5}
            max={100}
            step={5}
            value={battery}
            onChange={(e) => setBattery(Number(e.target.value))}
            style={{ ['--fill' as string]: `${battery}%` }}
          />
          {pos && (() => {
            const exp = expectedPctAt(plan, pos.km);
            const diff = battery - exp;
            const goalPct = target?.kind === 'stop' ? target.stop.arrivePct : plan.arrivePct;
            const goalName = target?.kind === 'stop' ? target.stop.candidate.station.name : to.name;
            const est = Math.round(goalPct + diff);
            return (
              <>
                <p className="m-follow-prev">
                  Esperábamos ≈ {Math.round(exp)}% aquí.{' '}
                  {Math.abs(diff) < 3
                    ? <>Vas según el plan: llegarías a <b>{goalName}</b> con ≈ {Math.max(0, est)}%.</>
                    : est >= 10
                      ? <>Con {battery}% llegarías a <b>{goalName}</b> con ≈ {est}%.</>
                      : <>Con {battery}% llegarías muy justo a <b>{goalName}</b>. Toca Recalcular para buscar dónde cargar.</>}
                </p>
                <BatteryChart plan={plan} hereKm={pos.km} adjustPct={battery} compact />
              </>
            );
          })()}
          <div className="row">
            <button type="button" onClick={() => setEditing(false)}>Cancelar</button>
            <button type="button" className="pri" onClick={off ? () => void reroute() : () => void applyBattery()} disabled={busy}>{busy ? 'Calculando…' : 'Recalcular'}</button>
          </div>
        </div>
      )}
      {error && <p className="m-follow-err" role="alert">{error}</p>}

      {!editing && !arrived && (
        <div className="m-follow-act">
          <a className="waze" href={wazeHref} target="_blank" rel="noopener noreferrer">{Icon.nav}Ir en Waze</a>
          {!askCharged && <button type="button" onClick={openBattery}>Mi batería</button>}
          <button type="button" onClick={onOpenPlan}>Ver plan</button>
        </div>
      )}
    </div>
  );
}
