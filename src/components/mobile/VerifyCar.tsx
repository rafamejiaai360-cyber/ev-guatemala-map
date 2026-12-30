import { useEffect, useState } from 'react';
import { useStore } from '../../store/useStore';
import VehicleProposalModal from '../VehicleProposalModal';

/** Aviso + botón "Solicitar verificación" para el auto elegido que todavía no
 *  tiene la ficha verificada. Usa la misma cola de revisión que las propuestas
 *  de vehículos; si ya hay una solicitud pendiente, muestra "En revisión". */
export function VerifyMyCar() {
  const { selectedVehicle: v, authToken, currentUser } = useStore();
  const [open, setOpen] = useState(false);
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  const needed = !!v && !v.verified;

  useEffect(() => {
    if (!needed || !currentUser || !authToken || open) return;
    let alive = true;
    fetch('/api/vehicle-proposals?mine=1', { headers: { Authorization: `Bearer ${authToken}` } })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { vehicleId?: string | null; status: string }[]) => {
        if (alive && Array.isArray(rows)) setPendingIds(rows.filter((p) => p.status === 'pending' && p.vehicleId).map((p) => p.vehicleId!));
      })
      .catch(() => { /* sin conexión: queda el botón */ });
    return () => { alive = false; };
  }, [needed, currentUser, authToken, open]);

  if (!v || !needed) return null;
  const pending = !!currentUser && pendingIds.includes(v.id);
  return (
    <div className="m-verify">
      <span>
        <b>{pending ? 'Verificación en revisión' : `Tu ${v.model} aún no está verificado`}</b>
        <small>{pending ? 'Puedes ver el estado en Actividad.' : 'Al aprobarlo, podrás personalizarlo.'}</small>
      </span>
      {!pending && <button type="button" onClick={() => setOpen(true)}>Solicitar verificación</button>}
      {open && <VehicleProposalModal base={v} onClose={() => setOpen(false)} />}
    </div>
  );
}
