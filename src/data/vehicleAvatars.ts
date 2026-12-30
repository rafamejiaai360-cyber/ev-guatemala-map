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
// las fotos oficiales. El primero es siempre el blanco. El BYD D1 no
// tiene lista confirmada y usa los colores generales.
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
  // Fuente: BYD Guatemala (order-yuan-plus).
  'byd-atto3': [
    { name: 'Skiing White', hex: '#f1f3f4' },
    { name: 'Surfing Blue', hex: '#0a78b8' },
    { name: 'Time Grey', hex: '#7b7e85' },
    { name: 'Obsidian Black', hex: '#22252a' },
  ],
  // Fuente: BYD Guatemala (order-song-plus-dmi); tonos de BYD México.
  'byd-song-plus': [
    { name: 'Snow White', hex: '#f1f3f4' },
    { name: 'Smoke Gray', hex: '#a09a96' },
    { name: 'Time Grey', hex: '#5f5d60' },
    { name: 'Obsidian Black', hex: '#22252a' },
  ],
  // Fuente: BYD Guatemala (order-seagull); tonos de BYD México.
  'byd-seagull': [
    { name: 'Apricity White', hex: '#e6e4d8' },
    { name: 'Glacier Blue', hex: '#92b2dc' },
    { name: 'Sprout Green', hex: '#c3d02c' },
    { name: 'Obsidian Black', hex: '#22252a' },
  ],
  // Fuente: folleto oficial de Changan Europa; nombres del importador de Ecuador.
  'deepal-s07': [
    { name: 'Blanco polar', hex: '#f1f3f4' },
    { name: 'Gris grafito', hex: '#56585a' },
    { name: 'Verde océano', hex: '#0b7480' },
    { name: 'Naranja solar', hex: '#e24a18' },
    { name: 'Negro obsidiana', hex: '#22252a' },
  ],
  // Fuente: ficha del CS55 Plus iDD en changan.cl.
  'changan-cs55': [
    { name: 'Blanco', hex: '#f1f3f4' },
    { name: 'Gris arena', hex: '#8a8a86' },
    { name: 'Gris', hex: '#505255' },
    { name: 'Rojo', hex: '#d01c1c' },
    { name: 'Negro', hex: '#22252a' },
  ],
  // Fuente: lanzamiento en Colombia (prensa). Tonos APROXIMADOS, sin foto oficial.
  'changan-nevo-q05': [
    { name: 'Blanco polar', hex: '#f1f3f4' },
    { name: 'Plata satélite', hex: '#b4b9be' },
    { name: 'Gris grafito', hex: '#5b5e62' },
    { name: 'Verde stone', hex: '#7f8f80' },
    { name: 'Magenta metalizado', hex: '#8d3f6b' },
  ],
  // Fuente: visor oficial de hyundai.com (2024). Brillante y mate van como uno solo.
  'hyundai-ioniq5': [
    { name: 'Atlas White', hex: '#f1f3f4' },
    { name: 'Gravity Gold Matte', hex: '#bdb8ae' },
    { name: 'Cyber Gray', hex: '#94979b' },
    { name: 'Ecotronic Gray', hex: '#4d5355' },
    { name: 'Lucid Blue', hex: '#56708c' },
    { name: 'Meta Blue', hex: '#5676ac' },
    { name: 'Digital Teal', hex: '#174f49' },
    { name: 'Ultimate Red', hex: '#b3101c' },
    { name: 'Abyss Black', hex: '#22252a' },
  ],
  // Fuente: xpeng.com/eg/M03.
  'xpeng-m03': [
    { name: 'Nebula White', hex: '#f1f3f4' },
    { name: 'Graphite Grey', hex: '#8393ad' },
    { name: 'Stiller Purple', hex: '#c0aaa6' },
    { name: 'Star Green', hex: '#bccb6e' },
    { name: 'Midnight Black', hex: '#22252a' },
  ],
  // Fuente: sala de prensa de Lexus (RZ 2024). Tonos APROXIMADOS, sin foto oficial.
  'lexus-rz': [
    { name: 'Eminent White Pearl', hex: '#f1f3f4' },
    { name: 'Iridium', hex: '#b3b7bb' },
    { name: 'Cloudburst Gray', hex: '#6e747b' },
    { name: 'Ether', hex: '#8ea9c2' },
    { name: 'Copper Crest', hex: '#a8583a' },
    { name: 'Caviar', hex: '#22252a' },
  ],
  // Fuente: colores del Model 3 2022. Tonos APROXIMADOS, tesla.com no se pudo leer.
  'tesla-model3': [
    { name: 'Pearl White', hex: '#f1f3f4' },
    { name: 'Midnight Silver', hex: '#54585d' },
    { name: 'Deep Blue', hex: '#17408c' },
    { name: 'Red Multi-Coat', hex: '#b3121f' },
    { name: 'Solid Black', hex: '#22252a' },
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
