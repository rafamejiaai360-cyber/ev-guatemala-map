import type { ChargerStation, ConnectorType, Vehicle } from '../types';
import { haversineKm } from './geo';
import { chargeVia, type ChargeVia } from './compat';
import { workingConnectors } from './connectors';
import { stationKind } from './stationKind';

// Planificador de viaje eléctrico (dic 2026). Toda la lógica es local: recibe
// la ruta ya calculada (puntos con altura, del Worker → openrouteservice) y
// decide si el auto llega, dónde parar a cargar y cuánto tiempo.
// Es una ESTIMACIÓN: el consumo real cambia con velocidad, aire acondicionado,
// carga y clima. Por eso siempre se deja una reserva y la UI lo dice.

/** Punto de la ruta: lat, lng y altura en metros (de openrouteservice). */
export type RouteCoord = [number, number, number];

export interface TripRoute {
  distanceKm: number;
  durationMin: number;
  coords: RouteCoord[];
}

export interface TripOptions {
  /** % mínimo con el que nunca se planea llegar a ningún punto. */
  reservePct: number;
  /** % con el que se busca llegar al destino tras la última carga. */
  arrivePct: number;
}

/** Paradas ya elegidas (ids en orden): se evalúan sobre una ruta que pasa
 *  por ellas, en lugar de buscar paradas nuevas. */
export interface FixedStops { stopIds: string[] }

export const DEFAULT_OPTIONS: TripOptions = { reservePct: 10, arrivePct: 15 };

// ---- Modelo de consumo -----------------------------------------------------
// La autonomía oficial (WLTC/NEDC) es optimista en carretera: se usa el 80 %.
const RANGE_REAL_FACTOR = 0.8;
// Subir 1 m con ~1.800 kg: m·g·h = 0,0049 kWh, ÷ 0,9 de eficiencia.
const KWH_PER_M_UP = 0.0054;
// Al bajar se recupera menos de la mitad (frenado regenerativo).
const KWH_PER_M_DOWN = 0.0022;
// Sin batería confirmada en la ficha: ~0,15 kWh por km de autonomía oficial.
const KWH_PER_RANGE_KM = 0.15;
// Cada cuántos km se mide la altura (la altura de la ruta trae ruido fino).
const STEP_KM = 0.3;

// ---- Estaciones candidatas -------------------------------------------------
/** Máxima distancia en línea recta de la ruta para sugerir una estación
 *  (p. ej. Antigua queda a ~8 km de la Interamericana). El desvío se cobra en
 *  batería y tiempo, así que una lejana solo gana si de verdad conviene. */
const MAX_OFF_ROUTE_KM = 8;
/** Ida y vuelta por calle ≈ 1,3 × la distancia en línea recta, × 2. */
const DETOUR_FACTOR = 2.6;
/** Estados en los que se puede sugerir una parada. */
const USABLE_STATUS = new Set(['active', 'partial']);
/** Potencia promedio real: DC baja al acercarse al 80 %; AC la limita el
 *  cargador del auto (dato que aún no tenemos: se supone 7,4 kW). */
const DC_AVG_FACTOR = 0.7;
const DC_CAR_MAX_KW = 100;
const AC_CAR_MAX_KW = 7.4;
/** Hasta dónde conviene cargar: en DC, pasar del 80 % es muy lento. */
const DC_MAX_PCT = 80;
const AC_MAX_PCT = 95;
const MAX_STOPS = 6;

export interface TripVehicle {
  batteryKwh: number;
  rangeKm: number;
  /** false = batería estimada desde la autonomía (la ficha no la tiene). */
  batteryKnown: boolean;
  /** false = ficha sin conectores confirmados: no se puede afirmar dónde carga. */
  connectorsKnown: boolean;
  kwhPerKm: number;
}

