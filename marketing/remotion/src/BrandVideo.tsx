/*
  Motor de videos de EV Guatemala en Remotion (dic 2026, versión 2).
  Lee el mismo video.json que el video-kit (marketing/video-kit/README.md),
  con el estilo de marca (fondo casi negro, verde #22c55e, Inter extra
  negrita) llevado a más calidad: 60 cuadros por segundo, teléfono realista
  en 3D, luz de fondo en movimiento, títulos con resorte, contornos que se
  dibujan, notificación en el gancho y cierre con código QR.
  No se edita para cada video: cada video es su video.json.
*/
import React from 'react';
import { AbsoluteFill, Img, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import type { Cam, Callout, ChartCfg, Scene, TripHookCfg, VideoProps } from './types';
import { sceneAt, timeline } from './timeline';

const SW = 1170, SH = 2532, BEZ = 22;
const TRANS = 0.6;
const BG = '#050906', GREEN = '#22c55e', LOGO = '#16a34a', MUTED = 'rgba(255,255,255,.72)';

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const eo = (x: number) => 1 - Math.pow(1 - x, 3);
const eo5 = (x: number) => 1 - Math.pow(1 - x, 5);
const eio = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const p = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const vis = (o: number): React.CSSProperties => ({ opacity: o, visibility: o <= 0.001 ? 'hidden' : 'visible' });

const DEF = { s: 0.66, fx: 0.5, fy: 0, at: [540, 560] as [number, number] };
type C = typeof DEF;
const mix = (a: C, b: C, k: number): C => ({ s: lerp(a.s, b.s, k), fx: lerp(a.fx, b.fx, k), fy: lerp(a.fy, b.fy, k), at: [lerp(a.at[0], b.at[0], k), lerp(a.at[1], b.at[1], k)] });
function camOf(s: Scene, tau: number): C {
  const ks = (s.cam || [{}]).map((k: Cam) => ({ t: 0, ...DEF, ...k }));
  if (tau <= ks[0].t) return ks[0];
  for (let i = 0; i < ks.length - 1; i++) if (tau < ks[i + 1].t) return mix(ks[i], ks[i + 1], eio(p(tau, ks[i].t, ks[i + 1].t)));
  return ks[ks.length - 1];
}
const hasPhone = (s?: Scene) => s?.type === 'phone';

type Word = { w: string; g: boolean; l: number; sub?: boolean; space?: boolean; br?: boolean };
function words(txt?: string): Word[] {
  if (!txt) return [];
  const [main, sub] = txt.split('||');
  const out: Word[] = [];
  let g = false;
  main.split('\n').forEach((line, L) => {
    for (const part of line.split(/(\*)/)) {
      if (part === '*') { g = !g; continue; }
      for (const w of part.split(/(\s+)/)) if (w) out.push({ w, g, l: L, space: /^\s+$/.test(w) });
    }
    out.push({ w: '', g: false, l: L, br: true });
  });
  if (sub) out.push({ w: sub, g: false, l: main.split('\n').length, sub: true });
  return out;
}

let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const DOTS = Array.from({ length: 34 }, () => ({ x: rnd() * 1080, y: 200 + rnd() * 1700, sp: 10 + rnd() * 30, ph: rnd() * 6.28, sz: 0.5 + rnd() * 1.2 }));

const Bolt = ({ size, fill = '#fff' }: { size: number; fill?: string }) => (
  <svg viewBox="0 0 24 24" fill={fill} style={{ width: size, height: size }}><path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z" /></svg>
);

export const BrandVideo: React.FC<VideoProps> = (V) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const T = frame / fps;
  const SC = timeline(V.scenes);
  const s = sceneAt(SC, T);
  const tau = T - s.start;
  const prev = SC[s.i - 1];
  const base = `videos/${V.name}/`;
  const spr = (t0: number, damping = 18, mass = 0.9) => spring({ frame: (tau - t0) * fps, fps, config: { damping, mass, stiffness: 120 } });

  // ---- Teléfono + cámara ----
  const inK = hasPhone(s) ? (prev && hasPhone(prev) ? 1 : eo5(p(tau, 0, 1.0))) : 0;
  const outPh = hasPhone(s) ? 0 : prev && hasPhone(prev) ? eo(p(tau, 0, 0.5)) : 1;
  let cam: C = hasPhone(s) ? camOf(s, tau) : prev && hasPhone(prev) ? camOf(prev, prev.dur) : DEF;
  if (hasPhone(s) && prev && hasPhone(prev) && tau < TRANS) cam = mix(camOf(prev, prev.dur), cam, eio(tau / TRANS));
  const x = cam.at[0] - (BEZ + cam.fx * SW) * cam.s;
  const y = cam.at[1] - (BEZ + cam.fy * SH) * cam.s + (1 - inK) * 760 + outPh * 520;
  const phoneO = hasPhone(s) ? Math.min(1, inK * 1.4) : 1 - outPh;
  const topfadeO = clamp((470 - y) / 160) * (hasPhone(s) ? 1 : 1 - outPh);
  // 3D: entra inclinado y se endereza; luego flota muy leve
  const curShot = hasPhone(s) ? s.shot : prev?.shot;
  const prevShot = prev?.shot;
  const shots = [...new Set(SC.map((q) => q.shot).filter(Boolean))] as string[];
  const glare = hasPhone(s) && !(prev && hasPhone(prev)) ? p(tau, 0.35, 1.5) : -1;

  // ---- Título ----
  const ws = words(s.title);
  const outK = s.keepTitle ? 0 : eo(p(tau, s.dur - 0.4, s.dur));
  const titleAt = s.titleAt ?? 0.15, stagger = s.stagger ?? 0.075, lineDelay = s.lineDelay ?? 0, dimLines = s.dimLines ?? 0;
  let wi = 0;

  // ---- Luz de fondo en movimiento ----
  const gy = (q?: Scene) => (q?.type === 'outro' ? 900 : q?.type === 'hook' ? 1250 : 1150);
  const glowY = prev ? lerp(gy(prev), gy(s), eio(p(tau, 0, 0.9))) : gy(s);
  const b1x = 540 + Math.sin(T * 0.35) * 220, b1y = glowY + Math.cos(T * 0.28) * 120;
  const b2x = 540 + Math.cos(T * 0.22 + 2) * 300, b2y = glowY - 250 + Math.sin(T * 0.31 + 1) * 180;

  return (
    <AbsoluteFill style={{ background: BG, fontFamily: 'Inter', color: '#fff', overflow: 'hidden' }}>
      {V.css ? <style>{V.css}</style> : null}
      {V.audio ? <Audio src={staticFile(base + V.audio)} /> : null}

      {/* Fondo: dos luces verdes que se mueven lento + viñeta */}
      <div style={{ position: 'absolute', left: b1x - 800, top: b1y - 700, width: 1600, height: 1400, borderRadius: '50%',
        background: 'radial-gradient(closest-side, rgba(34,197,94,.24), rgba(34,197,94,.07) 55%, transparent)', opacity: s.type === 'text' ? 0.6 : 1 }} />
      <div style={{ position: 'absolute', left: b2x - 500, top: b2y - 500, width: 1000, height: 1000, borderRadius: '50%',
        background: 'radial-gradient(closest-side, rgba(16,185,129,.10), transparent)' }} />
      <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(ellipse 90% 70% at 50% 55%, transparent 55%, rgba(0,0,0,.55) 100%)', zIndex: 3 }} />

      {/* Video de fondo (B-roll) de la escena: fuerte al inicio y luego tenue */}
      {SC.filter((S) => S.bg).map((S) => {
        const tt = T - S.start;
        if (tt < -0.1 || tt > S.dur + 0.1) return null;
        const until = S.bg!.until ?? S.dur, dim = S.bg!.dim ?? 0;
        const o = Math.min(eo(p(tt, 0, 0.5)), lerp(1, dim, eio(p(tt, until, until + 0.7))), 1 - eo(p(tt, S.dur - 0.45, S.dur)));
        return (
          <Sequence key={'bg' + S.i} from={Math.round(S.start * fps)} durationInFrames={Math.round(S.dur * fps)} layout="none">
            <div style={{ position: 'absolute', inset: 0, zIndex: 2, ...vis(o) }}>
              <OffthreadVideo src={staticFile(base + S.bg!.src)} muted style={{ width: 1080, height: 1920, objectFit: 'cover', transform: `scale(${1.04 + 0.05 * p(tt, 0, S.dur)})` }} />
              <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(rgba(5,9,6,.78) 0, rgba(5,9,6,.15) 32%, rgba(5,9,6,.1) 60%, rgba(5,9,6,.7) 100%)' }} />
            </div>
          </Sequence>
        );
      })}

      {s.type === 'hook' && s.trip ? <TripHook tau={tau} dur={s.dur} c={s.trip} /> : null}
      {s.type === 'hook' && !s.trip ? <MapHook tau={tau} dur={s.dur} pinAt={s.pinAt ?? 1.6} /> : null}
      {s.type === 'hook' && s.notify ? <Notify n={s.notify} tau={tau} dur={s.dur} spr={spr} /> : null}

      {/* Sombra del teléfono sobre el fondo */}
      <div style={{ position: 'absolute', left: 140, width: 800, height: 220, top: Math.min(1820, y + 1500 * cam.s), borderRadius: '50%',
        background: 'radial-gradient(closest-side, rgba(0,0,0,.55), transparent)', zIndex: 8, ...vis(phoneO * 0.8) }} />

      {/* Teléfono */}
      <div style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', zIndex: 10, transform: `translate(${x}px, ${y}px) scale(${cam.s})`, ...vis(phoneO) }}>
        <div style={{ transformOrigin: '50% 20%', transform: `translateY(${Math.sin(T * 0.9) * 10}px) scale(${0.9 + 0.1 * inK})` }}>
          {/* Botones laterales */}
          <div style={{ position: 'absolute', left: -9, top: 420, width: 12, height: 130, borderRadius: 6, background: 'linear-gradient(90deg,#3a3d40,#1b1d1f)' }} />
          <div style={{ position: 'absolute', left: -9, top: 600, width: 12, height: 220, borderRadius: 6, background: 'linear-gradient(90deg,#3a3d40,#1b1d1f)' }} />
          <div style={{ position: 'absolute', right: -9, top: 640, width: 12, height: 300, borderRadius: 6, background: 'linear-gradient(270deg,#3a3d40,#1b1d1f)' }} />
          <div style={{ borderRadius: 160, padding: BEZ, background: 'linear-gradient(145deg,#4a4e52 0%,#1c1e20 18%,#0e0f10 50%,#24272a 82%,#55595d 100%)',
            boxShadow: '0 0 0 2px #0a0b0c, inset 0 0 0 2px rgba(255,255,255,.10), 0 90px 180px rgba(0,0,0,.6), 0 0 120px rgba(34,197,94,.10)' }}>
            <div style={{ position: 'relative', width: SW, height: SH, borderRadius: 138, overflow: 'hidden', background: '#fff', boxShadow: '0 0 0 10px #000' }}>
              {shots.map((name) => {
                let o = 0;
                const changing = hasPhone(s) && !!prevShot && prevShot !== curShot && !!prev && hasPhone(prev);
                const sw = changing && s.swipe !== false ? eo5(p(tau, 0, 0.5)) : 1;
                let tx = 0;
                if (name === curShot) { o = changing && s.swipe === false ? eo(p(tau, 0, 0.3)) : 1; tx = (1 - sw) * SW; }
                else if (name === prevShot && changing) { o = 1; tx = -sw * SW * 0.3; }
                return <Img key={name} src={staticFile(base + name)} style={{ position: 'absolute', left: 0, top: 0, width: SW, height: SH, zIndex: name === curShot ? 2 : 1,
                  transform: tx ? `translateX(${tx}px)` : undefined, boxShadow: tx > 0 ? '-30px 0 60px rgba(0,0,0,.25)' : undefined, ...vis(o) }} />;
              })}
              {SC.map((S) => {
                const keep = new Set((s.overlays || []).map((o) => o.html));
                const active = S === s, fading = S === prev && hasPhone(s) && tau < 0.3;
                if (!active && !fading) return null;
                const tt = active ? tau : S.dur + tau;
                return (
                  <React.Fragment key={S.i}>
                    {(S.overlays || []).map((o, j) => {
                      if (fading && keep.has(o.html)) return null;
                      const persists = active && !!prev && (prev.overlays || []).some((q) => q.html === o.html);
                      if (persists || o.anim === 'none') return <div key={'o' + j} dangerouslySetInnerHTML={{ __html: o.html }} style={{ position: 'absolute', zIndex: 5, left: o.x || 0, top: o.y || 0, width: o.w || SW, height: o.h || 'auto' }} />;
                      const t1 = o.t1 ?? S.dur + (o.carry ? 99 : 0.3);
                      const q = spring({ frame: (tt - o.t0) * fps, fps, config: { damping: o.anim === 'pop' ? 14 : 22, stiffness: 140 } });
                      const qo = 1 - eo(p(tt, t1 - 0.3, t1));
                      const qin = clamp(q);
                      let o2 = Math.min(qin * 1.6, qo), tf = '';
                      if (o.anim === 'up') { o2 = tt < o.t0 ? 0 : qo; tf = `translateY(${(1 - q) * 1600}px)`; }
                      else if (o.anim === 'left') { o2 = tt < o.t0 ? 0 : qo; tf = `translateX(${(1 - q) * 1170}px)`; }
                      else if (o.anim === 'pop') tf = `scale(${0.82 + 0.18 * q}) translateY(${(1 - q) * 30}px)`;
                      else if (o.anim === 'rise') tf = `translateY(${(1 - q) * 50}px)`;
                      return <div key={'o' + j} dangerouslySetInnerHTML={{ __html: o.html }} style={{ position: 'absolute', zIndex: 5, left: o.x || 0, top: o.y || 0, width: o.w || SW, height: o.h || 'auto',
                        transformOrigin: o.origin || '50% 50%', transform: tf, ...vis(o2) }} />;
                    })}
                    {active && (S.highlights || []).map((h, j) => {
                      const end = h.t1 ?? S.dur;
                      const draw = eio(p(tau, h.t0, h.t0 + 0.55));
                      const k = Math.min(p(tau, h.t0, h.t0 + 0.15), 1 - eo(p(tau, end - 0.3, end)));
                      const r = h.r ?? 44, pad = 10;
                      return (
                        <svg key={'h' + j} width={h.w + pad * 2} height={h.h + pad * 2} style={{ position: 'absolute', zIndex: 6, left: h.x - pad, top: h.y - pad, overflow: 'visible', ...vis(k) }}>
                          <rect x={pad} y={pad} width={h.w} height={h.h} rx={r} fill={`rgba(34,197,94,${0.07 * draw})`} />
                          <rect x={pad} y={pad} width={h.w} height={h.h} rx={r} fill="none" stroke="rgba(34,197,94,.35)" strokeWidth={26} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - draw} style={{ filter: 'blur(14px)' }} />
                          <rect x={pad} y={pad} width={h.w} height={h.h} rx={r} fill="none" stroke={GREEN} strokeWidth={9} strokeLinecap="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - draw} />
                        </svg>
                      );
                    })}
                    {active && (S.taps || []).flatMap((k, j) => [0, 0.12].map((d, n) => {
                      const q = (tau - k.t - d) / 0.7;
                      if (q < 0 || q > 1) return null;
                      return <div key={`t${j}-${n}`} style={{ position: 'absolute', zIndex: 7, left: k.x, top: k.y, width: 150, height: 150, margin: '-75px 0 0 -75px', borderRadius: '50%',
                        border: `${n ? 5 : 8}px solid ${GREEN}`, background: n ? 'transparent' : `rgba(34,197,94,${0.25 * (1 - q)})`, transform: `scale(${0.35 + eo(q) * 1.6})`, ...vis(1 - q) }} />;
                    }))}
                    {active && (S.pulses || []).map((k, j) => [0, 1].map((n) => {
                      if (!(tau > k.t0 && tau < (k.t1 ?? S.dur))) return null;
                      const q = ((tau - k.t0) / 1.4 + n * 0.5) % 1;
                      return <div key={`p${j}-${n}`} style={{ position: 'absolute', zIndex: 7, left: k.x, top: k.y, width: 120, height: 120, margin: '-60px 0 0 -60px', borderRadius: '50%',
                        border: `8px solid ${k.color || GREEN}`, transform: `scale(${0.6 + q * 2.4})`, ...vis((1 - q) * 0.9) }} />;
                    }))}
                  </React.Fragment>
                );
              })}
              {/* Reflejo de vidrio: un barrido al entrar + brillo fijo muy suave */}
              <div style={{ position: 'absolute', inset: 0, zIndex: 9, pointerEvents: 'none', background: 'linear-gradient(125deg, rgba(255,255,255,.10) 0%, rgba(255,255,255,0) 28%)' }} />
              {glare >= 0 && glare < 1 ? <div style={{ position: 'absolute', zIndex: 9, top: -600, left: lerp(-900, 1700, eio(glare)), width: 360, height: 3800, rotate: '22deg',
                background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.22), transparent)' }} /> : null}
            </div>
          </div>
        </div>
      </div>

      <div style={{ position: 'absolute', left: 0, top: 0, width: 1080, height: 660, zIndex: 20, background: `linear-gradient(${BG} 0, ${BG} 390px, rgba(5,9,6,0) 660px)`, ...vis(topfadeO) }} />

      {s.badge && hasPhone(s) ? (() => {
        const t0 = s.badge.t0 ?? 0.4;
        const k = Math.min(spr(t0, 16), 1 - eo(p(tau, s.dur - 0.3, s.dur)));
        return <div style={{ position: 'absolute', left: 540, top: Math.max(y - 96, 430), zIndex: 25, whiteSpace: 'nowrap', padding: '16px 30px', borderRadius: 999, background: 'rgba(20,22,21,.92)',
          border: '2px solid rgba(34,197,94,.35)', boxShadow: '0 10px 40px rgba(0,0,0,.5)', fontSize: 32, fontWeight: 600, transform: `translateX(-50%) translateY(${(1 - k) * 16}px) scale(${0.94 + 0.06 * k})`, ...vis(clamp(k)) }}>
          <span style={{ color: GREEN, marginRight: 12 }}>{s.badge.icon || '●'}</span>{s.badge.text}</div>;
      })() : null}

      {/* Título: palabra por palabra con resorte, de borroso a nítido; verde con brillo */}
      <div style={{ position: 'absolute', left: 60, right: 60, top: s.type === 'hook' || s.type === 'text' ? 300 : 150, textAlign: 'center', fontSize: 88, fontWeight: 800, lineHeight: 1.16, letterSpacing: '-.03em', zIndex: 30 }}>
        {ws.map((w, n) => {
          if (w.br) return <br key={n} />;
          if (w.space) return <span key={n} style={{ whiteSpace: 'pre' }}>{w.w}</span>;
          const k = wi++;
          const start = titleAt + k * stagger + w.l * lineDelay + (w.sub ? 0.25 : 0);
          const q = spr(start, 16, 0.8);
          const qc = clamp(q);
          const dimAt = titleAt + dimLines * lineDelay;
          const dim = w.l < dimLines ? eo(p(tau, dimAt, dimAt + 0.5)) : 0;
          return <span key={n} style={{ display: w.sub ? 'block' : 'inline-block', whiteSpace: 'pre', color: w.g ? GREEN : w.sub ? MUTED : '#fff',
            textShadow: w.g ? `0 0 ${36 * qc}px rgba(34,197,94,.45)` : 'none',
            ...(w.sub ? { fontSize: 50, fontWeight: 600, lineHeight: 1.3, letterSpacing: '-.01em', marginTop: 20 } : {}),
            opacity: qc * (1 - outK) * (1 - 0.68 * dim), filter: `blur(${(1 - qc) * 12 + outK * 12}px)`,
            transform: `translateY(${(1 - q) * 46 - outK * 20}px) scale(${0.96 + 0.04 * qc})` }}>{w.w}</span>;
        })}
      </div>

      {s.type === 'chart' && s.chart ? <BatteryChart c={s.chart} tau={tau} dur={s.dur} T={T} /> : null}
      {(s.callouts || []).map((c, j) => <CalloutPill key={'c' + j} c={c} tau={tau} dur={s.dur} T={T} spr={spr} />)}

      {V.captions !== false && s.captions !== false && s.words?.length ? <Captions s={s} tau={tau} /> : null}

      {s.type === 'outro' ? <Outro s={s} tau={tau} T={T} spr={spr} qr={V.qr} /> : null}
    </AbsoluteFill>
  );
};

