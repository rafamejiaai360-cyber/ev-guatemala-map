// Videos de EV Guatemala con Remotion.
//   node render.mjs sync              → prepara todos los videos (para `npx remotion studio`)
//   node render.mjs <nombre>          → MP4 final en marketing/videos/<nombre>/<nombre>.mp4
//   node render.mjs <nombre> --stills → un cuadro por escena en out/<nombre>-stills/
// Cada video es marketing/videos/<nombre>/video.json + img/ (formato del video-kit).
// La música y los efectos los sintetiza marketing/video-kit/audio.py (sin derechos de terceros).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import QRCode from 'qrcode';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const VIDEOS = path.resolve(HERE, '../videos');
const AUDIO_PY = path.resolve(HERE, '../video-kit/audio.py');
const PUB = path.join(HERE, 'public/videos');
const FPS = 60;
const CHROME = fs.existsSync('/opt/pw-browsers/chromium') ? ['--browser-executable', '/opt/pw-browsers/chromium', '--gl=angle'] : ['--gl=angle'];

// Señales de sonido: misma lógica que video-kit/engine.html
function cues(scenes) {
  const out = []; let acc = 0;
  scenes.forEach((s, i) => {
    if (i > 0) out.push({ t: acc - 0.25, type: 'whoosh' });
    out.push({ t: acc, type: 'section', kind: s.type });
    (s.taps || []).forEach((k) => out.push({ t: acc + k.t, type: 'tap' }));
    (s.overlays || []).forEach((o) => {
      if (o.anim === 'up' || o.anim === 'left') out.push({ t: acc + o.t0, type: 'swish' });
      if (o.anim === 'pop') out.push({ t: acc + o.t0, type: 'pop' });
      if (o.sound) out.push({ t: acc + o.t0, type: o.sound });
    });
    (s.pulses || []).forEach((k) => out.push({ t: acc + k.t0, type: 'boop' }));
    if (s.type === 'outro') out.push({ t: acc + 0.3, type: 'chime' });
    if (s.type === 'hook' && s.pinAt != null) out.push({ t: acc + s.pinAt, type: 'pop' });
    if (s.notify) out.push({ t: acc + s.notify.t0, type: 'notify' });
    (s.sfx || []).forEach((k) => out.push({ t: acc + k.t, type: k.type }));
    acc += s.dur;
  });
  return { total: acc, cues: out };
}

// Mezcla con ElevenLabs (dic 2026): voz por escena ("voice"/"voiceAt"), música
// (public/sfx/<music>) que baja sola cuando habla la voz, y efectos de public/sfx.
const SFX = { whoosh: ['whoosh', 0.35], tap: ['tap', 0.6], swish: ['swish', 0.45], pop: ['pop', 0.5], boop: ['pop', 0.4],
  notify: ['notify', 0.55], success: ['chime', 0.45], chime: ['chime', 0.7] };
function mixAudio(v, src, { total, cues }, out) {
  const args = ['-loglevel', 'error', '-y'];
  const f = []; let n = 0;
  const music = v.music ? path.join(HERE, 'public/sfx', v.music) : null;
  if (music) { args.push('-i', music); n++; }
  const vox = []; let acc = 0;
  for (const s of v.scenes) { if (s.voice) vox.push({ file: path.join(src, s.voice), t: acc + (s.voiceAt ?? 0.3) }); acc += s.dur; }
  vox.forEach((x) => args.push('-i', x.file));
  // Efectos con nombre propio (p. ej. "charge" → public/sfx/charge.mp3) también valen.
  for (const c of cues) if (!SFX[c.type] && fs.existsSync(path.join(HERE, 'public/sfx', c.type + '.mp3'))) SFX[c.type] = [c.type, 0.6];
  const fx = cues.filter((c) => SFX[c.type]);
  fx.forEach((c) => args.push('-i', path.join(HERE, 'public/sfx', SFX[c.type][0] + '.mp3')));
  const ms = (t) => Math.max(0, Math.round(t * 1000));
  const vi = vox.map((x, i) => { f.push(`[${n + i}]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms(x.t)}|${ms(x.t)},volume=1.0[v${i}]`); return `[v${i}]`; });
  const fi = fx.map((c, i) => { f.push(`[${n + vox.length + i}]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms(c.t)}|${ms(c.t)},volume=${SFX[c.type][1]}[x${i}]`); return `[x${i}]`; });
  const parts = [];
  if (vi.length) { f.push(`${vi.join('')}amix=inputs=${vi.length}:normalize=0,asplit=2[vox][vsc]`); parts.push('[vox]'); }
  if (music) {
    f.push(`[0]aresample=48000,aformat=channel_layouts=stereo,volume=0.55,afade=t=in:d=1.2,afade=t=out:st=${(total - 2.5).toFixed(2)}:d=2.5[m0]`);
    if (vi.length) { f.push('[m0][vsc]sidechaincompress=threshold=0.015:ratio=6:attack=20:release=450:makeup=1[m]'); parts.push('[m]'); }
    else parts.push('[m0]');
  } else if (vi.length) f.push('[vsc]anullsink');
  if (fi.length) { f.push(`${fi.join('')}amix=inputs=${fi.length}:normalize=0[fx]`); parts.push('[fx]'); }
  f.push(`${parts.join('')}amix=inputs=${parts.length}:normalize=0,apad,atrim=0:${total.toFixed(3)}[out]`);
  args.push('-filter_complex', f.join(';'), '-map', '[out]', '-ar', '48000', '-ac', '2', out);
  execFileSync('ffmpeg', args, { stdio: 'inherit' });
}

