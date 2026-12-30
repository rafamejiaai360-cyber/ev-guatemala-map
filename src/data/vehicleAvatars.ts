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

type Model = Pick<Vehicle, 'brand' | 'model'> | null | undefined;

function slugFor(v: Model): string | undefined {
  return v ? AVATARS[`${v.brand} ${v.model}`.trim().toLowerCase().replace(/\s+/g, ' ')] : undefined;
}

export function avatarFor(v: Model): { front: string; top: string } | null {
  const slug = slugFor(v);
  return slug ? { front: `/autos/${slug}.webp`, top: `/autos/${slug}-top.webp` } : null;
}

export interface CarColor { name: string; hex: string }

/** Colores generales: para los modelos cuya paleta real aún no se ha confirmado. */
export const CAR_COLORS: CarColor[] = [
  { name: 'Blanco', hex: '#f1f3f4' },
  { name: 'Plata', hex: '#a4abb2' },
  { name: 'Negro', hex: '#22252a' },
  { name: 'Azul', hex: '#1557c8' },
  { name: 'Celeste', hex: '#7fc4dc' },
  { name: 'Verde', hex: '#12b347' },
  { name: 'Rojo', hex: '#c9151e' },
  { name: 'Naranja', hex: '#f0701a' },
];

// Colores reales de fábrica, por modelo. Solo con fuente; el tono se midió en
// las fotos oficiales. Todas las listas incluyen un blanco como primer color.
const MODEL_COLORS: Record<string, CarColor[]> = {
  // Skiing White, Time Grey y Malachite Darkcyan: configurador de BYD Guatemala
  // (byd.com/gt/order/order-yuan-pro). Milky Gray-Green: configurador de BYD
  // México. Obsidian Black: distribuidor BYD de Panamá (bydauto.pa).
  'byd-yuan-pro': [
    { name: 'Skiing White', hex: '#f1f3f4' },
    { name: 'Time Grey', hex: '#7b7e85' },
    { name: 'Malachite Darkcyan', hex: '#083d57' },
    { name: 'Milky Gray-Green', hex: '#ccd6a4' },
    { name: 'Obsidian Black', hex: '#22252a' },
  ],
};

export function colorsFor(v: Model): CarColor[] {
  return MODEL_COLORS[slugFor(v) ?? ''] ?? CAR_COLORS;
}

/** Color con el que se pinta ese modelo; si el guardado no existe para él, el primero. */
export function paintFor(v: Model, hex: string | null | undefined): CarColor {
  const list = colorsFor(v);
  return list.find((c) => c.hex === hex) ?? list[0];
}

export function isCarColor(hex: string | null | undefined): hex is string {
  return [CAR_COLORS, ...Object.values(MODEL_COLORS)].some((l) => l.some((c) => c.hex === hex));
}

export const DEFAULT_CAR_COLOR: string = CAR_COLORS[0].hex;
/** Catálogo: ahí se muestra el modelo, no el auto de alguien. Siempre plata. */
export const CATALOG_COLOR: string = CAR_COLORS[1].hex;
