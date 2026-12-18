import type { ChargerStation, ConnectorType, Vehicle } from '../types';
import { planTrip, type TripPlan, type TripRoute } from './tripPlanner';

// Ruta del viaje pasando por las paradas de carga (dic 2026). Rafa vio que
// el plan decía "carga en Santizo" pero la línea azul no pasaba por ahí: el
// plan se arma sobre la ruta directa y elige estaciones hasta 8 km fuera de
// ella. Ahora, si alguna parada queda fuera, se pide una segunda ruta que
// pase por cada estación y el plan (km, batería, tiempos) se recalcula sobre
// ese camino real.

type Pt = { lat: number; lng: number };

/** Más lejos que esto de la línea, la parada "no está en la ruta". */
const ON_ROUTE_KM = 0.3;

export async function fetchTripRoute(from: Pt, to: Pt, via: Pt[] = []): Promise<TripRoute> {
  const res = await fetch('/api/trip/route', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: [from.lat, from.lng],
      to: [to.lat, to.lng],
      ...(via.length ? { via: via.map((p) => [p.lat, p.lng]) } : {}),
    }),
  });
  const data = await res.json().catch(() => ({})) as Partial<TripRoute> & { error?: string };
  if (!res.ok || !data.coords) throw new Error(data.error || 'No se pudo calcular la ruta.');
  return data as TripRoute;
}

/** ¿El plan tiene paradas fuera de la línea de la ruta? */
export function needsStopRoute(plan: TripPlan | null): boolean {
  return !!plan && plan.kind === 'stops' && plan.stops.some((s) => s.candidate.offKm > ON_ROUTE_KM);
}

export const stopKey = (plan: TripPlan | null) => (plan ? plan.stops.map((s) => s.candidate.station.id).join('|') : '');

/** Mismo plan, recalculado sobre la ruta que pasa por sus paradas. */
export function planOnStopRoute(
  stopRoute: TripRoute, plan: TripPlan, stations: ChargerStation[], vehicle: Vehicle | null,
  myAdapters: ConnectorType[], startPct: number,
): TripPlan | null {
  return planTrip(stopRoute, stations, vehicle, myAdapters, startPct, undefined, {
    stopIds: plan.stops.map((s) => s.candidate.station.id),
  });
}

/** Plan completo: ruta directa → paradas → ruta por las paradas. Si la
 *  segunda ruta falla, se queda con la directa (mejor eso que nada). */
export async function planThroughStops(
  direct: TripRoute, from: Pt, to: Pt, stations: ChargerStation[], vehicle: Vehicle | null,
  myAdapters: ConnectorType[], startPct: number,
): Promise<{ route: TripRoute; plan: TripPlan } | null> {
  const plan = planTrip(direct, stations, vehicle, myAdapters, startPct);
  if (!plan) return null;
  if (!needsStopRoute(plan)) return { route: direct, plan };
  try {
    const via = plan.stops.map((s) => ({ lat: s.candidate.station.lat, lng: s.candidate.station.lng }));
    const route = await fetchTripRoute(from, to, via);
    const onRoute = planOnStopRoute(route, plan, stations, vehicle, myAdapters, startPct);
    return onRoute ? { route, plan: onRoute } : { route: direct, plan };
  } catch {
    return { route: direct, plan };
  }
}
