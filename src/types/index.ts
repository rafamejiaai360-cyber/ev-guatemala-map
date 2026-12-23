export type ConnectorType = 'CCS2' | 'CHAdeMO' | 'Type2' | 'J1772' | 'GBT' | 'CCS1';

/** Estado operativo que pone el admin (o el dueño). Oct 2026: + partial
 *  (funciona parcialmente), closed (cerrada temporalmente) y gone (ya no
 *  existe: sale del mapa; solo el admin la sigue viendo para restaurarla). */
export type ChargerStatus = 'active' | 'partial' | 'maintenance' | 'closed' | 'offline' | 'gone';

export type ChargerLevel = 'L1' | 'L2' | 'DC';

export interface Connector {
  type: ConnectorType;
  power_kw: number;
  level: ChargerLevel;
  /** En falla mientras otros conectores de la estación sí funcionan (dic 2026). */
  out?: boolean;
}

export type VerificationStatus = 'pending' | 'verified' | 'error';

export type StationType = 'public' | 'residential';

/** Categoría que se ve en el mapa (color del pin y filtro rápido). No es un
 *  campo guardado: sale de `type` + `access` (ver utils/stationKind.ts).
 *  verde = pública, naranja = semi-pública (clientes, huéspedes, socios),
 *  azul = residencial. Oct 2026. */
export type StationKind = 'public' | 'semi-public' | 'residential';

// Estado real de frescura que expone la API desde D1:
// verified = confirmada hace <90 dias y sin reportes abiertos
// stale    = la ultima confirmacion ya envejecio
// flagged  = legado: antes 2+ reportes la marcaban sola (ya no, oct 2026)
export type FreshnessStatus = 'pending' | 'verified' | 'stale' | 'flagged';

export interface ChargerStation {
  id: string;
  type?: StationType;
  name: string;
  address: string;
  zone: string;
  lat: number;
  lng: number;
  status: ChargerStatus;
  connectors: Connector[];
  /** Conectores de AUTO que también cargan aquí con un adaptador que presta
   *  la estación (ej. CCS2 en una estación GB/T + CCS1). Oct 2026. */
  adapters?: ConnectorType[];
  network: string;
  access: 'public' | 'semi-public' | 'private';
  /** Notas para usuarios (visibles para todos). */
  notes?: string;
  /** Historial de verificación con correos — solo llega al admin. */
  verificationLog?: string;
  /** Precio en quetzales por kWh; 0 = gratis, ausente = no informado. */
  pricePerKwh?: number;
  image_url?: string;
  verification?: VerificationStatus;
  freshness?: FreshnessStatus;
  lastConfirmedAt?: string;
  confirmCount?: number;
  openReports?: number;
  googleMapsUrl?: string;
  /** Residencial vista por el público: lat/lng desplazados 250–600 m por
   *  privacidad del dueño; sin dirección ni link exacto (Worker, oct 2026). */
  approximate?: boolean;
  /** Estado publicado por el dueño desde "Mis estaciones" (oct 2026). */
  statusNote?: string;
  statusUpdatedAt?: string;
  statusByOwner?: boolean;
  /** El último estado lo puso el admin (tras revisar reportes, oct 2026). */
  statusByAdmin?: boolean;
  /** Quién dio de alta la estación. Solo viene poblado cuando la API lo
   *  entrega a un admin (ver worker/index.ts handleGetStationsFromD1) —
   *  protege a quien registró una estación residencial. */
  createdByEmail?: string | null;
  createdByName?: string | null;
}

export interface Review {
  id: string;
  stationId: string;
  stationName: string;
  rating: number;
  text: string;
  author: string;
  date: string;
}

export interface RatingInfo {
  avg: number;
  count: number;
}

export interface Vehicle {
  id: string;
  brand: string;
  model: string;
  year: string;
  range_km: number;
  /** Ausentes hasta confirmar el dato contra la unidad real vendida en
   *  Guatemala — no se muestran ni se usan para filtrar por compatibilidad
   *  mientras no estén confirmados. */
  battery_kwh?: number;
  compatible_connectors?: ConnectorType[];
  /** Aclaración corta (tooltip) para casos confirmados donde el conector
   *  físico varía según el origen de importación — no usar para datos
   *  simplemente no confirmados, esos deben quedar sin battery_kwh/connectors. */
  adapter_note?: string;
  /** Foto o ícono pequeño del modelo (ruta en /public/vehicles/... o URL),
   *  para la lista de "Mi vehículo". Opcional: sin ella se muestra un ícono
   *  genérico de auto. Se llenará con las fichas técnicas oficiales. */
  image_url?: string;
  /** true solo si el admin confirmó la ficha con una fuente oficial. */
  verified?: boolean;
  /** Fuente o nota de verificación (enlace a ficha técnica, agencia…). */
  source?: string;
}

/** Estación de la que el usuario es dueño ("Mis estaciones", GET /api/my-stations). */
export interface MyStation {
  id: string;
  name: string;
  type: StationType;
  zone: string;
  status: ChargerStatus;
  /** active = publicada · pending = en revisión · rejected = no aprobada */
  approval: 'active' | 'pending' | 'rejected';
  statusNote: string | null;
  statusUpdatedAt: string;
  statusByOwner: boolean;
  requests30d: number;
  requestsTotal: number;
}