type Spr = (t0: number, damping?: number, mass?: number) => number;

const Notify: React.FC<{ n: NonNullable<Scene['notify']>; tau: number; dur: number; spr: Spr }> = ({ n, tau, dur, spr }) => {
  const q = spr(n.t0, 15);
  const k = Math.min(clamp(q * 1.5), 1 - eo(p(tau, dur - 0.4, dur)));
  return (
    <div style={{ position: 'absolute', left: 90, right: 90, top: n.y ?? 730, zIndex: 12, display: 'flex', gap: 30, alignItems: 'center', padding: '30px 34px', borderRadius: 48,
      background: 'rgba(30,33,31,.82)', border: '2px solid rgba(255,255,255,.08)', boxShadow: '0 30px 80px rgba(0,0,0,.55), 0 0 60px rgba(34,197,94,.12)',
      transform: `translateY(${(1 - q) * -90}px) scale(${0.92 + 0.08 * q})`, ...vis(k) }}>
      <div style={{ width: 104, height: 104, borderRadius: 28, background: LOGO, display: 'grid', placeItems: 'center', flex: 'none' }}><Bolt size={60} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 30, color: 'rgba(255,255,255,.6)', fontWeight: 600 }}><span>{n.app || 'EV Guatemala'}</span><span>ahora</span></div>
        <div style={{ fontSize: 40, fontWeight: 700, marginTop: 6 }}>{n.title}</div>
        {n.text ? <div style={{ fontSize: 34, color: 'rgba(255,255,255,.75)', marginTop: 4 }}>{n.text}</div> : null}
      </div>
    </div>
  );
};

