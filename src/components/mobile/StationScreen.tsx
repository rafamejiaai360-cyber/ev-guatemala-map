import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { ChargerStation } from '../../types';
import { useStore } from '../../store/useStore';
import EditStationModal from '../EditStationModal';
import RequestUseModal from '../RequestUseModal';
import IdentityVerifyModal from '../IdentityVerifyModal';
import StationPhotos from '../StationPhotos';
import StationReviews from '../StationReviews';
import StationVerification from '../StationVerification';
import {
  ACCESS_LABEL, Icon, STATUS_LABEL, TYPE_COLOR, TYPE_LABEL, TYPE_SOFT,
  connectorLabels, connectorName, distanceKm, distanceLabel, formatKw, googleMapsUrl, levelName, stationType, wazeUrl,
} from './shared';
import { timeAgo } from './ownerStatus';
import AdminStatusBox from './AdminStatusBox';
import { formatPrice } from '../../utils/price';
import { chargeVia, myAdapterPlugs } from '../../utils/compat';
import { brokenConnectors } from '../../utils/connectors';

interface Props {
  station: ChargerStation;
  backLabel: string;
  onBack: () => void;
  onShowOnMap: (id: string) => void;
}

// Ficha completa de una estación en celular. Misma información y mismas
// reglas de privacidad que StationDetail.tsx (la vista de computadora):
// - `notes` son notas para usuarios (visibles para todos, oct 2026); el
//   historial de verificación (`verificationLog`, con correos) solo llega al admin.
// - quién dio de alta la estación solo se muestra a admins.
export default function StationScreen({ station, backLabel, onBack, onShowOnMap }: Props) {
  const { currentUser, userLocation, setAuthModalOpen, savedIds, toggleSaved, ratings, setJoinPrompt, selectedVehicle, myAdapters } = useStore();
  const [showEdit, setShowEdit] = useState(false);
  const [editMsg, setEditMsg] = useState<string | null>(null);
  const [showRequestUse, setShowRequestUse] = useState(false);
  const [requestSent, setRequestSent] = useState(false);
  const [showIdentity, setShowIdentity] = useState(false);
  // Oct 2026: pedir un cargador en casa exige identidad revisada (DPI +
  // selfie + placa). Los admins no la necesitan.
  const canRequest = currentUser?.role === 'admin' || currentUser?.identityStatus === 'verified';
  const identityPending = currentUser?.identityStatus === 'pending';

  const t = stationType(station);
  const isResidential = t === 'residential';
  const saved = savedIds.includes(station.id);
  const dist = distanceLabel(distanceKm(station, userLocation));
  const rating = ratings[station.id];
  // Adaptadores que presta la estación; si el auto elegido solo carga aquí
  // gracias a uno, se le avisa para que lo pida al llegar.
  const adapters = station.adapters ?? [];
  const via = chargeVia(station, selectedVehicle, myAdapters);
  const carNeedsAdapter = via === 'station-adapter';
  // Solo carga aquí con el adaptador propio del conductor ("Mis adaptadores").
  const ownAdapterPlugs = via === 'my-adapter' ? myAdapterPlugs(station, myAdapters) : [];

  // Falla por conector (dic 2026): unos funcionan y otros no.
  const plugLabels = connectorLabels(station.connectors);
  const broken = brokenConnectors(station);
  const carPlugBroken = via === null && broken.some((c) =>
    selectedVehicle?.compatible_connectors?.includes(c.type) || myAdapters.includes(c.type));

  // Compartir (oct 2026): enlace /?estacion=<id>, que abre el mapa en esta
  // estación. En el celular abre el menú de compartir del teléfono (WhatsApp,
  // Mensajes…); donde no existe, copia el enlace. Una residencial se comparte
  // igual: quien lo abra la ve en su ubicación aproximada, como siempre.
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  async function share() {
    const url = `${window.location.origin}/?estacion=${encodeURIComponent(station.id)}`;
    // Al final va la invitación a la comunidad de WhatsApp (dic 2026): quien
    // comparte decide a quién se lo manda. Todo va en el texto, con el enlace
    // de la estación primero, para que la vista previa sea la de la estación.
    const community = `${window.location.origin}/comunidad/compartir`;
    const text = `${station.name} · estación de carga en EV Guatemala\n${url}\n\n📢 Novedades de estaciones de carga: ${community}`;
    if (navigator.share) {
      try { await navigator.share({ title: station.name, text }); } catch { /* lo canceló */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setShareMsg('Enlace copiado');
    } catch {
      window.prompt('Copia este enlace:', url);
    }
    window.setTimeout(() => setShareMsg(null), 2500);
  }

  return (
    <>
      <div className="m-hero" style={{ ['--tint' as string]: TYPE_SOFT[t] }}>
        <div className="m-dbar">
          <button type="button" className="m-back" onClick={onBack}>{Icon.chevL}{backLabel}</button>
          <button
            type="button"
            className="m-save"
            aria-label={saved ? 'Quitar de guardadas' : 'Guardar estación'}
            aria-pressed={saved}
            onClick={() => {
              toggleSaved(station.id);
              // Sin cuenta: al guardar la primera estación de la visita, invitar
              // a crear cuenta (una vez por visita).
              if (!currentUser && !saved && !sessionStorage.getItem('ev_join_save')) {
                try { sessionStorage.setItem('ev_join_save', '1'); } catch { /* */ }
                setJoinPrompt('save');
              }
            }}
          >
            {Icon.star}
          </button>
        </div>
        <div className="m-eyebrow">
          <i style={{ background: TYPE_COLOR[t] }} />
          {TYPE_LABEL[t]}{dist && ` · ${station.approximate ? '≈ ' : ''}${dist}`}
        </div>
        <h2>{station.name}</h2>
        <p className="m-addr">
          {!station.address
            ? station.zone
            : station.zone && !station.address.toLowerCase().includes(station.zone.toLowerCase())
              ? `${station.address} · ${station.zone}`
              : station.address}
        </p>
        <div className="m-pills">
          <span className={`m-pill ${station.status}`}>{STATUS_LABEL[station.status]}</span>
          <span className="m-pill soft">{ACCESS_LABEL[station.access] ?? station.access}</span>
          {station.network && <span className="m-pill soft">{station.network}</span>}
          {rating && rating.count > 0 && (
            <span className="m-pill soft">★ {rating.avg.toFixed(1).replace('.', ',')} · {rating.count} reseñas</span>
          )}
        </div>
        <div className="m-navs m-navs-top">
          <button type="button" className="m-nav m-showmap" onClick={() => onShowOnMap(station.id)}>
            {Icon.map}{station.approximate ? 'Ver zona' : 'Ver en el mapa'}
          </button>
          <button type="button" className="m-nav" onClick={() => void share()}>
            {Icon.share}{shareMsg ?? 'Compartir'}
          </button>
        </div>
        {station.approximate ? (
          <p className="m-approx">{Icon.pin}Ubicación aproximada (a menos de 1 km) para proteger la privacidad del dueño.</p>
        ) : (
          <div className="m-navs">
            <a className="m-nav" href={wazeUrl(station)} target="_blank" rel="noopener noreferrer">{Icon.nav}Waze</a>
            <a className="m-nav" href={googleMapsUrl(station, userLocation)} target="_blank" rel="noopener noreferrer">{Icon.pin}Google Maps</a>
          </div>
        )}
      </div>

      <div className="m-dbody">
        {(station.statusByOwner || station.statusByAdmin || station.status !== 'active') && (
          <div className="m-box">
            <div className={`m-status ${station.status}`}>
              <i aria-hidden="true" />
              <div>
                <b>{STATUS_LABEL[station.status]}</b>
                {station.statusUpdatedAt && (
                  <small>{station.statusByOwner ? 'Actualizado por el dueño' : station.statusByAdmin ? 'Actualizado por el administrador' : 'Actualizado'} {timeAgo(station.statusUpdatedAt)}</small>
                )}
                {station.statusNote && station.status !== 'active' && <q>{station.statusNote}</q>}
              </div>
            </div>
          </div>
        )}
        {currentUser?.role === 'admin' && <AdminStatusBox key={station.id} station={station} />}
        {/* Reporte de un toque, arriba y visible (oct 2026) */}
        <div className="m-box flush"><StationVerification station={station} /></div>
        {isResidential && (
          <div className="m-box">
            <div className="k">Estación en una casa</div>
            <p className="m-note" style={{ margin: '0 0 10px' }}>
              {station.approximate
                ? 'Para usarla y conocer la ubicación exacta necesitas el permiso del dueño. Envía una solicitud y el administrador te pondrá en contacto.'
                : 'Para usarla necesitas el permiso del dueño. Envía una solicitud y el administrador te pondrá en contacto.'}
            </p>
            {requestSent ? (
              <p className="m-note" style={{ color: 'var(--blue)', margin: 0 }}>Solicitud enviada. Un administrador te contactará pronto.</p>
            ) : currentUser && !canRequest ? (
              <>
                <p className="m-note" style={{ margin: '0 0 10px' }}>
                  {identityPending
                    ? 'Tu identidad está en revisión. Cuando un administrador la apruebe podrás enviar la solicitud.'
                    : 'Para proteger a los dueños, antes de tu primera solicitud verificamos tu identidad (solo una vez).'}
                </p>
                <button
                  type="button"
                  className="m-btn primary"
                  style={{ width: '100%', background: 'var(--blue)' }}
                  onClick={() => setShowIdentity(true)}
                >
                  {identityPending ? 'Ver estado de mi verificación' : 'Verificar mi identidad'}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="m-btn primary"
                style={{ width: '100%', background: 'var(--blue)' }}
                onClick={() => (currentUser ? setShowRequestUse(true) : setAuthModalOpen(true))}
              >
                {currentUser ? 'Solicitar uso de esta estación' : 'Ingresa para solicitar el uso'}
              </button>
            )}
          </div>
        )}

        <div className="m-box">
          <div className="k">Cargadores en esta estación ({station.connectors.length})</div>
          {station.connectors.map((c, i) => (
            <div className="m-conn" key={i}>
              <div>
                <b>{plugLabels[i]}</b>
                <small>{c.power_kw ? `${formatKw(c.power_kw)} · ` : ''}{levelName(c)}</small>
              </div>
              {broken.includes(c)
                ? <span className="m-pill offline">En falla</span>
                : broken.length > 0 && station.status === 'partial'
                  ? <span className="m-pill active">Funciona</span>
                  : <span className={`m-pill ${station.status}`}>{STATUS_LABEL[station.status]}</span>}
            </div>
          ))}
          {carPlugBroken && (
            <p className="m-note" style={{ margin: '10px 0 0' }}>
              Por ahora tu {selectedVehicle!.brand} {selectedVehicle!.model} no puede cargar aquí: el conector que usas está en falla.
            </p>
          )}
          {ownAdapterPlugs.length > 0 && (
            <div className="m-conn m-adapter">
              <div>
                <b>Con tu adaptador</b>
                <small className="m-adapter-car">
                  Tu {selectedVehicle!.brand} {selectedVehicle!.model} carga aquí usando tu adaptador {ownAdapterPlugs.map(connectorName).join(' o ')}. Llévalo contigo.
                </small>
              </div>
            </div>
          )}
          {adapters.length > 0 && (
            <div className="m-conn m-adapter">
              <div>
                <b>Adaptador disponible</b>
                <small>
                  La estación presta adaptador para autos {adapters.map(connectorName).join(', ')}. Pídelo al llegar.
                </small>
                {carNeedsAdapter && (
                  <small className="m-adapter-car">Tu {selectedVehicle!.brand} {selectedVehicle!.model} carga aquí con el adaptador.</small>
                )}
              </div>
            </div>
          )}
          {station.pricePerKwh != null && (
            <div className="m-conn m-price">
              <div>
                <b>Precio</b>
                <small>Reportado al registrar la estación; puede cambiar.</small>
              </div>
              <strong>{formatPrice(station.pricePerKwh)}</strong>
            </div>
          )}
        </div>

        {station.notes && (
          <div className="m-box"><div className="k">Notas</div><p className="m-note m-notes">{station.notes}</p></div>
        )}

        <div className="m-box flush"><StationPhotos stationId={station.id} stationName={station.name} /></div>
        <div className="m-box flush"><StationReviews stationId={station.id} stationName={station.name} /></div>

        {currentUser?.role === 'admin' && station.verificationLog && (
          <div className="m-admin"><b>Solo admin · historial de verificación:</b> {station.verificationLog}</div>
        )}

        {currentUser?.role === 'admin' && (station.createdByName || station.createdByEmail) && (
          <div className="m-admin">
            <b>Solo admin · dada de alta por:</b> {station.createdByName || 'Sin nombre'}
            {station.createdByEmail && <> · {station.createdByEmail}</>}
          </div>
        )}

        {currentUser && (
          <div className="m-box">
            <button type="button" className="m-linkbtn" onClick={() => { setEditMsg(null); setShowEdit(true); }}>
              {currentUser.role === 'admin' ? 'Editar estación' : 'Sugerir una corrección de datos'}
            </button>
            {editMsg && <p className="m-note" style={{ margin: '6px 0 0', color: 'var(--green)' }}>{editMsg}</p>}
          </div>
        )}
      </div>

      {/* Las ventanas se montan en <body> (portal): la ficha es una capa con su
          propio z-index y su propio desplazamiento, así que dentro de ella la
          barra inferior quedaba encima de los botones y el scroll se trababa. */}
      {showEdit && createPortal(
        <EditStationModal
          station={station}
          onClose={() => setShowEdit(false)}
          onSaved={(pending) => {
            setShowEdit(false);
            setEditMsg(pending
              ? 'Gracias. Tu propuesta fue enviada y un administrador la revisará antes de publicarla.'
              : 'Cambios guardados.');
          }}
        />,
        document.body,
      )}
      {showIdentity && createPortal(
        <IdentityVerifyModal onClose={() => setShowIdentity(false)} />,
        document.body,
      )}
      {showRequestUse && createPortal(
        <RequestUseModal
          station={station}
          onClose={() => setShowRequestUse(false)}
          onSent={() => { setShowRequestUse(false); setRequestSent(true); }}
        />,
        document.body,
      )}
    </>
  );
}
