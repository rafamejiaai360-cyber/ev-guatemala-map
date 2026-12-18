import { haversineKm } from './geo';
import type { TripPlan, TripRoute, TripStop } from './tripPlanner';

// "Seguir mi viaje" (dic 2026): con el viaje planeado y el modo ruta
// encendido, ubica al usuario sobre la ruta y dice cuánto falta para la
// próxima parada o el destino, y con cuánta batería llegaría. Todo en el
// teléfono: la ubicación no sale de aquí.

/** km acumulado de cada punto de la ruta, escalado a la distancia por
 *  carretera (igual que el perfil del planificador, para que coincidan). */
export function routeKm(route: TripRoute): number[] {
  const c = route.coords;
  const out = [0];
  for (let i = 1; i < c.length; i++) out.push(out[i - 1] + haversineKm(c[i - 1][0], c[i - 1][1], c[i][0], c[i][1]));
  const raw = out[out.length - 1];
  const f = route.distanceKm > 0 && raw > 0 ? route.distanceKm / raw : 1;
  return out.map((k) => k * f);
}

export interface RoutePosition {
  /** Segmento más cercano (de idx a idx+1). */
  idx: number;
  /** km recorridos sobre la ruta. */
  km: number;
  /** Distancia en línea recta a la ruta. */
  offKm: number;
}

/** Punto de la ruta más cercano al usuario, midiendo contra cada tramo (la
 *  línea trae pocos puntos en rectas largas: medir solo contra los puntos
 *  daría "fuera de ruta" en plena carretera). */
export function locateOnRoute(route: TripRoute, cum: number[], lat: number, lng: number): RoutePosition {
  const c = route.coords;
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.57;
  let best: RoutePosition = { idx: 0, km: 0, offKm: Infinity };
  for (let i = 0; i < c.length - 1; i++) {
    const ax = (c[i][1] - lng) * kx; const ay = (c[i][0] - lat) * ky;
    const bx = (c[i + 1][1] - lng) * kx; const by = (c[i + 1][0] - lat) * ky;
    // Descarte rápido: tramo lejos de más de 10 km en ambos extremos.
    if (Math.min(Math.abs(ax), Math.abs(bx)) > 10 && Math.sign(ax) === Math.sign(bx)) continue;
    if (Math.min(Math.abs(ay), Math.abs(by)) > 10 && Math.sign(ay) === Math.sign(by)) continue;
    const dx = bx - ax; const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const px = ax + t * dx; const py = ay + t * dy;
    const d = Math.sqrt(px * px + py * py);
    if (d < best.offKm) best = { idx: i, km: cum[i] + t * (cum[i + 1] - cum[i]), offKm: d };
  }
  return best;
}

/** Batería estimada en un km del camino según el plan (con las cargas). */
export function expectedPctAt(plan: TripPlan, km: number): number {
  const ch = plan.chart;
  if (!ch.length) return plan.startPct;
  let i = 0;
  while (i < ch.length - 1 && ch[i + 1].km <= km) i++;
  const a = ch[i];
  const b = ch[i + 1];
  if (!b || b.km <= a.km) return a.pct;
  return a.pct + ((km - a.km) / (b.km - a.km)) * (b.pct - a.pct);
}

export type NextTarget =
  | { kind: 'stop'; stop: TripStop; index: number; kmLeft: number }
  | { kind: 'dest'; kmLeft: number };

/** Margen para dar por pasada una parada (la estación puede quedar a un lado). */
const PASSED_KM = 1;

export function nextTarget(plan: TripPlan, totalKm: number, km: number): NextTarget {
  const i = plan.stops.findIndex((s) => s.candidate.km > km - PASSED_KM);
  if (i >= 0) {
    const s = plan.stops[i];
    return { kind: 'stop', stop: s, index: i, kmLeft: Math.max(0, s.candidate.km - km) + s.candidate.offKm };
  }
  return { kind: 'dest', kmLeft: Math.max(0, totalKm - km) };
}

/** Parada que el usuario dejó atrás hace poco (para preguntarle si cargó). */
export function lastPassedStop(plan: TripPlan, km: number): TripStop | null {
  const passed = plan.stops.filter((s) => s.candidate.km <= km - PASSED_KM);
  return passed[passed.length - 1] ?? null;
}

/** Lo que falta de la ruta desde un punto, como ruta nueva (para recalcular
 *  el plan con la batería real sin pedir otra ruta al servicio). */
export function remainingRoute(route: TripRoute, cum: number[], pos: RoutePosition, lat: number, lng: number): TripRoute {
  const total = cum[cum.length - 1] || route.distanceKm;
  const left = Math.max(0, total - pos.km);
  const nextEle = route.coords[pos.idx + 1]?.[2] ?? route.coords[pos.idx][2];
  return {
    distanceKm: left,
    durationMin: total > 0 ? Math.round(route.durationMin * (left / total)) : 0,
    coords: [[lat, lng, nextEle], ...route.coords.slice(pos.idx + 1)],
  };
}