const Outro: React.FC<{ s: Scene; tau: number; T: number; spr: Spr; qr?: string }> = ({ s, tau, T, spr, qr }) => {
  const part = (a: number): React.CSSProperties => {
    const q = spr(a, 18); const qc = clamp(q);
    return { opacity: qc, filter: `blur(${(1 - qc) * 10}px)`, transform: `translateY(${(1 - q) * 40}px)` };
  };
  const fade = 1 - p(tau, s.dur - 0.5, s.dur);
  const logoQ = spr(0.1, 12);
  const top = qr ? 300 : 600;
  return (
    <>
      {DOTS.map((d, i) => {
        const k = eo(p(tau, 0.4, 1.6));
        return <div key={i} style={{ position: 'absolute', left: 0, top: 0, width: 7, height: 7, borderRadius: '50%', background: GREEN, zIndex: 4, boxShadow: '0 0 10px rgba(34,197,94,.8)',
          transform: `translate(${d.x}px, ${d.y - tau * d.sp}px) scale(${d.sz})`, ...vis(k * (0.35 + 0.1 * Math.sin(T * 0.8 + d.ph)) * fade) }} />;
      })}
      <div style={{ position: 'absolute', left: 0, right: 0, top, textAlign: 'center', zIndex: 30, opacity: fade }}>
        <div style={{ position: 'relative', width: 230, height: 230, margin: '0 auto' }}>
          {[0, 0.6].map((d, i) => {
            const q = ((tau - 0.5 - d) / 1.8) % 1;
            if (tau < 0.5 + d) return null;
            return <div key={i} style={{ position: 'absolute', inset: 0, borderRadius: 64, border: `4px solid ${GREEN}`, transform: `scale(${1 + q * 0.7})`, ...vis((1 - q) * 0.5) }} />;
          })}
          <div style={{ position: 'absolute', inset: 0, borderRadius: 58, background: `linear-gradient(150deg, #22c55e, ${LOGO} 60%, #12803a)`, display: 'grid', placeItems: 'center',
            boxShadow: `0 30px 90px rgba(22,163,74,${0.45 * clamp(logoQ)}), inset 0 2px 0 rgba(255,255,255,.25)`, transform: `scale(${0.6 + 0.4 * logoQ}) rotate(${(1 - logoQ) * -12}deg)`, ...vis(clamp(logoQ * 1.5)) }}>
            <Bolt size={128} />
          </div>
        </div>
        <div style={{ fontSize: 96, fontWeight: 800, letterSpacing: '-.035em', marginTop: 56, ...part(0.4) }}>EV Guatemala</div>
        <div style={{ fontSize: 46, fontWeight: 500, lineHeight: 1.35, color: MUTED, marginTop: 22, whiteSpace: 'pre-line', ...part(0.6) }}>{s.tagline || ''}</div>
        {qr ? (
          <div style={{ marginTop: 64, display: 'flex', flexDirection: 'column', alignItems: 'center', ...part(0.85) }}>
            <div style={{ padding: 26, borderRadius: 40, background: '#fff', boxShadow: '0 0 0 6px rgba(34,197,94,.35), 0 30px 80px rgba(0,0,0,.5)' }}>
              <div style={{ width: 300, height: 300 }} dangerouslySetInnerHTML={{ __html: qr }} />
            </div>
            <div style={{ fontSize: 34, fontWeight: 600, color: MUTED, marginTop: 26 }}>{s.qrLabel || 'Escanea para unirte'}</div>
          </div>
        ) : null}
        <div style={{ fontSize: 46, fontWeight: 700, color: GREEN, marginTop: qr ? 44 : 70, textShadow: '0 0 30px rgba(34,197,94,.4)', ...part(s.ctaAt ?? 1.3) }}>{s.cta || ''}</div>
        <div style={part(s.urlAt ?? 1.6)}>
          <span style={{ position: 'relative', overflow: 'hidden', display: 'inline-block', marginTop: 44, padding: '24px 48px', borderRadius: 999, border: '2px solid rgba(34,197,94,.4)', background: 'rgba(34,197,94,.08)',
            fontSize: 40, fontWeight: 600 }}>
            {s.url || 'www.movilidadelectricagt.com'}
            <span style={{ position: 'absolute', top: 0, bottom: 0, width: 160, left: `${lerp(-30, 130, eio(p(tau, (s.urlAt ?? 1.6) + 0.7, (s.urlAt ?? 1.6) + 1.7)))}%`, background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.25), transparent)' }} />
          </span>
        </div>
      </div>
    </>
  );
};

