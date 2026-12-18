import { formatDuration, type TripPlan } from '../../utils/tripPlanner';
import { expectedPctAt } from '../../utils/tripFollow';

// Gráfica de batería del viaje (dic 2026). Rafa pidió que se viera como la
// del video: línea verde que se dibuja, etiquetas de salida, cada carga y
// llegada, y la altura del camino de fondo. Siguiendo el viaje marca dónde
// vas ("Tú") y, al decir tu batería real, la línea de lo que cambiaría.

const clamp = (v: number, a = 0, b = 100) => Math.max(a, Math.min(b, v));
const pct = (n: number) => `${Math.round(clamp(n))}%`;

type Pill = { x: number; y: number; text: string; tone: 'green' | 'ink' | 'blue'; above?: boolean };

export default function BatteryChart({ plan, hereKm, adjustPct, compact = false }: {
  plan: TripPlan;
  /** km donde va el usuario (siguiendo el viaje). */
  hereKm?: number | null;
  /** Batería que dice tener ahora: dibuja cómo cambiaría hasta la próxima parada o el destino. */
  adjustPct?: number | null;
  compact?: boolean;
}) {
  const pts = plan.chart;
  if (pts.length < 2) return null;
  const W = 340, H = compact ? 118 : 178, L = 30, R = 10, T = compact ? 18 : 30, B = 20;
  const w = W - L - R, h = H - T - B;
  const total = pts[pts.length - 1].km || 1;
  const eMin = Math.min(...pts.map((p) => p.ele));
  const eMax = Math.max(...pts.map((p) => p.ele), eMin + 200);
  const x = (km: number) => L + (clamp(km, 0, total) / total) * w;
  const ye = (e: number) => T + h - ((e - eMin) / (eMax - eMin)) * h * 0.55;
  const yb = (p: number) => T + h - (clamp(p) / 100) * h;
  const ele = `M${x(0)},${T + h} ${pts.map((p) => `L${x(p.km).toFixed(1)},${ye(p.ele).toFixed(1)}`).join(' ')} L${x(total)},${T + h} Z`;
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.km).toFixed(1)},${yb(p.pct).toFixed(1)}`).join(' ');
  const fill = `${line} L${x(total)},${T + h} L${x(0)},${T + h} Z`;
  const step = total > 300 ? 100 : total > 120 ? 50 : total > 40 ? 20 : total > 15 ? 5 : 2;
  const ticks: number[] = [];
  for (let k = 0; k <= total - step * 0.4; k += step) ticks.push(k);
  const ok = plan.kind === 'direct' || plan.kind === 'stops';
  const end = pts[pts.length - 1];

  const pills: Pill[] = [];
  if (!compact) {
    pills.push({ x: x(0), y: yb(plan.startPct), text: `Sales ${pct(plan.startPct)}`, tone: 'ink', above: false });
    plan.stops.forEach((s) => pills.push({ x: x(s.candidate.km), y: yb(s.chargeToPct), text: `⚡ ${formatDuration(s.chargeMin)} → ${pct(s.chargeToPct)}`, tone: 'green', above: true }));
    if (ok) pills.push({ x: x(total), y: yb(end.pct), text: `Llegas ${pct(end.pct)}`, tone: 'green', above: true });
  }

  const here = hereKm != null ? clamp(hereKm, 0, total) : null;
  const herePct = here != null ? expectedPctAt(plan, here) : null;
  if (here != null && herePct != null && adjustPct == null) pills.push({ x: x(here), y: yb(herePct), text: `Tú ≈ ${pct(herePct)}`, tone: 'blue', above: !compact ? false : true });

  // Batería real que dijo el usuario: misma pendiente, corrida, hasta la próxima carga o el destino.
  let adjust: string | null = null;
  if (here != null && herePct != null && adjustPct != null) {
    const nextStop = plan.stops.find((s) => s.candidate.km > here + 0.05);
    const until = nextStop ? nextStop.candidate.km : total;
    const delta = adjustPct - herePct;
    const seg = pts.filter((p) => p.km > here && p.km < until);
    const at = [{ km: here, pct: herePct }, ...seg, { km: until, pct: expectedPctAt(plan, until - 0.001) }];
    adjust = at.map((p, i) => `${i ? 'L' : 'M'}${x(p.km).toFixed(1)},${yb(p.pct + delta).toFixed(1)}`).join(' ');
    pills.push({ x: x(until), y: yb(at[at.length - 1].pct + delta), text: `≈ ${pct(at[at.length - 1].pct + delta)}`, tone: 'blue', above: true });
  }

  return (
    <div className={`m-bchart${compact ? ' compact' : ''}`}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Batería estimada en el camino">
        <defs>
          <linearGradient id="bc-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: 'var(--green)', stopOpacity: 0.32 }} />
            <stop offset="1" style={{ stopColor: 'var(--green)', stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        {[0, 50, 100].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={yb(v)} y2={yb(v)} className="grid" />
            <text x={L - 5} y={yb(v) + 3} textAnchor="end" className="ax">{v}%</text>
          </g>
        ))}
        <path d={ele} className="ele" />
        <line x1={L} x2={W - R} y1={yb(10)} y2={yb(10)} className="res" />
        {!compact && <text x={W - R} y={yb(10) - 3} className="res-t" textAnchor="end">reserva 10%</text>}
        <path d={fill} className="fill" />
        <path d={line} className="bat" pathLength={1} />
        {plan.stops.map((s) => (
          <g key={s.candidate.station.id} className="stop">
            <circle cx={x(s.candidate.km)} cy={yb(s.chargeToPct)} r={6.5} />
            <path d="M0.6-4.2-2.6 0.6H-0.2L-0.8 4.2 2.6-0.6H0.2Z" transform={`translate(${x(s.candidate.km)} ${yb(s.chargeToPct)})`} />
          </g>
        ))}
        {ok && <circle cx={x(total)} cy={yb(end.pct)} r={4.5} className="endpt" />}
        {here != null && herePct != null && (
          <g className="here">
            <line x1={x(here)} x2={x(here)} y1={T} y2={T + h} />
            <circle cx={x(here)} cy={yb(herePct)} r={9} className="halo" />
            <circle cx={x(here)} cy={yb(herePct)} r={4.5} />
          </g>
        )}
        {adjust && <path d={adjust} className="adj" />}
        {ticks.map((k) => <text key={k} x={x(k)} y={H - 5} textAnchor="middle" className="ax">{k} km</text>)}
        <text x={x(total)} y={H - 5} textAnchor="end" className="ax">{Math.round(total)} km</text>
        {placePills(pills, L, W - R, T + h).map((p, i) => (
          <g key={i} className={`pill ${p.tone}`}>
            <rect x={p.px} y={p.py} width={p.tw} height={17} rx={8.5} />
            <text x={p.px + p.tw / 2} y={p.py + 12} textAnchor="middle">{p.text}</text>
          </g>
        ))}
      </svg>
      {!compact && (
        <div className="cap">
          <span><i className="b" />batería estimada</span>
          <span><i className="e" />altura del camino ({Math.round(eMin).toLocaleString('es-GT')}–{Math.round(eMax).toLocaleString('es-GT')} m)</span>
        </div>
      )}
    </div>
  );
}

// Coloca las etiquetas sin que se encimen: si choca con una ya puesta prueba
// del otro lado del punto, luego un escalón más arriba/abajo; si no cabe, se omite.
function placePills(pills: Pill[], left: number, right: number, bottom: number) {
  const placed: (Pill & { px: number; py: number; tw: number })[] = [];
  const hit = (a: { px: number; py: number; tw: number }) =>
    placed.some((b) => a.px < b.px + b.tw + 3 && b.px < a.px + a.tw + 3 && a.py < b.py + 19 && b.py < a.py + 19);
  for (const p of pills) {
    const tw = p.text.length * 5.3 + 14;
    const px = Math.max(left - 4, Math.min(right - tw + 4, p.x - tw / 2));
    const up = (n: number) => Math.max(1, p.y - 25 - n * 20);
    const down = (n: number) => Math.min(bottom - 18, p.y + 9 + n * 20);
    const tries = p.above ? [up(0), down(0), up(1), down(1)] : [down(0), up(0), down(1), up(1)];
    for (const py of tries) {
      const r = { px, py, tw };
      if (!hit(r)) { placed.push({ ...p, ...r }); break; }
    }
  }
  return placed;
}