export function tripVehicle(v: Vehicle | null): TripVehicle | null {
  if (!v || !(v.range_km > 0)) return null;
  const batteryKnown = !!v.battery_kwh && v.battery_kwh > 0;
  const batteryKwh = batteryKnown ? v.battery_kwh! : Math.round(v.range_km * KWH_PER_RANGE_KM);
  return {
    batteryKwh,
    rangeKm: v.range_km,
    batteryKnown,
    connectorsKnown: !!v.compatible_connectors?.length,
    kwhPerKm: batteryKwh / (v.range_km * RANGE_REAL_FACTOR),
  };
}

// ---- Perfil de la ruta ------------------------------------------------------
interface Profile {
  /** km acumulado, lat, lng, altura y energía acumulada (kWh) desde el inicio. */
  km: number[];
  lat: number[];
  lng: number[];
  ele: number[];
  kwh: number[];
}

function buildProfile(coords: RouteCoord[], car: TripVehicle, distanceKm: number): Profile {
  const p: Profile = { km: [0], lat: [coords[0][0]], lng: [coords[0][1]], ele: [coords[0][2] ?? 0], kwh: [0] };
  // La línea viene adelgazada (recorta curvas): se escala a la distancia real
  // por carretera que dio el servicio de rutas, para km y consumo.
  let raw = 0;
  for (let i = 1; i < coords.length; i++) raw += haversineKm(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  const f = distanceKm > 0 && raw > 0 ? distanceKm / raw : 1;
  let km = 0;
  let sinceLast = 0;
  for (let i = 1; i < coords.length; i++) {
    const [aLat, aLng] = coords[i - 1];
    const [lat, lng, ele] = coords[i];
    const d = haversineKm(aLat, aLng, lat, lng) * f;
    km += d;
    sinceLast += d;
    if (sinceLast < STEP_KM && i < coords.length - 1) continue;
    const last = p.km.length - 1;
    const dh = (ele ?? p.ele[last]) - p.ele[last];
    const e = car.kwhPerKm * (km - p.km[last]) + (dh > 0 ? KWH_PER_M_UP * dh : KWH_PER_M_DOWN * dh);
    p.km.push(km);
    p.lat.push(lat);
    p.lng.push(lng);
    p.ele.push(ele ?? p.ele[last]);
    // Bajar nunca "carga" más de lo que se gastaría en plano a esa velocidad.
    p.kwh.push(p.kwh[last] + Math.max(e, car.kwhPerKm * (km - p.km[last]) * 0.15));
    sinceLast = 0;
  }
  return p;
}

function nearestIndex(p: Profile, lat: number, lng: number): { idx: number; offKm: number } {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < p.km.length; i++) {
    // Descarte rápido por grados antes del cálculo exacto (0,08° ≈ 8,8 km).
    if (Math.abs(p.lat[i] - lat) > 0.08 || Math.abs(p.lng[i] - lng) > 0.08) continue;
    const d = haversineKm(p.lat[i], p.lng[i], lat, lng);
    if (d < bestD) { bestD = d; best = i; }
  }
  return { idx: best, offKm: bestD };
}

// ---- Resultado --------------------------------------------------------------
export interface Candidate {
  station: ChargerStation;
  idx: number;
  km: number;
  offKm: number;
  detourKm: number;
  via: ChargeVia;
  /** Potencia de la estación para este auto (la mayor de lo que puede usar). */
  stationKw: number;
  dc: boolean;
  /** Potencia promedio estimada de la carga. */
  avgKw: number;
}

export interface TripStop {
  candidate: Candidate;
  arrivePct: number;
  chargeToPct: number;
  chargeMin: number;
}

export interface TripPlan {
  kind: 'direct' | 'stops' | 'charge-first' | 'no-station';
  stops: TripStop[];
  /** % al llegar al destino (si el plan funciona). */
  arrivePct: number;
  totalKm: number;
  driveMin: number;
  chargeMin: number;
  /** Para 'charge-first': % con el que habría que salir. */
  needStartPct?: number;
  /** Para 'no-station': km donde la batería llega a la reserva. */
  runOutKm?: number;
  /** Serie para la gráfica: km, altura y batería (con saltos al cargar). */
  chart: { km: number; ele: number; pct: number }[];
  /** Estaciones en el camino que le sirven a este auto (para "Otras opciones"). */
  candidates: Candidate[];
  car: TripVehicle;
  startPct: number;
}