// Gancho: mapa nocturno estilizado; estaciones que se encienden y un pin nuevo que cae
const ROADS = [
  'M-60 760 C 200 700, 380 820, 560 780 S 900 700, 1140 760',
  'M-60 1180 C 220 1120, 420 1260, 620 1200 S 940 1120, 1140 1180',
  'M-60 1540 C 260 1500, 460 1600, 700 1560 S 980 1500, 1140 1540',
  'M180 560 C 220 820, 140 1100, 220 1360 S 260 1780, 200 1980',
  'M520 540 C 560 800, 480 1060, 540 1320 S 600 1720, 560 1980',
  'M880 560 C 840 860, 940 1100, 880 1380 S 820 1760, 900 1980',
  'M-60 960 L 1140 1020', 'M-60 1380 L 1140 1330', 'M360 540 L 420 1980', 'M720 540 L 680 1980',
];
const OLD_PINS = [[240, 840], [700, 760], [880, 1060], [380, 1250], [160, 1500], [620, 1440], [930, 1560], [470, 1700], [820, 1780]];
const NEW_PIN = [540, 1110];

const MapHook: React.FC<{ tau: number; dur: number; pinAt: number }> = ({ tau, dur, pinAt }) => {
  const k = Math.min(eo(p(tau, 0, 0.7)), 1 - eo(p(tau, dur - 0.45, dur)));
  const zoom = 1 + eio(p(tau, 0, dur)) * 0.1;
  const drop = clamp(tau < pinAt ? 0 : spring({ frame: (tau - pinAt) * 60, fps: 60, config: { damping: 11, stiffness: 160 } }), 0, 1.2);
  const ring = (d: number) => { const q = p(tau, pinAt + 0.25 + d, pinAt + 1.45 + d); return q > 0 && q < 1 ? q : -1; };
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 5, ...vis(k) }}>
      <svg viewBox="0 0 1080 1920" style={{ position: 'absolute', inset: 0, width: 1080, height: 1920, scale: String(zoom), transformOrigin: '50% 58%' }}>
        <defs>
          <radialGradient id="mfade" cx=".5" cy=".6" r=".6"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#000" /></radialGradient>
          <mask id="mmask"><rect width="1080" height="1920" fill="url(#mfade)" /></mask>
          <filter id="pglow"><feGaussianBlur stdDeviation="10" /></filter>
        </defs>
        <g mask="url(#mmask)">
          {ROADS.map((d, i) => (
            <path key={i} d={d} fill="none" stroke={i < 6 ? '#1f4d2e' : '#163a23'} strokeWidth={i < 6 ? 14 : 7} strokeLinecap="round"
              pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - eio(p(tau, 0.05 * i, 0.9 + 0.05 * i))} />
          ))}
          {ROADS.slice(0, 6).map((d, i) => (
            <path key={'c' + i} d={d} fill="none" stroke="#2f7a46" strokeWidth={2} strokeLinecap="round" opacity={0.6}
              pathLength={1} strokeDasharray="0.04 0.96" strokeDashoffset={-((tau * 0.18 + i * 0.17) % 1)} />
          ))}
        </g>
        {OLD_PINS.map(([x, y], i) => {
          const q = eo(p(tau, 0.35 + i * 0.07, 0.75 + i * 0.07));
          return (
            <g key={i} opacity={q * 0.85}>
              <circle cx={x} cy={y} r={22} fill="#22c55e" opacity={0.25} filter="url(#pglow)" />
              <circle cx={x} cy={y} r={11} fill="#22c55e" stroke="#050906" strokeWidth={4} />
            </g>
          );
        })}
        {[0, 0.45].map((d, i) => { const q = ring(d); return q < 0 ? null : <circle key={i} cx={NEW_PIN[0]} cy={NEW_PIN[1]} r={40 + eo(q) * 230} fill="none" stroke="#22c55e" strokeWidth={6} opacity={(1 - q) * 0.8} />; })}
        <g opacity={clamp(drop * 3)} transform={`translate(${NEW_PIN[0]} ${NEW_PIN[1] - (1 - drop) * 260}) scale(${0.6 + 0.4 * drop})`}>
          <ellipse cx={0} cy={6} rx={46} ry={14} fill="#000" opacity={0.5} />
          <path d="M0 0 C -18 -40, -70 -70, -70 -122 A 70 70 0 1 1 70 -122 C 70 -70, 18 -40, 0 0 Z" fill="#22c55e" stroke="#eafff0" strokeWidth={6} />
          <circle cx={0} cy={-122} r={44} fill="#0b2a16" />
          <path d="M6 -150 -16 -118 H -2 L -8 -94 16 -126 H 2 Z" fill="#22c55e" />
        </g>
      </svg>
      <div style={{ position: 'absolute', left: NEW_PIN[0] + 70, top: NEW_PIN[1] - 250, padding: '12px 24px', borderRadius: 999, background: '#22c55e', color: '#04140a', fontSize: 34, fontWeight: 800,
        transform: `scale(${0.7 + 0.3 * clamp(spring({ frame: (tau - pinAt - 0.35) * 60, fps: 60, config: { damping: 14 } }))})`, transformOrigin: '0 100%',
        ...vis(tau < pinAt + 0.35 ? 0 : 1) }}>NUEVA</div>
    </div>
  );
};

