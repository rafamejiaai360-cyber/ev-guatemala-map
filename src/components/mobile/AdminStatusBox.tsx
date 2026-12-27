import { useState } from 'react';
import type { ChargerStation, ChargerStatus } from '../../types';
import { useStore } from '../../store/useStore';
import { ADMIN_STATUS_OPTIONS } from '../../utils/stationStatus';
import ConnectorFaults from '../admin/ConnectorFaults';
import { useConnectorStatus } from '../admin/useConnectorStatus';

// Solo admin (dic 2026, a pedido de Rafa): cambiar el estado desde la ficha,
// sin entrar al panel. Usa el mismo camino que Reportes → "Cambiar estado":
// se publica al instante y queda en el historial.
export default function AdminStatusBox({ station }: { station: ChargerStation }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <div className="m-box">
      <div className="k">Solo admin</div>
      {open
        ? <StatusForm station={station} onClose={(ok) => { setOpen(false); setSaved(ok); }} />
        : (
          <button type="button" className="m-btn ghost" style={{ width: '100%' }} onClick={() => { setSaved(false); setOpen(true); }}>
            Cambiar estado
          </button>
        )}
      {saved && !open && <p role="status" className="m-note" style={{ margin: '8px 0 0', color: 'var(--green)' }}>Estado guardado y publicado.</p>}
    </div>
  );
}

function StatusForm({ station, onClose }: { station: ChargerStation; onClose: (saved: boolean) => void }) {
  const { reviewStationStatus } = useStore();
  const { status, setStatus, out, setOut, faults } = useConnectorStatus(station.status, station.connectors);
  const [note, setNote] = useState(station.statusNote ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setBusy(true); setErr(null);
    try {
      await reviewStationStatus(station.id, status, status === 'active' ? '' : note, faults);
      onClose(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'No se pudo guardar');
      setBusy(false);
    }
  }

  return (
    <div className="m-adminst">
      <ConnectorFaults connectors={station.connectors} out={out} onChange={setOut} />
      <label htmlFor="adminst-status">Nuevo estado</label>
      <select id="adminst-status" value={status} onChange={(e) => setStatus(e.target.value as ChargerStatus)}>
        {ADMIN_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {status !== 'active' && (
        <>
          <label htmlFor="adminst-note">Nota para usuarios (opcional, máx. 140)</label>
          <input id="adminst-note" type="text" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Ej.: En reparación, sin fecha de regreso" />
        </>
      )}
      {(station.openReports ?? 0) > 0 && <small>Al guardar, los reportes sin revisar de esta estación quedan como revisados.</small>}
      {err && <p role="alert" className="m-report-msg err">{err}</p>}
      <div className="acts">
        <button type="button" className="m-btn ghost" disabled={busy} onClick={() => onClose(false)}>Cancelar</button>
        <button type="button" className="m-btn primary" disabled={busy} onClick={() => void save()}>{busy ? 'Guardando…' : 'Guardar estado'}</button>
      </div>
    </div>
  );
}