function avgPower(kw: number, dc: boolean) {
  return dc ? Math.min(kw, DC_CAR_MAX_KW) * DC_AVG_FACTOR : Math.min(kw, AC_CAR_MAX_KW);
}

/** Potencia que el auto puede usar en la estación y si es carga rápida. */
function usablePower(s: ChargerStation, vehicle: Vehicle | null, myAdapters: ConnectorType[], via: ChargeVia) {
  const car = vehicle?.compatible_connectors ?? [];
  const usable = workingConnectors(s).filter((c) => {
    if (via === 'unknown' || via === 'station-adapter') return true;
    if (via === 'native') return car.includes(c.type);
    if (via === 'my-adapter') return myAdapters.includes(c.type);
    return false;
  });
  const best = usable.reduce<{ kw: number; dc: boolean }>((m, c) => {
    const dc = c.level === 'DC';
    const eff = avgPower(c.power_kw || 0, dc);
    return eff > avgPower(m.kw, m.dc) ? { kw: c.power_kw || 0, dc } : m;
  }, { kw: 0, dc: false });
  return best;
}

export function findCandidates(
  coords: RouteCoord[], stations: ChargerStation[], vehicle: Vehicle | null, myAdapters: ConnectorType[], car: TripVehicle,
  distanceKm: number,
): { profile: Profile; candidates: Candidate[] } {
  const profile = buildProfile(coords, car, distanceKm);
  const candidates: Candidate[] = [];
  for (const s of stations) {
    if (!USABLE_STATUS.has(s.status)) continue;
    // Las residenciales se piden con anticipación ("Solicitar uso") y su
    // ubicación pública es aproximada: no se sugieren como parada automática.
    if (stationKind(s) === 'residential' || s.approximate) continue;
    const via = chargeVia(s, vehicle, myAdapters);
    if (via === null) continue;
    const { idx, offKm } = nearestIndex(profile, s.lat, s.lng);
    if (offKm > MAX_OFF_ROUTE_KM) continue;
    const { kw, dc } = usablePower(s, vehicle, myAdapters, via);
    if (!(kw > 0)) continue;
    candidates.push({
      station: s, idx, km: profile.km[idx], offKm, detourKm: offKm * DETOUR_FACTOR,
      via, stationKw: kw, dc, avgKw: avgPower(kw, dc),
    });
  }
  candidates.sort((a, b) => a.km - b.km);
  return { profile, candidates };
}

const ceil5 = (n: number) => Math.ceil(n / 5) * 5;