// Gancho de viaje (dic 2026, planificador): mapa nocturno, la ruta se dibuja de
// origen a destino, un punto (el carro) sale, se detiene a cargar (la batería
// sube) y sigue hasta el destino (la batería baja). Valores reales del plan.
const TRIP_WP: [number, number][] = [[850, 1430], [790, 1395], [735, 1350], [690, 1300], [620, 1265], [560, 1205], [520, 1130], [470, 1070], [420, 1020], [380, 955], [330, 905], [270, 870], [225, 830]];
const TRIP_PTS = (() => {
  const P = TRIP_WP, out: [number, number][] = [];
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    for (let k = 0; k < 24; k++) {
      const t = k / 24, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(P[P.length - 1]);
  return out;
})();
const TRIP_LEN = (() => { const L = [0]; for (let i = 1; i < TRIP_PTS.length; i++) L.push(L[i - 1] + Math.hypot(TRIP_PTS[i][0] - TRIP_PTS[i - 1][0], TRIP_PTS[i][1] - TRIP_PTS[i - 1][1])); return L; })();
const TRIP_D = 'M' + TRIP_PTS.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L');
function tripAt(f: number): [number, number] {
  const target = clamp(f) * TRIP_LEN[TRIP_LEN.length - 1];
  let i = 1; while (i < TRIP_LEN.length - 1 && TRIP_LEN[i] < target) i++;
  const k = (target - TRIP_LEN[i - 1]) / ((TRIP_LEN[i] - TRIP_LEN[i - 1]) || 1);
  return [lerp(TRIP_PTS[i - 1][0], TRIP_PTS[i][0], k), lerp(TRIP_PTS[i - 1][1], TRIP_PTS[i][1], k)];
}
const CHG_F = 0.07;
const TRIP_HILLS = 'M-40 1120 L 120 980 L 230 1040 L 330 900 L 420 960 L 520 1010 L 640 1110 L 760 1180 L 900 1240 L 1120 1300 L 1120 1920 L -40 1920 Z';

const TripHook: React.FC<{ tau: number; dur: number; c: TripHookCfg }> = ({ tau, dur, c }) => {
  const routeAt = c.routeAt ?? 0.45, chargeAt = c.chargeAt ?? 1.9, departAt = c.departAt ?? 3.3, arriveAt = c.arriveAt ?? 5.3;
  const k = Math.min(eo(p(tau, Math.max(0, routeAt - 0.6), Math.max(0.7, routeAt + 0.1))), 1 - eo(p(tau, dur - 0.45, dur)));
  const zoom = 1 + eio(p(tau, 0, dur)) * 0.06;
  const draw = eio(p(tau, routeAt, routeAt + 1.2));
  // Posición del carro: A → estación (antes de cargar) → B
  const f = tau < chargeAt ? lerp(0, CHG_F, eio(p(tau, routeAt + 0.9, chargeAt))) : tau < departAt ? CHG_F : lerp(CHG_F, 1, eio(p(tau, departAt, arriveAt)));
  const [cx, cy] = tripAt(f);
  const carO = p(tau, routeAt + 0.8, routeAt + 1.0);
  const pct = tau < chargeAt + 0.2 ? c.startPct : tau < departAt ? lerp(c.startPct, c.chargeTo, eio(p(tau, chargeAt + 0.2, departAt - 0.1))) : lerp(c.chargeTo, c.endPct, p(tau, departAt, arriveAt));
  const charging = tau > chargeAt + 0.1 && tau < departAt;
  const arrived = tau >= arriveAt;
  const [sx, sy] = tripAt(CHG_F);
  const [ax, ay] = TRIP_PTS[0], [bx, by] = TRIP_PTS[TRIP_PTS.length - 1];
  const pinQ = clamp(tau < chargeAt - 0.3 ? 0 : spring({ frame: (tau - chargeAt + 0.3) * 60, fps: 60, config: { damping: 11, stiffness: 160 } }), 0, 1.2);
  const ring = (d: number, t0: number) => { const q = p(tau, t0 + d, t0 + 1.2 + d); return q > 0 && q < 1 ? q : -1; };
  const lab = (t0: number) => clamp(spring({ frame: (tau - t0) * 60, fps: 60, config: { damping: 16 } }));
  const gaugeQ = lab(routeAt + 0.9);
  const col = pct < 20 ? '#f59e0b' : GREEN;
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 5, ...vis(k) }}>
      <svg viewBox="0 0 1080 1920" style={{ position: 'absolute', inset: 0, width: 1080, height: 1920, scale: String(zoom), transformOrigin: '50% 60%' }}>
        <defs>
          <radialGradient id="tfade" cx=".5" cy=".58" r=".62"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#000" /></radialGradient>
          <mask id="tmask"><rect width="1080" height="1920" fill="url(#tfade)" /></mask>
          <linearGradient id="thill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#123a22" stopOpacity=".55" /><stop offset="1" stopColor="#050906" stopOpacity="0" /></linearGradient>
          <filter id="tglow"><feGaussianBlur stdDeviation="9" /></filter>
        </defs>
        <g mask="url(#tmask)">
          <path d={TRIP_HILLS} fill="url(#thill)" opacity={eo(p(tau, routeAt - 0.5, routeAt + 0.7))} />
          {ROADS.map((d, i) => (
            <path key={i} d={d} fill="none" stroke="#13321f" strokeWidth={i < 6 ? 10 : 5} strokeLinecap="round" opacity={0.8}
              pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - eio(p(tau, routeAt - 0.5 + 0.04 * i, routeAt + 0.3 + 0.04 * i))} />
          ))}
        </g>
        {/* Ruta: brillo + línea + tramo recorrido */}
        <path d={TRIP_D} fill="none" stroke="rgba(34,197,94,.45)" strokeWidth={30} strokeLinecap="round" strokeLinejoin="round" filter="url(#tglow)" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - draw} />
        <path d={TRIP_D} fill="none" stroke="#2b6b43" strokeWidth={14} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - draw} />
        <path d={TRIP_D} fill="none" stroke={GREEN} strokeWidth={14} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray={`${f} 1`} opacity={carO} />
        <path d={TRIP_D} fill="none" stroke="#eafff0" strokeWidth={3} strokeLinecap="round" opacity={0.5 * draw} pathLength={1} strokeDasharray="0.012 0.03" strokeDashoffset={-tau * 0.05} />
        {/* Origen y destino */}
        <circle cx={ax} cy={ay} r={20} fill="#050906" stroke="#fff" strokeWidth={7} opacity={eo(p(tau, routeAt - 0.1, routeAt + 0.2))} />
        {[0, 0.5].map((d, i) => { const q = ring(d, arriveAt); return q < 0 ? null : <circle key={i} cx={bx} cy={by} r={30 + eo(q) * 170} fill="none" stroke={GREEN} strokeWidth={6} opacity={(1 - q) * 0.8} />; })}
        <g opacity={eo(p(tau, routeAt + 1.0, routeAt + 1.3))} transform={`translate(${bx} ${by})`}>
          <circle r={30} fill={arrived ? GREEN : '#050906'} stroke="#fff" strokeWidth={7} />
          <path d="M-9 -12 L-9 14 M-9 -12 L12 -6 L-9 2" stroke={arrived ? '#04140a' : '#fff'} strokeWidth={5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </g>
        {/* Estación de carga */}
        {[0, 0.45].map((d, i) => { const q = ring(d, chargeAt); return q < 0 ? null : <circle key={i} cx={sx} cy={sy} r={30 + eo(q) * 190} fill="none" stroke={GREEN} strokeWidth={6} opacity={(1 - q) * 0.75} />; })}
        <g opacity={clamp(pinQ * 3)} transform={`translate(${sx} ${sy - 18}) scale(${0.55 + 0.45 * pinQ})`}>
          <ellipse cx={0} cy={18} rx={40} ry={12} fill="#000" opacity={0.5} />
          <path d="M0 12 C -16 -24, -60 -50, -60 -96 A 60 60 0 1 1 60 -96 C 60 -50, 16 -24, 0 12 Z" fill={GREEN} stroke="#eafff0" strokeWidth={6} />
          <circle cx={0} cy={-96} r={38} fill="#0b2a16" />
          <path d="M6 -122 -14 -92 H -2 L -7 -70 14 -100 H 2 Z" fill={GREEN} />
        </g>
        {/* El carro */}
        <g opacity={carO} transform={`translate(${cx} ${cy})`}>
          <circle r={46} fill="rgba(59,130,246,.22)" />
          {charging ? <circle r={46 + 14 * Math.sin(tau * 9)} fill="none" stroke={GREEN} strokeWidth={4} opacity={0.6} /> : null}
          <circle r={22} fill="#3b82f6" stroke="#fff" strokeWidth={7} />
        </g>
      </svg>
      {/* Etiquetas */}
      <div style={{ position: 'absolute', left: ax - 330, top: ay + 40, width: 400, textAlign: 'right', fontSize: 36, fontWeight: 700, color: 'rgba(255,255,255,.85)', transform: `translateY(${(1 - lab(routeAt)) * 20}px)`, ...vis(lab(routeAt)) }}>{c.from}</div>
      <div style={{ position: 'absolute', left: bx - 60, top: by - 120, fontSize: 44, fontWeight: 800, color: '#fff', transform: `translateY(${(1 - lab(routeAt + 1.1)) * 20}px)`, ...vis(lab(routeAt + 1.1)) }}>{c.to}</div>
      <div style={{ position: 'absolute', right: 1080 - sx + 80, top: sy - 150, padding: '12px 24px', borderRadius: 999, background: GREEN, color: '#04140a', fontSize: 32, fontWeight: 800, whiteSpace: 'nowrap',
        transform: `scale(${0.7 + 0.3 * lab(chargeAt + 0.25)})`, transformOrigin: '100% 100%', ...vis(tau < chargeAt + 0.25 ? 0 : lab(chargeAt + 0.25) * (1 - eo(p(tau, departAt + 0.6, departAt + 1.0)))) }}>⚡ {c.chargeLabel || 'Carga aquí'}</div>
      <div style={{ position: 'absolute', left: bx + 10, top: by + 50, padding: '12px 24px', borderRadius: 999, background: 'rgba(20,22,21,.92)', border: `2px solid ${GREEN}`, fontSize: 32, fontWeight: 700, whiteSpace: 'nowrap',
        transform: `scale(${0.7 + 0.3 * lab(arriveAt + 0.15)})`, transformOrigin: '0 0', ...vis(tau < arriveAt + 0.15 ? 0 : lab(arriveAt + 0.15)) }}>{c.arriveLabel || `Llegas con ${c.endPct}%`}</div>
      {/* Batería */}
      <div style={{ position: 'absolute', left: 540, top: 1600, zIndex: 6, display: 'flex', alignItems: 'center', gap: 28, padding: '26px 40px', borderRadius: 999, background: 'rgba(20,22,21,.9)',
        border: '2px solid rgba(255,255,255,.08)', boxShadow: `0 20px 60px rgba(0,0,0,.5), 0 0 ${charging ? 60 : 0}px rgba(34,197,94,.35)`,
        transform: `translateX(-50%) translateY(${(1 - gaugeQ) * 40}px)`, ...vis(gaugeQ) }}>
        <div style={{ position: 'relative', width: 230, height: 84, borderRadius: 20, border: '6px solid rgba(255,255,255,.85)', padding: 6 }}>
          <div style={{ position: 'absolute', right: -20, top: 22, width: 12, height: 28, borderRadius: 4, background: 'rgba(255,255,255,.85)' }} />
          <div style={{ height: '100%', width: `${pct}%`, borderRadius: 10, background: `linear-gradient(90deg, ${col}, ${col === GREEN ? '#4ade80' : '#fbbf24'})`, boxShadow: `0 0 24px ${col}` }} />
          {charging ? <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}><Bolt size={52} fill="#fff" /></div> : null}
        </div>
        <div style={{ fontSize: 76, fontWeight: 800, letterSpacing: '-.03em', fontVariantNumeric: 'tabular-nums', width: 170, textAlign: 'right' }}>{Math.round(pct)}%</div>
      </div>
    </div>
  );
};

