import { useEffect } from 'react';
import AdminPanel from './components/AdminPanel';
import ScanModal from './components/ScanModal';
import AddStationModal from './components/AddStationModal';
import AuthModal from './components/AuthModal';
import ProfileModal from './components/ProfileModal';
import ContactAdminModal from './components/ContactAdminModal';
import MobileShell from './components/mobile/MobileShell';
import { useStore } from './store/useStore';
import { isAutomatedClient, whenVisible } from './utils/realVisitor';

const isAdminPanel = window.location.pathname === '/admin';
// Enlace directo a una estación (/?estacion=<id>, p. ej. el botón "Mapa" del
// panel de admin): lo resuelve MobileShell. Se lee aquí al cargar porque
// MobileShell lo quita de la dirección apenas lo usa.
const openedAtStation = new URLSearchParams(window.location.search).has('estacion');

// Pide la ubicación del navegador de forma opcional: si el usuario acepta, se
// usa para (a) centrar el mapa ahí y mostrarle las estaciones cercanas, y
// (b) contar la visita con mayor precisión (departamento/ciudad real en vez
// de la aproximación por IP); si la rechaza, la ignora, o el navegador no la
// soporta, resuelve a null sin bloquear ni afectar el uso del mapa. Nunca se
// guardan las coordenadas en el servidor — solo se envían una vez, para que
// el Worker las resuelva a un nombre de lugar y las descarte.
function getOptionalCoords(): Promise<{ coords: { lat: number; lng: number } | null; reason: string | null }> {
  return new Promise(resolve => {
    if (!('geolocation' in navigator)) return resolve({ coords: null, reason: 'no-api' });
    let settled = false;
    const finish = (coords: { lat: number; lng: number } | null, reason: string | null) => {
      if (settled) return;
      settled = true;
      resolve({ coords, reason });
    };
    setTimeout(() => finish(null, 'timeout-outer-10s'), 10000);
    navigator.geolocation.getCurrentPosition(
      pos => finish({ lat: pos.coords.latitude, lng: pos.coords.longitude }, null),
      err => finish(null, `code:${err.code} msg:${err.message}`),
      // Mismos parámetros que el botón manual "Mi ubicación" (GeolocationButton en Map.tsx).
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 300000 }
    );
  });
}

export default function App() {
  const { scanModalOpen, addStationModalOpen, authModalOpen, profileModalOpen, contactAdminModalOpen, loadRatings, loadDynamicStations, loadCurrentUser, loadVehicles, setUserLocation } = useStore();

  useEffect(() => {
    loadRatings();
    loadDynamicStations();
    loadCurrentUser();
    loadVehicles();
    if (!isAdminPanel) {
      getOptionalCoords().then(({ coords, reason }) => {
        // Si se abrió el enlace de una estación, no mover el mapa a la
        // ubicación del usuario (taparía la estación pedida).
        if (coords && !openedAtStation) setUserLocation(coords);
        // No contar visitas de sesiones con acceso de administrador (ej. Rafa
        // revisando el mapa público ya logueado) — el contador es para medir
        // impacto real de usuarios, no las propias revisiones del admin.
        // ev_no_count: este navegador ya inició sesión como admin alguna vez
        // (se queda marcado aunque después cierre sesión).
        const { isAdminAuthenticated, currentUser } = useStore.getState();
        if (isAdminAuthenticated || currentUser?.role === 'admin') return;
        try { if (localStorage.getItem('ev_no_count') === '1') return; } catch { /* sin almacenamiento */ }
        // Solo personas reales (8 dic 2026): ni robots/navegadores
        // automáticos ni páginas precargadas que nadie llegó a ver. El Worker
        // vuelve a filtrar (isAutomated).
        if (isAutomatedClient()) return;
        whenVisible(() => {
          fetch('/api/visits', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...(coords ?? {}), geoError: coords ? undefined : reason }),
          }).catch(() => {});
        });
      });
    }
  }, []);

  if (isAdminPanel) return <AdminPanel />;

  const modals = (
    <>
      {scanModalOpen && <ScanModal />}
      {addStationModalOpen && <AddStationModal />}
      {authModalOpen && <AuthModal />}
      {profileModalOpen && <ProfileModal />}
      {contactAdminModalOpen && <ContactAdminModal />}
    </>
  );

  // Misma navegación en celular y computadora (oct 2026): en pantallas
  // anchas, mobile.css acomoda todo en una columna a la izquierda y deja el
  // mapa siempre visible a la derecha. Header.tsx y Sidebar.tsx ya no se usan.
  return (
    <>
      <MobileShell />
      {modals}
    </>
  );
}
