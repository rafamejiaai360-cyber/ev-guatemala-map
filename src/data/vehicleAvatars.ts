import type { Vehicle } from '../types';

// Avatares 3D de los autos (dic 2026): ilustraciones propias, sin logotipos.
// Cada uno tiene dos archivos en /public/autos: <nombre>.webp (de frente, para
// el perfil y las listas) y <nombre>-top.webp (en planta, para el mapa). La
// pintura viene en verde y la app la cambia de color: ver utils/carPaint.ts.
// Se buscan por marca + modelo para que sirvan a todos los años del modelo.
const AVATARS: Record<string, string> = {
  'deepal s07': 'deepal-s07',
  'byd seagull': 'byd-seagull',
  'byd atto 3 (yuan plus)': 'byd-atto3',
  'byd yuan pro': 'byd-yuan-pro',
  'byd song plus': 'byd-song-plus',
  'byd d1': 'byd-d1',
  'changan cs55 idd': 'changan-cs55',
  'changan nevo q05': 'changan-nevo-q05',
  'hyundai ioniq 5': 'hyundai-ioniq5',
  'tesla model 3': 'tesla-model3',
  'xpeng m03': 'xpeng-m03',
  'lexus rz440e': 'lexus-rz',
};

export function avatarFor(v: Pick<Vehicle, 'brand' | 'model'> | null | undefined): { front: string; top: string } | null {
  const slug = v && AVATARS[`${v.brand} ${v.model}`.trim().toLowerCase().replace(/\s+/g, ' ')];
  return slug ? { front: `/autos/${slug}.webp`, top: `/autos/${slug}-top.webp` } : null;
}

export const CAR_COLORS = [
  { name: 'Blanco', hex: '#f1f3f4' },
  { name: 'Plata', hex: '#a4abb2' },
  { name: 'Negro', hex: '#22252a' },
  { name: 'Azul', hex: '#1557c8' },
  { name: 'Celeste', hex: '#7fc4dc' },
  { name: 'Verde', hex: '#12b347' },
  { name: 'Rojo', hex: '#c9151e' },
  { name: 'Naranja', hex: '#f0701a' },
] as const;

export const DEFAULT_CAR_COLOR: string = CAR_COLORS[0].hex;
/** Catálogo: ahí se muestra el modelo, no el auto de alguien. Siempre plata. */
export const CATALOG_COLOR: string = CAR_COLORS[1].hex;