// Subtítulos palabra por palabra (18 dic 2026): frases cortas, la palabra que
// suena se pinta de verde. Tiempos reales de ElevenLabs (voz/vN.words.json).
const WEAK = new Set(['de', 'del', 'y', 'o', 'con', 'en', 'el', 'la', 'los', 'las', 'tu', 'un', 'una', 'su', 'a', 'al', 'te', 'que', 'mi', 'por', 'para']);
function chunks(ws: { w: string; s: number; e: number }[]) {
  const out: { w: string; s: number; e: number }[][] = []; let cur: typeof ws = [];
  const len = (c: typeof ws) => c.reduce((n, w) => n + w.w.length + 1, 0);
  const flush = () => {
    // nunca terminar una línea en "de", "y", "con"…: esas palabras pasan a la siguiente
    const carry: typeof ws = [];
    while (cur.length > 1 && WEAK.has(cur[cur.length - 1].w.toLowerCase())) carry.unshift(cur.pop()!);
    if (cur.length) out.push(cur);
    cur = carry;
  };
  for (const w of ws) {
    if (cur.length && len(cur) + w.w.length > 26) flush();
    cur.push(w);
    if (/[.,:;?!»]$/.test(w.w) && len(cur) >= 9) flush();
  }
  if (cur.length) out.push(cur);
  // una palabra sola ("sales.") se une a la línea anterior si cabe
  for (let i = out.length - 1; i > 0; i--) if (out[i].length === 1 && len(out[i - 1]) + out[i][0].w.length <= 34) { out[i - 1].push(out[i][0]); out.splice(i, 1); }
  return out;
}
const Captions: React.FC<{ s: Scene; tau: number }> = ({ s, tau }) => {
  const t = tau - (s.voiceAt ?? 0.3);
  const cs = chunks(s.words!);
  const i = cs.findIndex((c, n) => t < (cs[n + 1]?.[0].s ?? c[c.length - 1].e + 0.5));
  if (i < 0 || t < cs[0][0].s - 0.15) return null;
  const c = cs[i];
  const k = clamp((t - c[0].s + 0.15) / 0.18) * (1 - clamp((t - (c[c.length - 1].e + 0.35)) / 0.2));
  return (
    <div style={{ position: 'absolute', left: 60, right: 60, top: 1752, zIndex: 40, display: 'flex', justifyContent: 'center', ...vis(k) }}>
      <div style={{ padding: '16px 30px', borderRadius: 26, background: 'rgba(5,9,6,.78)', border: '1.5px solid rgba(255,255,255,.08)', boxShadow: '0 10px 40px rgba(0,0,0,.45)',
        fontSize: 50, fontWeight: 800, letterSpacing: '-.02em', lineHeight: 1.15, textAlign: 'center', transform: `translateY(${(1 - k) * 10}px)` }}>
        {c.map((w, n) => {
          const on = t >= w.s - 0.04, now = t >= w.s - 0.04 && t < (c[n + 1]?.s ?? w.e + 0.4);
          return <span key={n} style={{ color: now ? GREEN : on ? '#fff' : 'rgba(255,255,255,.45)', textShadow: now ? '0 0 24px rgba(34,197,94,.5)' : 'none' }}>{w.w}{n < c.length - 1 ? ' ' : ''}</span>;
        })}
      </div>
    </div>
  );
};

