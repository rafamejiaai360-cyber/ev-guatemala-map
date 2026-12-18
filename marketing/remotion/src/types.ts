export type Cam = { t?: number; s?: number; fx?: number; fy?: number; at?: [number, number] };
export type Overlay = { t0: number; t1?: number; anim?: 'up' | 'left' | 'pop' | 'rise' | 'fade' | 'none'; inDur?: number; carry?: boolean; origin?: string; sound?: string; x?: number; y?: number; w?: number; h?: number; html: string };
export type Scene = {
  type: 'hook' | 'phone' | 'text' | 'outro' | 'chart'; dur: number; title?: string; shot?: string;
  titleAt?: number; stagger?: number; lineDelay?: number; dimLines?: number; keepTitle?: boolean;
  car?: { battery?: number }; cam?: Cam[]; badge?: { icon?: string; text: string; t0?: number };
  highlights?: { t0: number; t1?: number; x: number; y: number; w: number; h: number; r?: number }[];
  taps?: { t: number; x: number; y: number }[];
  pulses?: { t0: number; t1?: number; x: number; y: number; color?: string }[];
  overlays?: Overlay[]; tagline?: string; cta?: string; url?: string;
  notify?: { t0: number; title: string; text?: string; app?: string; y?: number }; qrUrl?: string;
  pinAt?: number; trip?: TripHookCfg; sfx?: { t: number; type: string }[]; qrLabel?: string; bg?: { src: string; until?: number; dim?: number }; words?: { w: string; s: number; e: number }[]; captions?: boolean; chart?: ChartCfg; callouts?: Callout[]; swipe?: boolean; ctaAt?: number; urlAt?: number; voice?: string; voiceAt?: number;
};
export type VideoProps = { name: string; css?: string; audio?: string; qr?: string; captions?: boolean; scenes: Scene[] };
export type TripHookCfg = { from: string; to: string; startPct: number; chargeTo: number; endPct: number; chargeLabel?: string; arriveLabel?: string;
  routeAt?: number; chargeAt?: number; departAt?: number; arriveAt?: number };
export type Callout = { t0: number; t1?: number; x: number; y: number; text: string; icon?: 'check' | 'bolt' | 'pin' | 'car' | 'star' | 'phone' | 'user'; align?: 'left' | 'right' | 'center' };
/** Gráfica animada de batería: puntos [km, %]; la carga es un salto en el mismo km. */
export type ChartCfg = { totalKm: number; pts: [number, number][]; elev?: number[]; reserve?: number; chargeLabel?: string; arriveLabel?: string; startLabel?: string;
  drawAt?: number; chargeAt?: number; chargeEnd?: number; arriveAt?: number };
