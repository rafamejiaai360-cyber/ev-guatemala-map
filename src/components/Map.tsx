import React, { useEffect, useRef, useCallback, useMemo, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Tooltip, Circle, Polyline, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
// Permite girar el mapa (modo ruta: "lo que tienes enfrente, arriba").
// Debe cargarse después de Leaflet y antes de crear el mapa.
import 'leaflet-rotate';
import { useStore, vehicleFilterActive } from '../store/useStore';
import { primeRouteSound } from './mobile/routeEngine';
import { requestCompass, useCompassWhenLocated } from './mobile/heading';
import type { ChargerStation } from '../types';
import { stationKind } from '../utils/stationKind';
import { TYPE_LABEL } from './mobile/shared';
import { avatarFor, paintFor } from '../data/vehicleAvatars';
import { usePaintedCar } from '../utils/carPaint';

const isTouch = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

// Fix Leaflet default icon URLs broken by bundlers
delete (L.Icon.Default.prototype as unknown as Record<string, unknown>)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

const iconCache = new Map<string, L.DivIcon>();

// Pin en forma de gota con un enchufe de línea fina.
// Relleno = TIPO de estación (quién la ofrece): verde = pública, azul = residencial;
// gris si está fuera de servicio.
// Punto en la esquina = ESTADO cuando no está activa: medio ámbar = funciona parcialmente,
// ámbar = mantenimiento, rojo = cerrada temporalmente / fuera de servicio (pin gris).
// Siguen siendo dos señales independientes, como se acordó el 14 jul 2026,
// pero el estado ya no usa un borde grueso: solo aparece cuando hay algo que avisar.
const PLUG_SVG = '<svg class="ev-pin-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 2.5v4.5M15 2.5v4.5M6.5 7h11v3.5a5.5 5.5 0 0 1-11 0zM12 16v5.5"/></svg>';

function makeStationIcon(type: string, status: string, selected: boolean) {
  const key = `${type}-${status}-${selected}`;
  if (iconCache.has(key)) return iconCache.get(key)!;
  const dot = status !== 'active' ? `<span class="ev-pin-dot ${status}"></span>` : '';
  const icon = L.divIcon({
    className: 'ev-pin-wrap',
    html: `<div class="ev-pin ${type} ${status}${selected ? ' sel' : ''}"><span class="ev-pin-shape"></span>${PLUG_SVG}${dot}</div>`,
    iconSize: [30, 30],
    // La punta de la gota queda ~21 px debajo del centro (cuadrado de 30 px rotado 45°)
    iconAnchor: [15, 36],
    popupAnchor: [0, -38],
    tooltipAnchor: [0, -34],
  });
  iconCache.set(key, icon);
  return icon;
}

// Círculo de grupo: franja alrededor repartida en verde (públicas), naranja
// (semi-públicas) y azul (residenciales) según cuántas hay de cada una.
function makeClusterIcon(count: number, semi: number, residential: number) {
  const key = `cluster-${count}-${semi}-${residential}`;
  if (iconCache.has(key)) return iconCache.get(key)!;
  const size = (count >= 10 ? 40 : 34) + 6; // + franja de 3 px por lado
  const pub = Math.round(((count - semi - residential) / count) * 100);
  const semiEnd = Math.round(((count - residential) / count) * 100);
  const icon = L.divIcon({
    className: 'ev-pin-wrap',
    html: `<div class="ev-cluster" style="--pub:${pub}%;--semi:${semiEnd}%;min-width:${size}px;height:${size}px"><span>${count}</span></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
  iconCache.set(key, icon);
  return icon;
}

// Punto azul del usuario con un "haz" que apunta hacia donde va o mira
// (oculto mientras no se conoce la dirección). El haz se gira desde
// UserMarker sin recrear el ícono.
const userIcon = L.divIcon({
  className: 'ev-me-wrap',
  html: '<div class="ev-me"><span class="ev-me-cone"></span><span class="ev-me-dot"></span></div>',
  iconSize: [56, 56],
  iconAnchor: [28, 28],
});

// Con "Mi auto" elegido (y si ese modelo tiene avatar), el usuario se ve como su
// propio auto en planta, del color que eligió, en lugar del punto azul.
const HEADLIGHTS = '<svg class="ev-me-beam" viewBox="0 0 110 98" aria-hidden="true"><defs><linearGradient id="ev-beam" x1="0" y1="1" x2="0" y2="0"><stop offset="0"/><stop offset=".5"/><stop offset="1"/></linearGradient></defs><path d="M46 98 12 14Q32-2 56 8L51 98Z"/><path d="M64 98 98 14Q78-2 54 8L59 98Z"/></svg>';

function makeCarIcon(src: string) {
  return L.divIcon({
    className: 'ev-me-wrap',
    html: `<div class="ev-me car"><span class="ev-me-wave"></span><span class="ev-me-wave"></span><span class="ev-me-wave"></span><span class="ev-me-ring"></span><span class="ev-me-cone">${HEADLIGHTS}</span><img class="ev-me-car" src="${src}" alt="" draggable="false"></div>`,
    iconSize: [56, 56],
    iconAnchor: [28, 28],
  });
}

const CONNECTOR_LEVEL_STYLE: Record<string, React.CSSProperties> = {
  DC: { background: '#fef3c7', color: '#92400e' },
  L2: { background: '#f3f4f6', color: '#374151' },
  L1: { background: '#f3f4f6', color: '#374151' },
};

const STATUS_COLOR: Record<string, string> = {
  active: '#22c55e',
  partial: '#f59e0b',
  maintenance: '#f59e0b',
  closed: '#ef4444',
  offline: '#ef4444',
};

function StationTooltipContent({ station }: { station: ChargerStation }) {
  return (
    <div style={{ minWidth: '210px', fontFamily: 'Inter, system-ui, sans-serif' }}>
      {station.image_url && (
        <img
          src={station.image_url}
          alt={station.name}
          style={{ width: '100%', height: '120px', objectFit: 'cover', display: 'block' }}
        />
      )}
      <div style={{ padding: '10px 12px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '7px' }}>
          <span style={{
            width: '8px', height: '8px', borderRadius: '50%', flexShrink: 0, marginTop: '3px',
            background: STATUS_COLOR[station.status] ?? '#6b7280',
          }} />
          <div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: '#111827', lineHeight: 1.3 }}>
              {station.name}
            </div>
            <div style={{ fontSize: '11px', color: '#6b7280', marginTop: '2px' }}>
              {TYPE_LABEL[stationKind(station)]} · {station.zone} · {station.network}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '4px', marginTop: '8px', flexWrap: 'wrap' }}>
          {station.connectors.map((c, i) => (
            <span key={i} style={{
              fontSize: '10px', padding: '2px 6px', borderRadius: '4px', fontWeight: 500,
              ...(CONNECTOR_LEVEL_STYLE[c.level] ?? CONNECTOR_LEVEL_STYLE.L2),
            }}>
              {c.type}{c.power_kw > 0 ? ` ${c.power_kw} kW` : ''}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

type Variant = 'desktop' | 'mobile';

/** Tras mover el mapa o abrir una estación en modo ruta, el seguimiento
 *  vuelve solo después de este tiempo sin tocar el mapa. */
const FOLLOW_RESUME_MS = 15000;

function MapController({ variant }: { variant: Variant }) {
  const { selectedStationId, stations, userLocation } = useStore();
  const map = useMap();
  const prevSelectedRef = useRef<string | null>(null);
  const mapFocus = useStore((s) => s.mapFocus);

  const centerOn = useCallback((station: ChargerStation, minZoom: number) => {
    const zoom = Math.max(map.getZoom(), minZoom);
    let target = L.latLng(station.lat, station.lng);
    // En celular la tarjeta flotante tapa la mitad de abajo: subimos el pin
    // para que quede visible por encima de ella. En computadora el mapa
    // ya ocupa solo el área libre a la derecha de la lista: va centrado.
    if (variant === 'mobile' && !window.matchMedia('(min-width: 1024px)').matches) {
      target = map.unproject(map.project(target, zoom).add([0, 110]), zoom);
    }
    map.setView(target, zoom, { animate: true });
  }, [map, variant]);

  // "Ver en el mapa" (desde la ficha o la lista): acerca más que un toque
  // normal, para ver la calle. Va antes que el efecto de abajo para que este
  // no mueva el mapa otra vez por la misma estación.
  const focusSeq = mapFocus?.seq;
  useEffect(() => {
    if (!mapFocus) return;
    const station = useStore.getState().stations.find((s) => s.id === mapFocus.id);
    if (station) centerOn(station, 17);
    prevSelectedRef.current = mapFocus.id;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSeq, centerOn]);

  useEffect(() => {
    if (selectedStationId && selectedStationId !== prevSelectedRef.current) {
      const station = stations.find((s) => s.id === selectedStationId);
      if (station) centerOn(station, 15);
    }
    prevSelectedRef.current = selectedStationId;
  }, [selectedStationId, stations, centerOn]);

  // Modo ruta: el mapa sigue al usuario sin cambiarle el zoom. Si mueve el
  // mapa con el dedo o abre una estación, el seguimiento se pausa y vuelve
  // solo a los 15 s sin tocar el mapa (o al tocar "Centrar" / "Mi ubicación").
  // Antes, con una estación seleccionada se quedaba pausado para siempre.
  const routeMode = useStore((s) => s.routeMode);
  const routeFollow = useStore((s) => s.routeFollow);
  const setRouteFollow = useStore((s) => s.setRouteFollow);
  const startedRef = useRef(false);
  const resumeRef = useRef<number | undefined>(undefined);
  const pauseFollow = useCallback(() => {
    if (!useStore.getState().routeMode) return;
    setRouteFollow(false);
    window.clearTimeout(resumeRef.current);
    resumeRef.current = window.setTimeout(() => setRouteFollow(true), FOLLOW_RESUME_MS);
  }, [setRouteFollow]);
  useEffect(() => {
    if (!routeMode || routeFollow) window.clearTimeout(resumeRef.current);
  }, [routeMode, routeFollow]);
  useEffect(() => () => window.clearTimeout(resumeRef.current), []);
  useMapEvents({ dragstart: pauseFollow, drag: pauseFollow });
  useEffect(() => {
    if (selectedStationId) pauseFollow();
  }, [selectedStationId, pauseFollow]);

  useEffect(() => {
    if (!userLocation) return;
    const at: [number, number] = [userLocation.lat, userLocation.lng];
    if (!routeMode) {
      startedRef.current = false;
      map.setView(at, 14, { animate: true });
      return;
    }
    if (!routeFollow) return;
    if (!startedRef.current) {
      startedRef.current = true;
      map.setView(at, Math.max(map.getZoom(), 15), { animate: true });
      return;
    }
    map.panTo(at, { animate: true });
  }, [userLocation, routeMode, routeFollow, map]);

  // Modo ruta con "girar con mi dirección": lo que el usuario tiene enfrente
  // queda arriba. Fuera del modo ruta (o con "norte arriba") vuelve a 0.
  const userHeading = useStore((s) => s.userHeading);
  const headingUp = useStore((s) => s.headingUp);
  useEffect(() => {
    const target = routeMode && headingUp && userHeading != null ? (360 - userHeading) % 360 : 0;
    if (Math.round(map.getBearing()) !== Math.round(target)) map.setBearing(target);
  }, [routeMode, headingUp, userHeading, map]);

  return null;
}

// Tocar una zona vacía del mapa cierra la tarjeta / ficha de la estación
// elegida. Leaflet no dispara "click" del mapa al tocar un pin ni al
// arrastrar, así que solo responde a un toque sobre el mapa en sí.
function ClearSelectionOnMapClick() {
  useMapEvents({
    click: () => {
      const { selectedStationId, setSelectedStationId } = useStore.getState();
      if (selectedStationId) setSelectedStationId(null);
    },
  });
  return null;
}

function DisableTap() {
  const map = useMap();
  useEffect(() => {
    // Leaflet's tap handler causes 300ms delay and freezes on iOS — disable it
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (map as any).tap?.disable();
  }, [map]);
  return null;
}

function useLocate() {
  const { setUserLocation, pulseMyCar } = useStore();
  return useCallback(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => { setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }); pulseMyCar(); },
      (err) => console.warn('Geolocation error:', err),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }, [setUserLocation, pulseMyCar]);
}

function GeolocationButton() {
  const locate = useLocate();
  return (
    <button
      onClick={locate}
      title="Mi ubicación"
      className="absolute bottom-[calc(2rem+var(--safe-bottom))] right-4 z-[700] w-10 h-10 bg-white rounded-full shadow-md border border-gray-200 flex items-center justify-center hover:bg-gray-50 transition-colors"
    >
      <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="#3b82f6" strokeWidth={2}>
        <circle cx="12" cy="12" r="3" />
        <path strokeLinecap="round" d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        <circle cx="12" cy="12" r="9" strokeDasharray="2 2" />
      </svg>
    </button>
  );
}

// Agrupa estaciones que en pantalla quedarían a menos de CLUSTER_PX entre sí.
// Se calcula con la proyección del nivel de zoom actual, así que solo cambia al
// acercar o alejar (no al arrastrar el mapa).
const CLUSTER_PX = 44;
const NO_CLUSTER_ZOOM = 17;

type Item =
  | { kind: 'station'; station: ChargerStation }
  | { kind: 'cluster'; key: string; members: ChargerStation[]; lat: number; lng: number };

function StationMarkers({ stations }: { stations: ChargerStation[] }) {
  const map = useMap();
  const selectedStationId = useStore((s) => s.selectedStationId);
  const [zoom, setZoom] = useState(() => map.getZoom());
  // Escucha fija (no useMapEvents): useMapEvents se vuelve a registrar en cada
  // render, y un salto de zoom sin animación ("Ver en el mapa" lo hace en el
  // mismo instante en que esta lista se redibuja) caía en ese hueco: el zoom
  // quedaba viejo y la estación seguía metida en un grupo.
  useEffect(() => {
    const onZoom = () => setZoom(map.getZoom());
    map.on('zoomend', onZoom);
    return () => { map.off('zoomend', onZoom); };
  }, [map]);

  const items = useMemo<Item[]>(() => {
    if (zoom >= NO_CLUSTER_ZOOM) return stations.map((station) => ({ kind: 'station', station }));
    const pts = stations.map((s) => ({ s, p: map.project([s.lat, s.lng], zoom) }));
    const used = new Set<string>();
    const out: Item[] = [];
    for (const a of pts) {
      if (used.has(a.s.id)) continue;
      used.add(a.s.id);
      const members = [a.s];
      for (const b of pts) {
        if (used.has(b.s.id)) continue;
        if (a.p.distanceTo(b.p) < CLUSTER_PX) { used.add(b.s.id); members.push(b.s); }
      }
      if (members.length === 1) { out.push({ kind: 'station', station: a.s }); continue; }
      out.push({
        kind: 'cluster',
        key: members.map((m) => m.id).sort().join('|'),
        members,
        lat: members.reduce((t, m) => t + m.lat, 0) / members.length,
        lng: members.reduce((t, m) => t + m.lng, 0) / members.length,
      });
    }
    return out;
  }, [stations, zoom, map]);

  return (
    <>
      {items.map((it) => {
        if (it.kind === 'cluster') {
          const residential = it.members.filter((m) => stationKind(m) === 'residential').length;
          const semi = it.members.filter((m) => stationKind(m) === 'semi-public').length;
          return (
            <Marker
              key={`c-${it.key}`}
              position={[it.lat, it.lng]}
              icon={makeClusterIcon(it.members.length, semi, residential)}
              eventHandlers={{
                click: () => {
                  const bounds = L.latLngBounds(it.members.map((m) => [m.lat, m.lng] as [number, number]));
                  map.fitBounds(bounds, { padding: [70, 70], maxZoom: NO_CLUSTER_ZOOM, animate: true });
                },
              }}
            />
          );
        }
        const station = it.station;
        return (
          <React.Fragment key={station.id}>
          {/* Residencial con ubicación aproximada: círculo de la zona (radio
              mayor al desplazamiento máximo de 600 m que aplica el Worker). */}
          {station.approximate && zoom >= 12 && (
            <Circle
              center={[station.lat, station.lng]}
              radius={700}
              pathOptions={{ color: '#2563eb', weight: 1, opacity: 0.35, fillColor: '#3b82f6', fillOpacity: 0.08, interactive: false }}
            />
          )}
          <Marker
            position={[station.lat, station.lng]}
            icon={makeStationIcon(stationKind(station), station.status, station.id === selectedStationId)}
            zIndexOffset={station.id === selectedStationId ? 1000 : 0}
            eventHandlers={{
              click: () => {
                const { selectedStationId: cur, setSelectedStationId, setSidebarOpen } = useStore.getState();
                const isAlreadySelected = cur === station.id;
                setSelectedStationId(isAlreadySelected ? null : station.id);
                if (!isAlreadySelected) setSidebarOpen(true);
              },
            }}
          >
            {!isTouch && (
              <Tooltip className="station-tooltip" direction="top" offset={[0, -4]} opacity={1}>
                <StationTooltipContent station={station} />
              </Tooltip>
            )}
          </Marker>
          </React.Fragment>
        );
      })}
    </>
  );
}

export default function EVMap({ variant = 'desktop' }: { variant?: Variant }) {
  const { filteredStations, stations, selectedStationId } = useStore();
  // La estación elegida (p. ej. con "Ver en el mapa" desde Guardadas) se
  // dibuja aunque los filtros actuales la oculten.
  const shown = useMemo(() => {
    if (!selectedStationId || filteredStations.some((s) => s.id === selectedStationId)) return filteredStations;
    const sel = stations.find((s) => s.id === selectedStationId);
    return sel ? [...filteredStations, sel] : filteredStations;
  }, [filteredStations, stations, selectedStationId]);

  return (
    <div className={variant === 'mobile' ? 'absolute inset-0 ev-map-mobile' : 'relative flex-1 h-full'}>
      <MapContainer
        center={[14.6349, -90.5069]}
        zoom={11}
        style={{ width: '100%', height: '100%' }}
        zoomControl={false}
        rotate={true}
        bearing={0}
        touchRotate={false}
        rotateControl={false}
        shiftKeyRotate={false}
      >
        {/* Mapa base: las mismas imágenes de OpenStreetMap de siempre (gratis,
            sin clave), pasadas a grises suaves con un filtro CSS (.ev-tiles en
            index.css) para que los pines sean lo único que resalte.
            Nota (oct 2026): CARTO "Positron" se descartó porque ahora exige
            API key fuera de localhost y mostraba "API KEY REQUIRED". */}
        <TileLayer
          className="ev-tiles"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          keepBuffer={2}
          updateWhenZooming={false}
          updateWhenIdle={true}
        />

        {/* StationMarkers va antes que MapController: así su escucha de zoom
            ya existe cuando MapController salta a una estación al cargar
            (enlace /?estacion=...); si no, los pines quedaban agrupados. */}
        <StationMarkers stations={shown} />

        <TripLayer />
        <MapController variant={variant} />
        <ClearSelectionOnMapClick />
        {isTouch && <DisableTap />}

        {/* User location marker */}
        <UserMarker />
        <CompassStarter />

        {variant === 'mobile' ? <MobileMapTools /> : <ZoomControls />}
      </MapContainer>

      {variant === 'desktop' && <GeolocationButton />}
    </div>
  );
}

// Planificador de viaje (dic 2026): la ruta en azul, salida, destino y las
// paradas de carga numeradas. Se encuadra cada vez que hay un plan nuevo.
function tripPointIcon(kind: 'from' | 'to' | 'stop', label = '') {
  const key = `trip-${kind}-${label}`;
  if (iconCache.has(key)) return iconCache.get(key)!;
  const size = kind === 'stop' ? 26 : 18;
  const icon = L.divIcon({
    className: 'ev-pin-wrap',
    html: `<div class="ev-trip-pt ${kind}">${label}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
  iconCache.set(key, icon);
  return icon;
}

function TripLayer() {
  const map = useMap();
  const trip = useStore((s) => s.tripView);
  const seq = trip?.seq;
  useEffect(() => {
    const { tripView: t, tripFollow, routeFollow } = useStore.getState();
    if (!t || t.line.length < 2) return;
    // Siguiendo el viaje, el mapa va pegado al usuario: un recálculo no debe
    // alejarlo para mostrar toda la ruta (salvo "Ver ruta en el mapa", que
    // pausa el seguimiento antes de pedirlo).
    if (tripFollow && routeFollow) return;
    // En computadora el mapa ya ocupa solo el área libre; en celular se deja
    // aire arriba (filtros) y abajo (barra del viaje y pestañas).
    const wide = window.matchMedia('(min-width: 1024px)').matches;
    map.fitBounds(L.latLngBounds(t.line), {
      paddingTopLeft: wide ? [40, 40] : [30, 150],
      paddingBottomRight: wide ? [70, 40] : [60, 190],
      animate: true,
    });
  }, [seq, map]);
  if (!trip) return null;
  return (
    <>
      <Polyline positions={trip.line} pathOptions={{ color: '#2563eb', weight: 9, opacity: 0.18, interactive: false }} />
      <Polyline positions={trip.line} pathOptions={{ color: '#2563eb', weight: 4.5, opacity: 0.95, interactive: false }} />
      <Marker position={[trip.from.lat, trip.from.lng]} icon={tripPointIcon('from')} interactive={false} zIndexOffset={1500} />
      <Marker position={[trip.to.lat, trip.to.lng]} icon={tripPointIcon('to')} interactive={false} zIndexOffset={1500} />
      {trip.stops.map((s, i) => (
        <Marker
          key={s.stationId}
          position={[s.lat, s.lng]}
          icon={tripPointIcon('stop', String(i + 1))}
          zIndexOffset={1800}
          eventHandlers={{ click: () => useStore.getState().setSelectedStationId(s.stationId) }}
        />
      ))}
    </>
  );
}

/** Grados que el mapa está girado (0 = norte arriba). */
function useMapBearing(): number {
  const map = useMap();
  const [bearing, setBearing] = useState(() => Math.round(map.getBearing()));
  // 'rotate' lo dispara leaflet-rotate (no está en los tipos de Leaflet).
  useEffect(() => {
    const onRotate = () => setBearing(Math.round(map.getBearing()));
    map.on('rotate', onRotate);
    return () => { map.off('rotate', onRotate); };
  }, [map]);
  return bearing;
}

function CompassStarter() {
  useCompassWhenLocated();
  return null;
}

function UserMarker() {
  const { userLocation, userHeading, selectedVehicle, carColor, routeMode, carPulse, pulseMyCar } = useStore();
  const carSrc = usePaintedCar(avatarFor(selectedVehicle)?.top, paintFor(selectedVehicle, carColor).hex, 96);
  const icon = useMemo(() => (carSrc ? makeCarIcon(carSrc) : userIcon), [carSrc]);
  const bearing = useMapBearing();
  const ref = useRef<L.Marker | null>(null);
  const angleRef = useRef<number | null>(null);
  // El haz apunta a la dirección real: rumbo + giro del mapa (los íconos no
  // giran con el mapa, así que hay que sumarlo). El ángulo se acumula sin
  // "dar la vuelta" en 360° para que la animación tome siempre el giro corto.
  useEffect(() => {
    const el = ref.current?.getElement();
    const cone = el?.querySelector<HTMLElement>('.ev-me-cone');
    el?.querySelector('.ev-me')?.classList.toggle('heading', userHeading != null);
    if (!cone) return;
    if (userHeading == null) { cone.style.opacity = '0'; return; }
    const want = (userHeading + bearing) % 360;
    const prev = angleRef.current;
    const next = prev == null ? want : prev + ((((want - prev) % 360) + 540) % 360) - 180;
    angleRef.current = next;
    cone.style.opacity = '1';
    cone.style.transform = `rotate(${next}deg)`;
    const car = el?.querySelector<HTMLElement>('.ev-me-car');
    if (car) car.style.transform = `rotate(${next}deg)`;
  }, [userHeading, bearing, userLocation, icon]);
  // En modo ruta los faros y los anillos llegan más lejos.
  const located = userLocation != null;
  useEffect(() => {
    ref.current?.getElement()?.querySelector('.ev-me')?.classList.toggle('route', routeMode);
  }, [routeMode, located, icon]);
  // Al tocar "Mi ubicación" o el propio auto salen tres ondas: "aquí estoy".
  useEffect(() => {
    const ring = ref.current?.getElement()?.querySelector<HTMLElement>('.ev-me-ring');
    if (!carPulse || !ring) return;
    ring.classList.remove('go');
    void ring.offsetWidth; // reinicia la animación si se toca varias veces
    ring.classList.add('go');
  }, [carPulse]);
  if (!userLocation) return null;
  return (
    <Marker ref={ref} position={[userLocation.lat, userLocation.lng]} icon={icon} zIndexOffset={2000} eventHandlers={{ click: pulseMyCar }}>
      <Popup>
        <div className="text-xs text-gray-700 px-1 py-0.5 font-medium">Tu ubicación</div>
      </Popup>
    </Marker>
  );
}

function ZoomControls() {
  const map = useMap();
  return (
    <div className="absolute bottom-[calc(2rem+var(--safe-bottom))] right-[3.75rem] z-[700] flex flex-col gap-1">
      <button
        onClick={() => map.zoomIn()}
        className="w-10 h-10 bg-white rounded-full shadow-md border border-gray-200 flex items-center justify-center hover:bg-gray-50 transition-colors text-gray-700 text-lg font-light"
      >
        +
      </button>
      <button
        onClick={() => map.zoomOut()}
        className="w-10 h-10 bg-white rounded-full shadow-md border border-gray-200 flex items-center justify-center hover:bg-gray-50 transition-colors text-gray-700 text-lg font-light"
      >
        −
      </button>
    </div>
  );
}

// Botones del mapa en celular: acercar/alejar y "mi ubicación", agrupados a la
// derecha debajo de los filtros (los estilos viven en mobile.css).
function MobileMapTools() {
  const map = useMap();
  const locate = useLocate();
  const { routeMode, setRouteMode, setRouteFollow, headingUp, setHeadingUp, filters, setFilters, selectedVehicle, setSheetRequest, darkMode, setDarkMode, openTripPlanner, tripView } = useStore();
  const bearing = useMapBearing();
  // Enchufe = "Filtrar por mi auto". Sin auto (o con ficha sin conectores
  // confirmados) no hay nada que filtrar: abre "Filtros" para elegirlo.
  const byVehicle = vehicleFilterActive(filters, selectedVehicle);
  const vehicleReady = !!selectedVehicle?.compatible_connectors?.length;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Que tocar los botones no arrastre ni haga zoom en el mapa de fondo
    if (ref.current) {
      L.DomEvent.disableClickPropagation(ref.current);
      L.DomEvent.disableScrollPropagation(ref.current);
    }
  }, []);
  return (
    <div ref={ref} className="m-tools">
      <div className="m-tgroup m-glass">
        <button type="button" className="m-tbtn" aria-label="Acercar" onClick={() => map.zoomIn()}>
          <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
        </button>
        <button type="button" className="m-tbtn" aria-label="Alejar" onClick={() => map.zoomOut()}>
          <svg viewBox="0 0 24 24"><path d="M5 12h14" /></svg>
        </button>
      </div>
      <div className="m-tgroup m-glass">
        <button type="button" className="m-tbtn" aria-label="Mi ubicación" onClick={() => { requestCompass(); if (routeMode) setRouteFollow(true); locate(); }}>
          <svg viewBox="0 0 24 24"><path d="M20.5 3.5 3.5 10.8l7 2.7 2.7 7z" /></svg>
        </button>
        <button
          type="button"
          className={`m-tbtn${routeMode ? ' on' : ''}`}
          aria-label={routeMode ? 'Apagar modo ruta' : 'Encender modo ruta'}
          aria-pressed={routeMode}
          title="Modo ruta: avisa al pasar cerca de una estación"
          onClick={() => { if (!routeMode) { primeRouteSound(); requestCompass(); } setRouteMode(!routeMode); }}
        >
          <svg viewBox="0 0 24 24"><path d="M5 17h14M6.5 17V11l1.8-4.2A2 2 0 0 1 10.1 5.5h3.8a2 2 0 0 1 1.8 1.3L17.5 11v6" /><path d="M6.5 11h11" /><circle cx="8.5" cy="17.5" r="1.5" /><circle cx="15.5" cy="17.5" r="1.5" /></svg>
        </button>
        <button
          type="button"
          className={`m-tbtn${byVehicle ? ' on' : ''}`}
          aria-label={!vehicleReady ? 'Elegir mi auto' : byVehicle ? 'Mostrar todas las estaciones' : `Mostrar solo donde carga mi ${selectedVehicle!.model}`}
          aria-pressed={byVehicle}
          title={!vehicleReady ? 'Elige tu auto para ver solo dónde puede cargar' : byVehicle ? `Solo donde carga tu ${selectedVehicle!.model}. Toca para ver todas.` : `Toca para ver solo donde carga tu ${selectedVehicle!.model}`}
          onClick={() => { if (vehicleReady) setFilters({ vehicleFilter: !byVehicle }); else setSheetRequest('filters'); }}
        >
          <svg viewBox="0 0 24 24"><path d="M9 3v4.5M15 3v4.5" /><path d="M6.5 7.5h11v3.5a5.5 5.5 0 0 1-11 0z" /><path d="M12 16.5V21" /></svg>
        </button>
        {/* Planificar viaje: si llegas, dónde cargar y cuánto tiempo. */}
        <button
          type="button"
          className={`m-tbtn${tripView ? ' on' : ''}`}
          aria-label="Planificar viaje"
          title="Planificar viaje: si llegas y dónde cargar"
          onClick={openTripPlanner}
        >
          <svg viewBox="0 0 24 24"><circle cx="6" cy="18" r="2.2" /><circle cx="18" cy="6" r="2.2" /><path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.8" /></svg>
        </button>
      </div>
      {/* Modo oscuro: botón pequeño de luna/sol, para manejar de noche. */}
      <div className="m-tgroup m-glass m-tgroup-sm">
        <button
          type="button"
          className="m-tbtn"
          aria-label={darkMode ? 'Pasar a modo claro' : 'Pasar a modo oscuro'}
          aria-pressed={darkMode}
          title={darkMode ? 'Modo claro' : 'Modo oscuro'}
          onClick={() => setDarkMode(!darkMode)}
        >
          {darkMode
            ? <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></svg>
            : <svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></svg>}
        </button>
      </div>
      {/* Brújula: en modo ruta alterna "girar con mi dirección" / "norte
          arriba". La aguja roja siempre señala el norte real. */}
      {(routeMode || bearing !== 0) && (
        <div className="m-tgroup m-glass">
          <button
            type="button"
            className={`m-tbtn m-compass${routeMode && headingUp ? ' on' : ''}`}
            aria-label={headingUp ? 'Poner el norte arriba' : 'Girar el mapa con mi dirección'}
            aria-pressed={routeMode && headingUp}
            title={headingUp ? 'El mapa gira con tu dirección. Toca para poner el norte arriba.' : 'Norte arriba. Toca para que el mapa gire con tu dirección.'}
            onClick={() => { if (!headingUp) requestCompass(); setHeadingUp(!headingUp); }}
          >
            <svg viewBox="0 0 24 24" style={{ transform: `rotate(${bearing}deg)` }}>
              <path className="n" d="M12 3.5 15 12H9z" />
              <path className="s" d="M12 20.5 9 12h6z" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