// ---- Tarjetas flotantes fuera del teléfono (coordenadas del video 1080×1920) ----
const ICONS: Record<string, string> = {
  check: 'M5 12.5 10 17.5 19 7', bolt: 'M13 2 4.5 13.5H11L10 22l8.5-11.5H12z', pin: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 7.2a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2',
  car: 'M5 16h14M6.5 16v2.2M17.5 16v2.2M4 16l1.6-5.2A2 2 0 0 1 7.5 9.4h9a2 2 0 0 1 1.9 1.4L20 16M7.5 13.2h.01M16.5 13.2h.01', star: 'M12 3.5l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 17l-5.3 2.9 1.2-6L3.4 9.8l6-.7z',
  phone: 'M8 3h8a1.6 1.6 0 0 1 1.6 1.6v14.8A1.6 1.6 0 0 1 16 21H8a1.6 1.6 0 0 1-1.6-1.6V4.6A1.6 1.6 0 0 1 8 3zM11 17.5h2', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0',
};
const CalloutPill: React.FC<{ c: Callout; tau: number; dur: number; T: number; spr: Spr }> = ({ c, tau, dur, T, spr }) => {
  const q = spr(c.t0, 13, 0.8);
  const k = Math.min(clamp(q) * 1.4, 1 - eo(p(tau, (c.t1 ?? dur) - 0.3, c.t1 ?? dur)));
  if (k <= 0) return null;
  const ax = c.align === 'right' ? '-100%' : c.align === 'center' ? '-50%' : '0';
  const fill = c.icon === 'bolt' || c.icon === 'star';
  return (
    <div style={{ position: 'absolute', left: c.x, top: c.y + Math.sin(T * 1.3 + c.x) * 6, zIndex: 26, display: 'flex', alignItems: 'center', gap: 20, whiteSpace: 'nowrap',
      padding: '20px 36px 20px 20px', borderRadius: 999, background: 'rgba(14,18,15,.94)', border: '2px solid rgba(34,197,94,.45)',
      boxShadow: '0 24px 60px rgba(0,0,0,.55), 0 0 50px rgba(34,197,94,.18)', fontSize: 40, fontWeight: 700, letterSpacing: '-.01em',
      transform: `translateX(${ax}) translateY(${(1 - q) * 40}px) scale(${0.7 + 0.3 * q})`, transformOrigin: c.align === 'right' ? '100% 50%' : c.align === 'center' ? '50% 50%' : '0 50%', ...vis(k) }}>
      {c.icon ? <div style={{ width: 66, height: 66, borderRadius: '50%', background: GREEN, display: 'grid', placeItems: 'center', boxShadow: '0 0 0 8px rgba(34,197,94,.18)' }}>
        <svg viewBox="0 0 24 24" style={{ width: 38, height: 38 }} fill={fill ? '#fff' : 'none'} stroke={fill ? 'none' : '#fff'} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[c.icon]} /></svg>
      </div> : null}
      <span>{c.text}</span>
    </div>
  );
};

