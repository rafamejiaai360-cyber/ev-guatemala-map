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
import { AbsoluteFill, Img, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import type { Cam, Scene, VideoProps } from './types';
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
  const rotX = (1 - inK) * 24 + outPh * 14 + Math.sin(T * 0.7) * 1.2;
  const rotY = Math.sin(T * 0.45 + 1) * 2.4 - (1 - inK) * 6;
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
  const glowY = s.type === 'outro' ? 900 : s.type === 'hook' ? 1250 : 1150;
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

      {s.type === 'hook' && s.car ? <Car tau={tau} dur={s.dur} battery={s.car.battery ?? 1} /> : null}
      {s.type === 'hook' && s.notify ? <Notify n={s.notify} tau={tau} dur={s.dur} spr={spr} /> : null}

      {/* Sombra del teléfono sobre el fondo */}
      <div style={{ position: 'absolute', left: 140, width: 800, height: 220, top: Math.min(1820, y + 1500 * cam.s), borderRadius: '50%',
        background: 'radial-gradient(closest-side, rgba(0,0,0,.55), transparent)', zIndex: 8, ...vis(phoneO * 0.8) }} />

      {/* Teléfono */}
      <div style={{ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', zIndex: 10, transform: `translate(${x}px, ${y}px) scale(${cam.s})`, ...vis(phoneO) }}>
        <div style={{ transformOrigin: '50% 30%', transform: `perspective(4200px) rotateX(${rotX}deg) rotateY(${rotY}deg)` }}>
          {/* Botones laterales */}
          <div style={{ position: 'absolute', left: -9, top: 420, width: 12, height: 130, borderRadius: 6, background: 'linear-gradient(90deg,#3a3d40,#1b1d1f)' }} />
          <div style={{ position: 'absolute', left: -9, top: 600, width: 12, height: 220, borderRadius: 6, background: 'linear-gradient(90deg,#3a3d40,#1b1d1f)' }} />
          <div style={{ position: 'absolute', right: -9, top: 640, width: 12, height: 300, borderRadius: 6, background: 'linear-gradient(270deg,#3a3d40,#1b1d1f)' }} />
          <div style={{ borderRadius: 160, padding: BEZ, background: 'linear-gradient(145deg,#4a4e52 0%,#1c1e20 18%,#0e0f10 50%,#24272a 82%,#55595d 100%)',
            boxShadow: '0 0 0 2px #0a0b0c, inset 0 0 0 2px rgba(255,255,255,.10), 0 90px 180px rgba(0,0,0,.6), 0 0 120px rgba(34,197,94,.10)' }}>
            <div style={{ position: 'relative', width: SW, height: SH, borderRadius: 138, overflow: 'hidden', background: '#fff', boxShadow: '0 0 0 10px #000' }}>
              {shots.map((name) => {
                let o = 0;
                if (name === curShot) o = hasPhone(s) && prevShot && prevShot !== curShot ? eo(p(tau, 0, 0.45)) : 1;
                else if (name === prevShot && hasPhone(s) && prevShot !== curShot) o = 1;
                return <Img key={name} src={staticFile(base + name)} style={{ position: 'absolute', left: 0, top: 0, width: SW, height: SH, zIndex: name === curShot ? 2 : 1, ...vis(o) }} />;
              })}
              {SC.map((S) => {
                const active = S === s, fading = S === prev && hasPhone(s) && tau < 0.4;
                if (!active && !fading) return null;
                const tt = active ? tau : S.dur + tau;
                return (
                  <React.Fragment key={S.i}>
                    {(S.overlays || []).map((o, j) => {
                      const t1 = o.t1 ?? S.dur + (o.carry ? 99 : 0.4);
                      const q = spring({ frame: (tt - o.t0) * fps, fps, config: { damping: o.anim === 'pop' ? 14 : 22, stiffness: 140 } });
                      const qo = 1 - eo(p(tt, t1 - 0.35, t1));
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
          transform: `translate(${d.x}px, ${d.y - tau * d.sp}px) scale(${d.sz})`, ...vis(k * (0.25 + (0.4 * (1 + Math.sin(T * 2 + d.ph))) / 2) * fade) }} />;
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
        <div style={{ fontSize: 96, fontWeight: 800, letterSpacing: '-.035em', marginTop: 56, ...part(0.45) }}>EV Guatemala</div>
        <div style={{ fontSize: 46, fontWeight: 500, lineHeight: 1.35, color: MUTED, marginTop: 22, whiteSpace: 'pre-line', ...part(0.7) }}>{s.tagline || ''}</div>
        {qr ? (
          <div style={{ marginTop: 64, display: 'flex', flexDirection: 'column', alignItems: 'center', ...part(1.0) }}>
            <div style={{ padding: 26, borderRadius: 40, background: '#fff', boxShadow: '0 0 0 6px rgba(34,197,94,.35), 0 30px 80px rgba(0,0,0,.5)' }}>
              <div style={{ width: 300, height: 300 }} dangerouslySetInnerHTML={{ __html: qr }} />
            </div>
            <div style={{ fontSize: 34, fontWeight: 600, color: MUTED, marginTop: 26 }}>Escanea para unirte</div>
          </div>
        ) : null}
        <div style={{ fontSize: 46, fontWeight: 700, color: GREEN, marginTop: qr ? 44 : 70, textShadow: '0 0 30px rgba(34,197,94,.4)', ...part(1.25) }}>{s.cta || ''}</div>
        <div style={part(1.5)}>
          <span style={{ position: 'relative', overflow: 'hidden', display: 'inline-block', marginTop: 44, padding: '24px 48px', borderRadius: 999, border: '2px solid rgba(34,197,94,.4)', background: 'rgba(34,197,94,.08)',
            fontSize: 40, fontWeight: 600 }}>
            {s.url || 'www.movilidadelectricagt.com'}
            <span style={{ position: 'absolute', top: 0, bottom: 0, width: 160, left: `${lerp(-30, 130, eio(p(tau, 2.2, 3.2)))}%`, background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.25), transparent)' }} />
          </span>
        </div>
      </div>
    </>
  );
};

const Car: React.FC<{ tau: number; dur: number; battery: number }> = ({ tau, dur, battery }) => {
  const k = Math.min(eo(p(tau, 0, 0.6)), 1 - eo(p(tau, dur - 0.4, dur)));
  const drive = (1 - eo5(p(tau, 0, 1.4))) * -700;
  const wheel = (cx: number) => (
    <g>
      <circle cx={cx} cy={1150} r={58} fill={BG} stroke="#fff" strokeWidth={9} />
      <circle cx={cx} cy={1150} r={16} fill="#fff" />
      <path d={`M ${cx} 1104 L ${cx} 1196 M ${cx - 46} 1150 L ${cx + 46} 1150`} stroke="#fff" strokeWidth={6} transform={`rotate(${tau * 420} ${cx} 1150)`} />
    </g>
  );
  return (
    <svg viewBox="0 0 1080 1920" style={{ position: 'absolute', left: 0, top: 0, width: 1080, height: 1920, zIndex: 5, ...vis(k) }}>
      <defs>
        <linearGradient id="beam" x1="0" x2="1"><stop offset="0" stopColor="#fff7c2" stopOpacity=".55" /><stop offset="1" stopColor="#fff7c2" stopOpacity="0" /></linearGradient>
        <radialGradient id="ground" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#22c55e" stopOpacity=".3" /><stop offset="1" stopColor="#22c55e" stopOpacity="0" /></radialGradient>
        <filter id="glowF"><feGaussianBlur stdDeviation="6" /></filter>
      </defs>
      <ellipse cx="540" cy="1250" rx="620" ry="260" fill="url(#ground)" />
      <path d="M-40 1130 Q 160 1010 330 1090 T 700 1060 T 1120 1100 L1120 1180 L-40 1180 Z" fill="#0d2414" />
      <rect x="-40" y="1178" width="1160" height="6" fill="#1d2a22" />
      {Array.from({ length: 14 }, (_, i) => <rect key={i} y={1236} width={70} height={8} rx={4} fill="#2b3a31" x={(((i * 120 - tau * 520) % 1680) + 1680) % 1680 - 160} />)}
      <g transform={`translate(${drive + Math.sin(tau * 9) * 1.2} ${Math.sin(tau * 13) * 1.5})`}>
        <path d="M 860 1080 L 1250 1020 L 1250 1150 Z" fill="url(#beam)" />
        <path d="M 210 1150 L 210 1070 Q 215 1040 250 1035 L 380 1020 Q 450 960 520 950 L 690 950 Q 760 955 820 1015 L 880 1030 Q 905 1040 905 1070 L 905 1150"
          fill="none" stroke="#22c55e" strokeOpacity=".5" strokeWidth={16} filter="url(#glowF)" />
        <path d="M 210 1150 L 210 1070 Q 215 1040 250 1035 L 380 1020 Q 450 960 520 950 L 690 950 Q 760 955 820 1015 L 880 1030 Q 905 1040 905 1070 L 905 1150"
          fill="none" stroke="#fff" strokeWidth={9} strokeLinejoin="round" strokeLinecap="round" />
        <path d="M 210 1150 L 265 1150 M 395 1150 L 690 1150 M 820 1150 L 905 1150" stroke="#fff" strokeWidth={9} strokeLinecap="round" />
        <rect x="895" y="1060" width="16" height="14" rx="4" fill="#facc15" />
        <rect x="470" y="1062" width="170" height="64" rx="12" fill="none" stroke="#fff" strokeWidth={7} />
        <rect x="640" y="1080" width="12" height="28" rx="3" fill="#fff" />
        <rect x="480" y="1072" width={150 * battery} height="44" rx="6" fill={battery < 0.3 ? '#ef4444' : '#22c55e'} />
        <path d="M 562 1078 L 545 1100 L 558 1100 L 552 1116 L 572 1092 L 559 1092 Z" fill="#06140a" />
        {wheel(330)}
        {wheel(755)}
      </g>
    </svg>
  );
};
