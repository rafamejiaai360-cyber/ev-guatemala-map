import type { ReactNode } from 'react';
import { useStore } from '../../store/useStore';
import type { Vehicle } from '../../types';
import { CAR_COLORS, DEFAULT_CAR_COLOR, avatarFor } from '../../data/vehicleAvatars';
import { usePaintedCar } from '../../utils/carPaint';
import { connectorName } from './shared';

/** Miniatura para listas: el auto del usuario sale con su color; los demás, en blanco. */
export function CarThumb({ vehicle, mine = false, fallback }: { vehicle: Vehicle; mine?: boolean; fallback: ReactNode }) {
  const carColor = useStore((s) => s.carColor);
  const src = usePaintedCar(avatarFor(vehicle)?.front, mine ? carColor : DEFAULT_CAR_COLOR, 200);
  return src ? <img className="m-car-thumb" src={src} alt="" /> : <>{fallback}</>;
}

/** Perfil → "Mi auto": el avatar 3D con su color y su nombre. */
export function CarGarage({ onChange }: { onChange: () => void }) {
  const { selectedVehicle: v, carColor, setCarColor, carName, setCarName, myAdapters, currentUser } = useStore();
  const src = usePaintedCar(avatarFor(v)?.front, carColor, 900);
  if (!v) return null;
  const model = `${v.brand} ${v.model}`;
  return (
    <div className="m-garage">
      <div className="m-garage-stage">
        <div className="m-garage-name">
          <b>{carName.trim() || model}</b>
          <small>{carName.trim() ? model : `${v.range_km} km de autonomía`}</small>
        </div>
        {src && <img src={src} alt={`Ilustración de ${model}`} />}
      </div>
      <div className="m-garage-body">
        <div className="m-garage-colors" role="group" aria-label="Color de tu auto">
          {CAR_COLORS.map((c) => (
            <button key={c.hex} type="button" style={{ background: c.hex }} aria-label={c.name} title={c.name}
              aria-pressed={carColor === c.hex} onClick={() => setCarColor(c.hex)} />
          ))}
        </div>
        <label className="m-garage-input">
          <span>Nombre de tu auto</span>
          <input id="m-car-name" value={carName} maxLength={20} autoComplete="off" placeholder="Ponle un nombre" onChange={(e) => setCarName(e.target.value)} />
        </label>
        <div className="m-garage-foot">
          <small>
            {currentUser ? 'Auto guardado en tu cuenta. ' : ''}El color y el nombre se guardan en este teléfono.
            {myAdapters.length > 0 && ` Con adaptador: ${myAdapters.map(connectorName).join(', ')}.`}
          </small>
          <button type="button" className="m-btn ghost" onClick={onChange}>Cambiar auto</button>
        </div>
      </div>
    </div>
  );
}