// ---- Gráfica de batería animada (escena "chart") ----
const BatteryChart: React.FC<{ c: ChartCfg; tau: number; dur: number; T: number }> = ({ c, tau, dur, T }) => {
  const L = 130, R = 1000, TOP = 830, BOT = 1370; // área de la gráfica
  const X = (km: number) => L + (km / c.totalKm) * (R - L);
  const Y = (pct: number) => BOT - (pct / 100) * (BOT - TOP);
  const drawAt = c.drawAt ?? 0.9, chargeAt = c.chargeAt ?? 1.4, chargeEnd = c.chargeEnd ?? chargeAt + 0.9, arriveAt = c.arriveAt ?? dur - 1.2;
  const pts = c.pts;
  const jump = pts.findIndex((q, i) => i > 0 && q[0] === pts[i - 1][0]); // índice del salto de carga
  const kmC = pts[jump][0];
  // Progreso: hasta la estación, carga (vertical), luego el resto
  let km: number, phase: 'pre' | 'chg' | 'post';
  if (tau < chargeAt) { km = kmC * eio(p(tau, drawAt, chargeAt)); phase = 'pre'; }
  else if (tau < chargeEnd) { km = kmC; phase = 'chg'; }
  else { km = kmC + (c.totalKm - kmC) * eio(p(tau, chargeEnd, arriveAt)); phase = 'post'; }
  const pre = pts.slice(0, jump), post = pts.slice(jump);
  const interp = (seg: [number, number][], k: number) => { for (let i = 1; i < seg.length; i++) if (k <= seg[i][0]) { const a = seg[i - 1], b = seg[i]; const f = (k - a[0]) / (b[0] - a[0] || 1); return a[1] + (b[1] - a[1]) * f; } return seg[seg.length - 1][1]; };
  const chgK = eio(p(tau, chargeAt, chargeEnd));
  const pct = phase === 'pre' ? interp(pre, km) : phase === 'chg' ? lerp(pre[pre.length - 1][1], post[0][1], chgK) : interp(post, km);
  const path = (() => {
    const out: string[] = [];
    const push = (k: number, v: number) => out.push(`${out.length ? 'L' : 'M'}${X(k).toFixed(1)} ${Y(v).toFixed(1)}`);
    for (const q of pre) { if (q[0] > km) break; push(q[0], q[1]); }
    if (phase === 'pre') { push(km, pct); return out.join(' '); }
    push(kmC, pre[pre.length - 1][1]); push(kmC, pct);
    if (phase === 'chg') return out.join(' ');
    for (const q of post) { if (q[0] > km) break; push(q[0], q[1]); }
    push(km, pct); return out.join(' ');
  })();
  const cardK = eo5(p(tau, 0, 0.7)), outK = eo(p(tau, dur - 0.45, dur));
  const elevK = eo(p(tau, 0.3, 1.3));
  const el = c.elev || [];
  const eMin = Math.min(...el), eMax = Math.max(...el);
  const elevD = el.length ? 'M' + el.map((e, i) => `${X((i / (el.length - 1)) * c.totalKm).toFixed(1)} ${(BOT - ((e - eMin) / (eMax - eMin || 1)) * 330 * elevK - 10).toFixed(1)}`).join(' L') + ` L${R} ${BOT} L${L} ${BOT} Z` : '';
  const hx = X(km), hy = Y(pct);
  const pill = (t0: number, x: number, y: number, txt: string, color = GREEN, origin = '50% 100%') => {
    const q = spring({ frame: (tau - t0) * 60, fps: 60, config: { damping: 13, stiffness: 150 } });
    if (tau < t0) return null;
    return <div style={{ position: 'absolute', left: x, top: y, transform: `translate(-50%, -100%) scale(${0.6 + 0.4 * q})`, transformOrigin: origin, whiteSpace: 'nowrap', padding: '18px 32px', borderRadius: 999,
      background: color, color: color === GREEN ? '#04150a' : '#fff', fontSize: 40, fontWeight: 800, boxShadow: `0 14px 40px rgba(0,0,0,.45), 0 0 40px ${color}55`, zIndex: 3, ...vis(clamp(q * 1.5)) }}>{txt}</div>;
  };
  const charging = phase === 'chg';
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 12, opacity: cardK * (1 - outK), transform: `translateY(${(1 - cardK) * 120 + outK * 60}px) scale(${0.94 + 0.06 * cardK})` }}>
      <div style={{ position: 'absolute', left: 50, top: 560, width: 980, height: 940, borderRadius: 56, background: 'linear-gradient(160deg, rgba(24,30,26,.96), rgba(10,14,11,.96))',
        border: '2px solid rgba(255,255,255,.08)', boxShadow: '0 60px 140px rgba(0,0,0,.6), 0 0 120px rgba(34,197,94,.12)' }} />
      {/* contador grande */}
      <div style={{ position: 'absolute', left: 110, top: 600, fontSize: 30, fontWeight: 600, color: MUTED, letterSpacing: '.08em' }}>BATERÍA</div>
      <div style={{ position: 'absolute', left: 104, top: 632, fontSize: 92, fontWeight: 800, letterSpacing: '-.04em', color: charging ? GREEN : '#fff', textShadow: charging ? '0 0 40px rgba(34,197,94,.6)' : 'none' }}>
        {Math.round(pct)}<span style={{ fontSize: 56 }}>%</span>{charging ? <span style={{ marginLeft: 18, display: 'inline-block', verticalAlign: 'middle', opacity: 0.6 + 0.4 * Math.sin(T * 12) }}><Bolt size={64} fill={GREEN} /></span> : null}</div>
      <div style={{ position: 'absolute', right: 110, top: 600, fontSize: 30, fontWeight: 600, color: MUTED, letterSpacing: '.08em', textAlign: 'right' }}>RECORRIDO</div>
      <div style={{ position: 'absolute', right: 104, top: 632, fontSize: 92, fontWeight: 800, letterSpacing: '-.04em', textAlign: 'right' }}>{Math.round(km)}<span style={{ fontSize: 56, color: MUTED }}> km</span></div>
      <svg viewBox="0 0 1080 1920" style={{ position: 'absolute', inset: 0, width: 1080, height: 1920 }}>
        <defs>
          <linearGradient id="bfill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="rgba(34,197,94,.35)" /><stop offset="1" stopColor="rgba(34,197,94,0)" /></linearGradient>
          <linearGradient id="efill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="rgba(255,255,255,.13)" /><stop offset="1" stopColor="rgba(255,255,255,.03)" /></linearGradient>
        </defs>
        {[0, 50, 100].map((g) => <g key={g}><line x1={L} x2={R} y1={Y(g)} y2={Y(g)} stroke="rgba(255,255,255,.09)" strokeWidth={2} />
          <text x={L - 20} y={Y(g) + 12} fill="rgba(255,255,255,.45)" fontSize={30} fontWeight={600} textAnchor="end">{g}%</text></g>)}
        {elevD ? <path d={elevD} fill="url(#efill)" /> : null}
        {c.reserve ? <g><line x1={L} x2={R} y1={Y(c.reserve)} y2={Y(c.reserve)} stroke="#ef4444" strokeWidth={3} strokeDasharray="12 10" opacity={0.8 * elevK} />
          <text x={R} y={Y(c.reserve) - 14} fill="#f87171" fontSize={26} fontWeight={600} textAnchor="end" opacity={elevK}>reserva {c.reserve}%</text></g> : null}
        {[0, Math.round(c.totalKm / 2), c.totalKm].map((k) => <text key={k} x={X(k)} y={BOT + 50} fill="rgba(255,255,255,.45)" fontSize={30} fontWeight={600} textAnchor={k === 0 ? 'start' : k === c.totalKm ? 'end' : 'middle'}>{k} km</text>)}
        {tau > drawAt ? <path d={path + ` L${hx.toFixed(1)} ${BOT} L${L} ${BOT} Z`} fill="url(#bfill)" /> : null}
        {tau > drawAt ? <path d={path} fill="none" stroke="rgba(34,197,94,.45)" strokeWidth={22} strokeLinejoin="round" strokeLinecap="round" style={{ filter: 'blur(12px)' }} /> : null}
        {tau > drawAt ? <path d={path} fill="none" stroke={GREEN} strokeWidth={10} strokeLinejoin="round" strokeLinecap="round" /> : null}
        {tau > drawAt ? <g><circle cx={hx} cy={hy} r={34 + 10 * Math.sin(T * 6)} fill="rgba(34,197,94,.22)" /><circle cx={hx} cy={hy} r={17} fill="#fff" stroke={GREEN} strokeWidth={7} /></g> : null}
      </svg>
      <div style={{ position: 'absolute', left: 0, top: 0, width: 1080, height: 1920 }}>
        {c.startLabel ? pill(drawAt, X(0) + 90, Y(pts[0][1]) - 30, c.startLabel, '#2a302c', '0 100%') : null}
        {pill(chargeAt + 0.05, X(kmC) + 210, Y(post[0][1]) - 36, c.chargeLabel || 'Cargas aquí', GREEN, '0 100%')}
        {pill(arriveAt, X(c.totalKm) - 150, Y(post[post.length - 1][1]) - 50, c.arriveLabel || 'Llegas', GREEN, '100% 100%')}
      </div>
    </div>
  );
};
