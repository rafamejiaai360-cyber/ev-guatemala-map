import { useState, type ReactNode } from 'react';
import { useStore } from '../../store/useStore';
import type { Vehicle } from '../../types';
import { CAR_COLORS, avatarFor } from '../../data/vehicleAvatars';
import { usePaintedCar } from '../../utils/carPaint';
import { connectorName } from './shared';

/** Miniatura del avatar para listas y panel de admin, con el color elegido en Mi auto. */
export function CarThumb({ vehicle, fallback }: { vehicle: Pick<Vehicle, 'brand' | 'model'>; fallback: ReactNode }) {
  const carColor = useStore((s) => s.carColor);
  const src = usePaintedCar(avatarFor(vehicle)?.front, carColor, 240);
  return src ? <img className="m-car-thumb" src={src} alt="" /> : <>{fallback}</>;
}

/** Perfil → "Mi auto": una fila compacta; color y nombre se abren con "Personalizar". */
export function CarGarage({ onChange }: { onChange: () => void }) {
  const { selectedVehicle: v, carColor, setCarColor, carName, setCarName, myAdapters } = useStore();
  const [editing, setEditing] = useState(false);
  const src = usePaintedCar(avatarFor(v)?.front, carColor, 280);
  if (!v) return null;
  const model = `${v.brand} ${v.model}`;
  const name = carName.trim();
  return (
    <div className="m-garage">
      <div className="m-garage-row">
        <div className="m-garage-pic">{src && <img src={src} alt={`Ilustración de ${model}`} />}</div>
        <div>
          <b>{name || model}</b>
          <small>{name ? model : `${v.range_km} km de autonomía`}</small>
          {myAdapters.length > 0 && <small>Con adaptador: {myAdapters.map(connectorName).join(', ')}</small>}
          <div className="m-garage-links">
            <button type="button" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? 'Listo' : 'Personalizar'}</button>
            <button type="button" onClick={onChange}>Cambiar auto</button>
          </div>
        </div>
      </div>
      {editing && (
        <div className="m-garage-edit">
          <div className="m-garage-colors" role="group" aria-label="Color de tu auto">
            {CAR_COLORS.map((c) => (
              <button key={c.hex} type="button" aria-label={c.name} title={c.name} aria-pressed={carColor === c.hex} onClick={() => setCarColor(c.hex)}>
                <i style={{ background: c.hex }} />
              </button>
            ))}
          </div>
          <input value={carName} maxLength={20} autoComplete="off" aria-label="Nombre de tu auto" placeholder="Ponle nombre a tu auto" onChange={(e) => setCarName(e.target.value)} />
          <small>El color y el nombre se guardan en este teléfono.</small>
        </div>
      )}
    </div>
  );
}
