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
  'aion i60': 'aion-i60',
  'audi e-tron 55': 'audi-etron55',
  'audi q4 e-tron': 'audi-q4',
  'bmw i4': 'bmw-i4',
  'bmw ix1': 'bmw-ix1',
  'bmw ix3': 'bmw-ix3',
  'byd dolphin': 'byd-dolphin',
  'byd han': 'byd-han',
  'byd seal': 'byd-seal',
  'byd seal u': 'byd-seal-u',
  'byd sealion 7': 'byd-sealion7',
  'byd tang ev': 'byd-tang',
  'chery omoda eq5': 'chery-omoda-e5',
  'hyundai ioniq 6': 'hyundai-ioniq6',
  'hyundai kona electric': 'hyundai-kona',
  'jac e-js1': 'jac-ejs1',
  'jac e-js4': 'jac-ejs4',
  'jac iev7s': 'jac-iev7s',
  'jetour dashing ev': 'jetour-dashing',
  'kia ev6': 'kia-ev6',
  'kia ev9': 'kia-ev9',
  'kia niro ev': 'kia-niro',
  'mercedes-benz eqa 250': 'mercedes-eqa',
  'mercedes-benz eqb 350': 'mercedes-eqb',
  'mg marvel r electric': 'mg-marvel-r',
  'mg zs ev': 'mg-zs',
  'nissan leaf': 'nissan-leaf',
  'ora funky cat (03)': 'ora-03',
  'porsche taycan': 'porsche-taycan',
  'tesla model y': 'tesla-model-y',
  'volvo c40 recharge': 'volvo-c40',
  'volvo xc40 recharge': 'volvo-xc40',
  'xpeng g6': 'xpeng-g6',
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
// las fotos oficiales, salvo donde dice APROXIMADO. El primero es siempre el
// blanco. El BYD D1 no
// tiene lista confirmada y usa los colores generales.
const MODEL_COLORS: Record<string, CarColor[]> = {
  // Solo los tres que vende BYD Guatemala (byd.com/gt/order/order-yuan-pro),
  // decisión de Rafa. Otros países tienen además verde claro y negro.
  'byd-yuan-pro': [
    { name: 'Skiing White', hex: '#f1f3f4' },
    { name: 'Time Grey', hex: '#7b7e85' },
    { name: 'Malachite Darkcyan', hex: '#083d57' },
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
  // --- Segunda tanda (30 dic 2026): los nombres tienen la fuente indicada; los
  // tonos son APROXIMADOS. El BYD Seal U y el JAC iEV7S no tienen lista
  // confirmada y usan los colores generales, igual que el BYD D1.
  // Fuente: CarNewsChina, lanzamiento (nov 2025).
  'aion-i60': [
    { name: 'Arctic White', hex: '#f1f3f4' },
    { name: 'Holographic Silver', hex: '#b9bec3' },
    { name: 'Seafire Grey', hex: '#6c7378' },
    { name: 'Warm Velvet Gold', hex: '#c3ab8b' },
    { name: 'Galaxy Blue', hex: '#2f5b94' },
    { name: 'Night Shadow Black', hex: '#22252a' },
  ],
  // Fuente: listas de pintura Audi e-tron 2023 (AutoPadre, AutomotiveTouchup).
  'audi-etron55': [
    { name: 'Glacier White', hex: '#f1f3f4' },
    { name: 'Florett Silver', hex: '#b5babf' },
    { name: 'Chronos Gray', hex: '#72777c' },
    { name: 'Typhoon Gray', hex: '#4b5257' },
    { name: 'Mythos Black', hex: '#22252a' },
  ],
  // Fuente: Audi MediaCenter.
  'audi-q4': [
    { name: 'Glacier White', hex: '#f1f3f4' },
    { name: 'Floret Silver', hex: '#b5babf' },
    { name: 'Stone Gray', hex: '#8d9294' },
    { name: 'Typhoon Gray', hex: '#4b5257' },
    { name: 'Geyser Blue', hex: '#7fa0b2' },
    { name: 'Navarra Blue', hex: '#1c3a66' },
    { name: 'Aurora Violet', hex: '#453c59' },
    { name: 'Mythos Black', hex: '#22252a' },
  ],
  // Fuente: AutoPadre 2025 y sala de prensa de BMW.
  'bmw-i4': [
    { name: 'Alpine White', hex: '#f1f3f4' },
    { name: 'Brooklyn Grey', hex: '#8f979c' },
    { name: 'Skyscraper Grey', hex: '#6b7176' },
    { name: 'Dravit Grey', hex: '#4a4b4c' },
    { name: 'Portimao Blue', hex: '#1d57a0' },
    { name: 'Tanzanite Blue', hex: '#1b2b54' },
    { name: 'Cape York Green', hex: '#3e5f57' },
    { name: 'Vegas Red', hex: '#a3141f' },
    { name: 'Black Sapphire', hex: '#22252a' },
  ],
  // Fuente: Autocar India (iX1).
  'bmw-ix1': [
    { name: 'Mineral White', hex: '#f1f3f4' },
    { name: 'Skyscraper Grey', hex: '#6b7176' },
    { name: 'Sparkling Copper Grey', hex: '#85776d' },
    { name: 'Portimao Blue', hex: '#1d57a0' },
    { name: 'Carbon Black', hex: '#1b2230' },
  ],
  // Fuente: sala de prensa de BMW Reino Unido (iX3 M Sport).
  'bmw-ix3': [
    { name: 'Mineral White', hex: '#f1f3f4' },
    { name: 'Sophisto Grey', hex: '#55585b' },
    { name: 'Phytonic Blue', hex: '#1f4a78' },
    { name: 'Carbon Black', hex: '#1b2230' },
  ],
  // Fuente: byd.com/eu.
  'byd-dolphin': [
    { name: 'Skiing White', hex: '#f1f3f4' },
    { name: 'Atlantis Grey', hex: '#5d6468' },
    { name: 'Surfing Blue', hex: '#4f9fc4' },
    { name: 'Coral Pink', hex: '#e0a19a' },
  ],
  // Fuente: ficha del Han EV para Europa.
  'byd-han': [
    { name: 'Snow White', hex: '#f1f3f4' },
    { name: 'Time Grey', hex: '#7b7e85' },
    { name: 'Ai Blue', hex: '#2c5a8c' },
    { name: 'Emperor Red', hex: '#9e1b24' },
    { name: 'Space Black', hex: '#22252a' },
  ],
  // Fuente: folleto de BYD Australia 2025, más Arctic Blue (CarWale).
  'byd-seal': [
    { name: 'Aurora White', hex: '#f1f3f4' },
    { name: 'Atlantis Grey', hex: '#5d6468' },
    { name: 'Shark Grey', hex: '#868d93' },
    { name: 'Arctic Blue', hex: '#7ba9c4' },
    { name: 'Cosmos Black', hex: '#22252a' },
  ],
  // Fuente: Autocar India.
  'byd-sealion7': [
    { name: 'Aurora White', hex: '#f1f3f4' },
    { name: 'Shark Grey', hex: '#868d93' },
    { name: 'Atlantis Grey', hex: '#5d6468' },
    { name: 'Cosmos Black', hex: '#22252a' },
  ],
  // Fuente: ficha de BYD para Bélgica y Alemania.
  'byd-tang': [
    { name: 'Snow White', hex: '#f1f3f4' },
    { name: 'Mountain Grey', hex: '#74797d' },
    { name: 'Stony Blue', hex: '#4a6a86' },
    { name: 'Emperor Red', hex: '#9e1b24' },
    { name: 'Silver Sand Black', hex: '#2b2d30' },
  ],
  // Fuente: Carmudi e Illawarra Mercury (Omoda / Chery E5).
  'chery-omoda-e5': [
    { name: 'Lunar White', hex: '#f1f3f4' },
    { name: 'Saturn Silver', hex: '#b5babf' },
    { name: 'Mercurial Grey', hex: '#6e7378' },
    { name: 'Titan Green', hex: '#5c7a6c' },
    { name: 'Midnight Blue', hex: '#1f3558' },
    { name: 'Martian Red', hex: '#b01c24' },
    { name: 'Space Black', hex: '#22252a' },
  ],
  // Fuente: Hyundai Canadá, Hyundai Filipinas y Dublin Hyundai (2025).
  'hyundai-ioniq6': [
    { name: 'Serenity White', hex: '#f1f3f4' },
    { name: 'Curated Silver', hex: '#b3b6b8' },
    { name: 'Gravity Gold Matte', hex: '#bdb8ae' },
    { name: 'Nocturne Gray', hex: '#565b61' },
    { name: 'Transmission Blue', hex: '#2c4a78' },
    { name: 'Abyss Black', hex: '#22252a' },
  ],
  // Fuente: folleto de Hyundai Canadá 2024.
  'hyundai-kona': [
    { name: 'Atlas White', hex: '#f1f3f4' },
    { name: 'Cyber Gray', hex: '#94979b' },
    { name: 'Ecotronic Gray', hex: '#4d5355' },
    { name: 'Mirage Green', hex: '#9aa88f' },
    { name: 'Meta Blue', hex: '#5676ac' },
    { name: 'Ultimate Red', hex: '#b3101c' },
    { name: 'Abyss Black', hex: '#22252a' },
  ],
  // Fuente: Motor Agora 2023 (Brasil), sin nombres comerciales.
  'jac-ejs1': [
    { name: 'Blanco', hex: '#f1f3f4' },
    { name: 'Celeste', hex: '#7fc4dc' },
    { name: 'Azul', hex: '#2456a0' },
    { name: 'Amarillo', hex: '#e3c22f' },
    { name: 'Rosa', hex: '#e3a3b4' },
    { name: 'Rojo', hex: '#b81c24' },
  ],
  // Fuente: Motor Agora 2023 (Brasil), sin nombres comerciales.
  'jac-ejs4': [
    { name: 'Blanco', hex: '#f1f3f4' },
    { name: 'Gris oscuro', hex: '#55595e' },
    { name: 'Azul', hex: '#2456a0' },
    { name: 'Rojo', hex: '#b81c24' },
    { name: 'Negro', hex: '#22252a' },
  ],
  // Fuente: Mudah (Malasia).
  'jetour-dashing': [
    { name: 'Khaki White', hex: '#e6e2d6' },
    { name: 'Phantom Grey', hex: '#6a6f74' },
    { name: 'Aurora Green', hex: '#3f6b5a' },
    { name: 'Hematite Red', hex: '#9e2026' },
    { name: 'Carbon Black', hex: '#22252a' },
  ],
  // Fuente: sala de prensa de Kia Europa (2024).
  'kia-ev6': [
    { name: 'Snow White Pearl', hex: '#f1f3f4' },
    { name: 'Glacier', hex: '#b9c6cc' },
    { name: 'Wolf Gray', hex: '#83888c' },
    { name: 'Interstellar Gray', hex: '#4c5056' },
    { name: 'Yacht Blue', hex: '#23426b' },
    { name: 'Runway Red', hex: '#b3151d' },
    { name: 'Aurora Black Pearl', hex: '#22252a' },
  ],
  // Fuente: AutoPadre 2024.
  'kia-ev9': [
    { name: 'Snow White Pearl', hex: '#f1f3f4' },
    { name: 'Ivory Silver', hex: '#c2c0b8' },
    { name: 'Pebble Gray', hex: '#8b8d8c' },
    { name: 'Panthera Metal', hex: '#505357' },
    { name: 'Ocean Blue', hex: '#27506e' },
    { name: 'Iceberg Green', hex: '#5d7a72' },
    { name: 'Aurora Black Pearl', hex: '#22252a' },
  ],
  // Fuente: concesionarios Kia de EE. UU. (2024).
  'kia-niro': [
    { name: 'Snow White Pearl', hex: '#f1f3f4' },
    { name: 'Steel Gray', hex: '#a0a5a9' },
    { name: 'Graphite Gray', hex: '#55595e' },
    { name: 'Cityscape Green', hex: '#5f6b52' },
    { name: 'Mineral Blue', hex: '#41698a' },
    { name: 'Runway Red', hex: '#b3151d' },
    { name: 'Aurora Black Pearl', hex: '#22252a' },
  ],
  // Fuente: CarWale y CarDekho.
  'mercedes-eqa': [
    { name: 'Polar White', hex: '#f1f3f4' },
    { name: 'High-Tech Silver', hex: '#b7bbbe' },
    { name: 'Mountain Grey', hex: '#5a5e63' },
    { name: 'Spectral Blue', hex: '#2b5fa3' },
    { name: 'Patagonia Red', hex: '#8f141c' },
    { name: 'Cosmos Black', hex: '#22252a' },
  ],
  // Fuente: AutoPadre (EQB 350, 2024).
  'mercedes-eqb': [
    { name: 'Polar White', hex: '#f1f3f4' },
    { name: 'Cirrus Silver', hex: '#c3c6c5' },
    { name: 'Mountain Grey', hex: '#5a5e63' },
    { name: 'Starling Blue', hex: '#3c5872' },
    { name: 'Patagonia Red', hex: '#8f141c' },
    { name: 'Cosmos Black', hex: '#22252a' },
  ],
  // Fuente: folleto de MG para Europa.
  'mg-marvel-r': [
    { name: 'Pearl White', hex: '#f1f3f4' },
    { name: 'Kirin Grey', hex: '#6f7479' },
    { name: 'Prism Blue', hex: '#2a5b9c' },
    { name: 'Pebble Black', hex: '#22252a' },
  ],
  // Fuente: MG Reino Unido.
  'mg-zs': [
    { name: 'Arctic White', hex: '#f1f3f4' },
    { name: 'Monument Silver', hex: '#9fa4a8' },
    { name: 'Battersea Blue', hex: '#2c6ea6' },
    { name: 'Dynamic Red', hex: '#a8141c' },
    { name: 'Black Pearl', hex: '#22252a' },
  ],
  // Fuente: prensa y concesionarios Nissan (2023-2024).
  'nissan-leaf': [
    { name: 'Glacier White', hex: '#f1f3f4' },
    { name: 'Brilliant Silver', hex: '#b7bbbe' },
    { name: 'Gun Metallic', hex: '#5b5e62' },
    { name: 'Deep Blue Pearl', hex: '#1e3a73' },
    { name: 'Scarlet Ember', hex: '#9c1a22' },
  ],
  // Fuente: The Driven y Carwow (Funky Cat).
  'ora-03': [
    { name: 'Hamilton White', hex: '#f1f3f4' },
    { name: 'Nebula Green', hex: '#a9bfae' },
    { name: 'Aurora Green', hex: '#2f6b57' },
    { name: 'Glacier Blue', hex: '#9cc0cf' },
    { name: 'Mars Red', hex: '#b0202a' },
    { name: 'Starry Black', hex: '#22252a' },
  ],
  // Fuente: concesionarios Porsche de EE. UU. (2024).
  'porsche-taycan': [
    { name: 'White', hex: '#f1f3f4' },
    { name: 'Volcano Grey', hex: '#54585c' },
    { name: 'Frozen Blue', hex: '#a9bfcc' },
    { name: 'Gentian Blue', hex: '#1f3f73' },
    { name: 'Carmine Red', hex: '#9e1420' },
    { name: 'Black', hex: '#22252a' },
  ],
  // Fuente: AutoPadre 2023.
  'tesla-model-y': [
    { name: 'Pearl White', hex: '#f1f3f4' },
    { name: 'Midnight Silver', hex: '#54585d' },
    { name: 'Deep Blue', hex: '#17408c' },
    { name: 'Red Multi-Coat', hex: '#b3121f' },
    { name: 'Solid Black', hex: '#22252a' },
  ],
  // Fuente: AutoPadre 2023.
  'volvo-c40': [
    { name: 'Crystal White', hex: '#f1f3f4' },
    { name: 'Silver Dawn', hex: '#b9b8b3' },
    { name: 'Thunder Grey', hex: '#55595d' },
    { name: 'Fjord Blue', hex: '#3f6079' },
    { name: 'Sage Green', hex: '#6c7766' },
    { name: 'Fusion Red', hex: '#9a1b24' },
    { name: 'Onyx Black', hex: '#22252a' },
  ],
  // Fuente: AutoPadre 2024 y CarDekho.
  'volvo-xc40': [
    { name: 'Crystal White', hex: '#f1f3f4' },
    { name: 'Bright Dusk', hex: '#c8bcae' },
    { name: 'Vapour Grey', hex: '#8f9496' },
    { name: 'Cloud Blue', hex: '#a7bac6' },
    { name: 'Fjord Blue', hex: '#3f6079' },
    { name: 'Onyx Black', hex: '#22252a' },
  ],
  // Fuente: ZigWheels y CarsGuide.
  'xpeng-g6': [
    { name: 'Arctic White', hex: '#f1f3f4' },
    { name: 'Silver Frost', hex: '#b4b9bd' },
    { name: 'Graphite Grey', hex: '#5d6166' },
    { name: 'Stellar Purple', hex: '#b3a6bb' },
    { name: 'Fiery Orange', hex: '#d9622b' },
    { name: 'Midnight Black', hex: '#22252a' },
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