export function planTrip(
  route: TripRoute, stations: ChargerStation[], vehicle: Vehicle | null, myAdapters: ConnectorType[],
  startPct: number, opts: TripOptions = DEFAULT_OPTIONS, fixed?: FixedStops,
): TripPlan | null {
  const car = tripVehicle(vehicle);
  if (!car || route.coords.length < 2) return null;
  const { profile, candidates } = findCandidates(route.coords, stations, vehicle, myAdapters, car, route.distanceKm);
  const last = profile.km.length - 1;
  const pct = (kwh: number) => (kwh / car.batteryKwh) * 100;
  const legPct = (a: number, b: number) => pct(profile.kwh[b] - profile.kwh[a]);

  type Option = { c: Candidate; arrive: number; target: number; chargeMin: number; detourMin: number; finishes: boolean; reachKm: number; backPct: number };
  // Paradas posibles desde un punto con cierta batería: cuánto cargar en cada
  // una (lo justo para terminar, o hasta el tope que conviene) y cuánto tarda.
  const optionsFrom = (pos: number, b: number, first: boolean, used: Set<Candidate>): Option[] => candidates
    // La primera puede estar en la salida misma ("carga antes de salir");
    // las siguientes deben avanzar en el camino.
    .filter((c) => (first ? c.idx >= pos : c.km > profile.km[pos] + 2) && !used.has(c))
    .map((c) => {
      const backPct = pct((c.detourKm / 2) * car.kwhPerKm);
      const arrive = b - legPct(pos, c.idx) - backPct;
      const needToEnd = legPct(c.idx, last) + backPct + opts.arrivePct;
      const maxPct = c.dc ? DC_MAX_PCT : AC_MAX_PCT;
      const target = Math.max(arrive, Math.min(maxPct, ceil5(needToEnd)));
      const chargeMin = Math.round((((target - arrive) / 100) * car.batteryKwh / c.avgKw) * 60);
      const detourMin = (c.detourKm / 40) * 60;
      // Con lo cargado, ¿hasta qué km del camino alcanza (en plano)?
      const reachKm = c.km + (((target - backPct - opts.reservePct) / 100) * car.batteryKwh) / car.kwhPerKm;
      return { c, arrive, target, chargeMin, detourMin, finishes: target >= needToEnd - 0.5, reachKm, backPct };
    })
    .filter((o) => o.arrive >= opts.reservePct);

  // Búsqueda de planes completos: en cada paso se prueban las mejores
  // opciones (las que terminan el viaje y las que más avanzan) y se queda el
  // plan que menos tiempo agrega (cargas + desvíos). Pocas estaciones y pocas
  // paradas: son decenas de combinaciones, instantáneo en el teléfono.
  const BRANCH = 5;
  type Found = { stops: Option[]; time: number };
  const search = (pos: number, b: number, depth: number, used: Set<Candidate>): Found | null => {
    if (b - legPct(pos, last) >= opts.reservePct) return { stops: [], time: 0 };
    if (depth >= MAX_STOPS) return null;
    const opts2 = optionsFrom(pos, b, depth === 0, used);
    if (!opts2.length) return null;
    const cost = (o: Option) => o.chargeMin + o.detourMin;
    const finishing = opts2.filter((o) => o.finishes).sort((x, y) => cost(x) - cost(y)).slice(0, 3);
    const advancing = opts2.filter((o) => !o.finishes)
      .sort((x, y) => (y.reachKm - 0.5 * cost(y)) - (x.reachKm - 0.5 * cost(x))).slice(0, BRANCH);
    let best: Found | null = null;
    for (const o of [...finishing, ...advancing]) {
      const rest = o.finishes ? { stops: [], time: 0 } : search(o.c.idx, o.target - o.backPct, depth + 1, new Set(used).add(o.c));
      if (!rest) continue;
      const total = cost(o) + rest.time + 2; // +2 min por cada parada (entrar, conectar)
      if (!best || total < best.time) best = { stops: [o, ...rest.stops], time: total };
    }
    return best;
  };

  let kind: TripPlan['kind'];
  let needStartPct: number | undefined;
  let runOutKm: number | undefined;
  // Con paradas fijas (ruta que ya pasa por ellas): se recorren en orden,
  // cargando en cada una con la misma regla. Si alguna no aparece en esta
  // ruta, se planea de cero.
  const fixedFound = ((): Found | null => {
    if (!fixed?.stopIds.length) return null;
    const out: Option[] = [];
    let pos = 0;
    let b = startPct;
    for (const id of fixed.stopIds) {
      const c = candidates.find((x) => x.station.id === id && x.idx >= pos);
      if (!c) return null;
      const o = optionsFrom(pos, b, out.length === 0, new Set()).find((x) => x.c === c)
        ?? (() => {
          // Llega por debajo de la reserva: se muestra igual (es el plan real).
          const arrive = b - legPct(pos, c.idx);
          const maxPct = c.dc ? DC_MAX_PCT : AC_MAX_PCT;
          const target = Math.max(arrive, Math.min(maxPct, ceil5(legPct(c.idx, last) + opts.arrivePct)));
          return { c, arrive, target, chargeMin: Math.round((((target - arrive) / 100) * car.batteryKwh / c.avgKw) * 60), detourMin: 0, finishes: true, reachKm: c.km, backPct: 0 };
        })();
      out.push(o);
      pos = c.idx;
      b = o.target - o.backPct;
    }
    return { stops: out, time: 0 };
  })();
  const found = fixedFound ?? search(0, startPct, 0, new Set());
  const stops: TripStop[] = (found?.stops ?? []).map((o) => ({ candidate: o.c, arrivePct: o.arrive, chargeToPct: o.target, chargeMin: o.chargeMin }));
  if (found) {
    kind = stops.length ? 'stops' : 'direct';
  } else {
    // Sin plan posible. ¿Bastaría con salir con más batería?
    const fullPlan = startPct < 100 ? search(0, 100, 0, new Set()) : null;
    const first = candidates[0];
    const toFirst = first ? legPct(0, first.idx) + pct((first.detourKm / 2) * car.kwhPerKm) : Infinity;
    const need = Math.min(legPct(0, last), toFirst) + opts.reservePct;
    if (fullPlan && need <= 100) {
      kind = 'charge-first';
      needStartPct = Math.max(startPct + 5, Math.min(100, ceil5(need)));
    } else {
      kind = 'no-station';
      let i = 0;
      while (i < last && startPct - legPct(0, i + 1) >= opts.reservePct) i++;
      runOutKm = profile.km[i];
    }
  }
  // Batería al final, recorriendo el plan elegido.
  let pos = 0;
  let b = startPct;
  for (const st of stops) {
    pos = st.candidate.idx;
    b = st.chargeToPct - pct((st.candidate.detourKm / 2) * car.kwhPerKm);
  }

  const ok = kind === 'direct' || kind === 'stops';
  const arrivePct = ok ? b - legPct(pos, last) : 0;

  // Serie para la gráfica (~120 puntos), con el salto de cada carga.
  const chart: TripPlan['chart'] = [];
  const every = Math.max(1, Math.floor(profile.km.length / 120));
  let level = startPct;
  let from = 0;
  let stopI = 0;
  for (let i = 0; i <= last; i++) {
    const cur = level - legPct(from, i);
    const st = ok ? stops[stopI] : undefined;
    if (st && i === st.candidate.idx) {
      chart.push({ km: profile.km[i], ele: profile.ele[i], pct: st.arrivePct });
      chart.push({ km: profile.km[i], ele: profile.ele[i], pct: st.chargeToPct });
      level = st.chargeToPct - pct((st.candidate.detourKm / 2) * car.kwhPerKm);
      from = i;
      stopI++;
      continue;
    }
    if (i % every === 0 || i === last) chart.push({ km: profile.km[i], ele: profile.ele[i], pct: cur });
  }

  const detourKm = stops.reduce((t, s) => t + s.candidate.detourKm, 0);
  return {
    kind,
    stops: ok ? stops : [],
    arrivePct,
    totalKm: route.distanceKm + (ok ? detourKm : 0),
    // Desvío a ~40 km/h promedio (entrar y salir de la carretera).
    driveMin: route.durationMin + (ok ? (detourKm / 40) * 60 : 0),
    chargeMin: ok ? stops.reduce((t, s) => t + s.chargeMin, 0) : 0,
    needStartPct,
    runOutKm,
    chart,
    candidates,
    car,
    startPct,
  };
}

/** Estaciones cerca del destino (compatibles primero), para "Al llegar". */
export function stationsNear(
  lat: number, lng: number, stations: ChargerStation[], vehicle: Vehicle | null, myAdapters: ConnectorType[], radiusKm = 8,
) {
  return stations
    .filter((s) => USABLE_STATUS.has(s.status))
    .map((s) => ({ station: s, km: haversineKm(lat, lng, s.lat, s.lng), via: chargeVia(s, vehicle, myAdapters) }))
    .filter((x) => x.km <= radiusKm)
    .sort((a, b) => (a.via === null ? 1 : 0) - (b.via === null ? 1 : 0) || a.km - b.km)
    .slice(0, 5);
}

export function formatDuration(min: number) {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? `${h} h ${String(r).padStart(2, '0')} min` : `${r} min`;
}
