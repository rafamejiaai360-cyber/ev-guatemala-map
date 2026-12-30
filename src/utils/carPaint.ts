import { useEffect, useState } from 'react';

// Pinta el avatar de un auto con el color elegido, en el teléfono: la imagen
// viene en verde puro y todo lo demás en tonos neutros. En cada punto se
// separa el brillo (parte neutra) de la pintura (lo que sobra de verde) y la
// pintura se cambia por el color nuevo. No gasta datos ni genera imágenes.
const PAINT_REF = 172; // cuánto "sobra" de verde en la pintura a plena luz
const cache = new Map<string, Promise<string>>();

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`No se pudo cargar ${url}`));
    img.src = url;
  });
}

async function paint(url: string, hex: string, width: number): Promise<string> {
  const img = await loadImage(url);
  const w = Math.min(width, img.naturalWidth);
  // Se reduce a la mitad por pasos: de un solo salto los bordes salen dentados.
  let src: HTMLImageElement | HTMLCanvasElement = img;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  const ratio = sh / sw;
  for (;;) {
    const nw = Math.max(w, Math.round(sw / 2));
    const c = document.createElement('canvas');
    c.width = nw;
    c.height = Math.round(nw * ratio);
    c.getContext('2d', { willReadFrequently: true })!.drawImage(src, 0, 0, c.width, c.height);
    src = c;
    sw = nw;
    sh = c.height;
    if (nw <= w) break;
  }
  const canvas = src as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const data = ctx.getImageData(0, 0, sw, sh);
  const d = data.data;
  const target = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const extra = d[i + 1] - (d[i] + d[i + 2]) / 2;
    if (extra < 6) continue;
    const shine = Math.min(d[i], d[i + 2]) * 0.8;
    for (let j = 0; j < 3; j++) d[i + j] = shine + (extra / PAINT_REF) * target[j];
  }
  ctx.putImageData(data, 0, 0);
  return canvas.toDataURL('image/png');
}

/** URL de la imagen ya pintada; null mientras carga o si falla. */
export function usePaintedCar(url: string | null | undefined, hex: string, width: number): string | null {
  const key = url ? `${url}|${hex}|${width}` : '';
  const [done, setDone] = useState<{ key: string; src: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    let job = cache.get(key);
    if (!job) {
      job = paint(url, hex, width);
      cache.set(key, job);
      job.catch(() => cache.delete(key));
    }
    job.then((src) => { if (alive) setDone({ key, src }); }, () => {});
    return () => { alive = false; };
  }, [url, hex, width, key]);
  // Al cambiar solo el color se deja el anterior hasta que el nuevo esté listo.
  return url && done?.key.startsWith(`${url}|`) ? done.src : null;
}