async function sync(only) {
  const catalog = [];
  for (const name of fs.readdirSync(VIDEOS).sort()) {
    const src = path.join(VIDEOS, name), json = path.join(src, 'video.json');
    if (!fs.existsSync(json)) continue;
    const v = JSON.parse(fs.readFileSync(json, 'utf8'));
    v.name = name; delete v.base;
    const dst = path.join(PUB, name);
    if (!only || only === name) {
      fs.rmSync(dst, { recursive: true, force: true });
      fs.mkdirSync(dst, { recursive: true });
      for (const d of ['img', 'broll']) if (fs.existsSync(path.join(src, d))) fs.cpSync(path.join(src, d), path.join(dst, d), { recursive: true });
      const c = cues(v.scenes);
      fs.writeFileSync(path.join(dst, 'cues.json'), JSON.stringify(c));
      if (v.scenes.some((s) => s.voice) || v.music) mixAudio(v, src, c, path.join(dst, 'audio.wav'));
      else execFileSync('python3', ['-I', AUDIO_PY, path.join(dst, 'cues.json'), path.join(dst, 'audio.wav')], { stdio: 'inherit' });
    }
    if (fs.existsSync(path.join(dst, 'audio.wav'))) v.audio = 'audio.wav';
    // Subtítulos (18 dic 2026): tiempos por palabra de ElevenLabs en voz/vN.words.json
    for (const s of v.scenes) {
      const wj = s.voice && path.join(src, s.voice.replace(/\.mp3$/, '.words.json'));
      if (wj && fs.existsSync(wj)) s.words = JSON.parse(fs.readFileSync(wj, 'utf8'));
    }
    // Código QR en el cierre: "qrUrl" en la escena outro (p. ej. .../comunidad/video)
    const qrUrl = v.scenes.find((s) => s.qrUrl)?.qrUrl;
    if (qrUrl) v.qr = (await QRCode.toString(qrUrl, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#050906', light: '#ffffff' } }))
      .replace('<svg ', '<svg width="300" height="300" ');
    catalog.push(v);
  }
  fs.writeFileSync(path.join(HERE, 'src/catalog.json'), JSON.stringify(catalog));
  return catalog;
}

const [arg, flag] = process.argv.slice(2);
if (!arg) { console.log('Uso: node render.mjs sync | <nombre> [--stills]'); process.exit(1); }
if (arg === 'sync') { await sync(); console.log('Listo. Abre la vista previa con: npx remotion studio'); process.exit(0); }

const catalog = await sync(arg);
const v = catalog.find((x) => x.name === arg);
if (!v) { console.error('No existe marketing/videos/' + arg + '/video.json'); process.exit(1); }
const npx = (args) => execFileSync('npx', ['remotion', ...args, ...CHROME], { cwd: HERE, stdio: 'inherit' });

if (flag === '--stills') {
  let acc = 0; const frames = v.scenes.map((s) => { const f = Math.round((acc + s.dur * 0.65) * FPS); acc += s.dur; return f; });
  const dir = path.join(HERE, 'out', `${arg}-stills`);
  fs.rmSync(dir, { recursive: true, force: true });
  npx(['render', arg, dir, `--frames=${frames.join(',')}`, '--image-format=jpeg', '--jpeg-quality=85', '--sequence']);
  console.log('Cuadros en', dir);
} else {
  const raw = path.join(HERE, 'out', `${arg}.raw.mp4`);
  npx(['render', arg, raw]);
  // Volumen estándar de redes (−15 LUFS); el video no se vuelve a codificar.
  const out = path.join(VIDEOS, arg, `${arg}.mp4`);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', raw, '-c:v', 'copy', '-af', 'loudnorm=I=-15:TP=-1.5:LRA=7',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', out]);
  fs.rmSync(raw, { force: true });
  console.log('Listo:', out);
}
