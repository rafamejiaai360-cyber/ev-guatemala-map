import { useState, type ReactNode } from 'react';
import { useStore } from '../../store/useStore';
import type { Vehicle } from '../../types';
import { CATALOG_COLOR, avatarFor, colorsFor, paintFor } from '../../data/vehicleAvatars';
import { usePaintedCar } from '../../utils/carPaint';
import { connectorName } from './shared';

/** Miniatura del avatar. Sin `color` es un modelo del catálogo (siempre plata);
 *  con `color` es el auto de un usuario, como él lo personalizó. */
export function CarThumb({ vehicle, color = CATALOG_COLOR, fallback }: { vehicle: Pick<Vehicle, 'brand' | 'model'>; color?: string; fallback: ReactNode }) {
  const src = usePaintedCar(avatarFor(vehicle)?.front, color, 240);
  return src ? <img className="m-car-thumb" src={src} alt="" /> : <>{fallback}</>;
}

/** Perfil → "Mi auto": tarjeta baja con fondo de estudio; color y nombre se abren con "Personalizar".
 *  Personalizar pide ficha verificada (regla de Rafa); sin ella se ve el auto y VerifyMyCar ofrece solicitarla. */
export function CarGarage({ onChange }: { onChange: () => void }) {
  const { selectedVehicle: v, carColor, setCarColor, carName, setCarName, carInAccount, myAdapters } = useStore();
  const [editing, setEditing] = useState(false);
  const paint = paintFor(v, carColor);
  const src = usePaintedCar(avatarFor(v)?.front, paint.hex, 420);
  if (!v) return null;
  const model = `${v.brand} ${v.model}`;
  const name = carName.trim();
  return (
    <div className="m-garage">
      <div className="m-garage-card">
        {src && <img src={src} alt={`Ilustración de ${model}`} />}
        <div className="m-garage-text">
          <b>{name || model}</b>
          <small>{name ? model : `${v.range_km} km de autonomía`}</small>
          {myAdapters.length > 0 && <small>Adaptador {myAdapters.map(connectorName).join(', ')}</small>}
        </div>
        <div className="m-garage-links">
          {v.verified && <button type="button" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? 'Listo' : 'Personalizar'}</button>}
          <button type="button" aria-label="Cambiar auto" onClick={onChange}>Cambiar</button>
        </div>
      </div>
      {editing && v.verified && (
        <div className="m-garage-edit">
          <div className="m-garage-colors" role="group" aria-label="Color de tu auto">
            {colorsFor(v).map((c) => (
              <button key={c.hex} type="button" aria-label={c.name} title={c.name} aria-pressed={paint.hex === c.hex} onClick={() => setCarColor(c.hex)}>
                <i style={{ background: c.hex }} />
              </button>
            ))}
          </div>
          <small aria-live="polite">Color: <b>{paint.name}</b></small>
          <input value={carName} maxLength={20} autoComplete="off" aria-label="Nombre de tu auto" placeholder="Ponle nombre a tu auto" onChange={(e) => setCarName(e.target.value)} />
          <small>{carInAccount ? 'Se guarda en tu cuenta.' : 'Se guarda en este teléfono.'}</small>
        </div>
      )}
    </div>
  );
}
