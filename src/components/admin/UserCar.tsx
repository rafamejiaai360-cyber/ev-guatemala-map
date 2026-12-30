import { useStore } from '../../store/useStore';
import type { Vehicle } from '../../types';
import { paintFor } from '../../data/vehicleAvatars';
import { CarThumb } from '../mobile/CarAvatar';

export interface CarOwner {
  email: string;
  name: string;
  vehicleId?: string;
  carColor?: string;
  carName?: string;
}

/** El auto de un usuario, con el color y el nombre que él mismo eligió.
 *  `showOwner`: en la ficha del modelo, donde hay que decir de quién es. */
export function UserCar({ user, vehicle: v, showOwner = false }: { user: CarOwner; vehicle: Vehicle; showOwner?: boolean }) {
  // El auto propio sale de este dispositivo: refleja el cambio al instante.
  const { currentUser, carColor, carName } = useStore();
  const mine = user.email === currentUser?.email;
  const hex = mine ? carColor : user.carColor;
  const color = hex ? paintFor(v, hex) : undefined;
  const name = (mine ? carName.trim() : user.carName) || '';
  const model = `${v.brand} ${v.model}`;
  const colorName = color ? color.name : 'Color sin elegir';
  return (
    <div className="flex items-center gap-2.5 my-1.5">
      <div className="w-16 h-10 rounded-lg bg-gray-100 overflow-hidden flex-shrink-0 flex items-center justify-center text-gray-400 text-[10px]">
        <CarThumb vehicle={v} color={color?.hex} fallback="Sin foto" />
      </div>
      <div className="min-w-0 text-xs">
        <div className="font-medium text-gray-900 break-words">{showOwner ? user.name : name || model}</div>
        <div className="text-gray-500 break-words">
          {showOwner ? (name ? `“${name}” · ` : '') : (name ? `${model} · ` : '')}{colorName}
        </div>
      </div>
    </div>
  );
}

/** Ficha de un modelo → autos de los usuarios que lo eligieron. */
export function ModelOwners({ vehicle, users }: { vehicle: Vehicle; users: CarOwner[] }) {
  const owners = users.filter((u) => u.vehicleId === vehicle.id);
  if (owners.length === 0) return null;
  return (
    <div className="mt-3 pt-2 border-t border-gray-100">
      <p className="text-[11px] font-medium text-gray-500">
        {owners.length === 1 ? '1 usuario tiene este auto' : `${owners.length} usuarios tienen este auto`}
      </p>
      <div className="max-h-56 overflow-y-auto">
        {owners.map((u) => <UserCar key={u.email} user={u} vehicle={vehicle} showOwner />)}
      </div>
    </div>
  );
}
