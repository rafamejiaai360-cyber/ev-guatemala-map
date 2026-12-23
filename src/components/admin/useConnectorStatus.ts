import { useState } from 'react';
import type { ChargerStatus, Connector } from '../../types';
import { statusFromFaults } from '../../utils/connectors';

/** Fuera de servicio sin nada marcado = fallan todos. */
function initialOut(status: ChargerStatus, connectors: Connector[]): number[] {
  const marked = connectors.flatMap((c, i) => (c.out ? [i] : []));
  return !marked.length && status === 'offline' ? connectors.map((_, i) => i) : marked;
}

/** Estado de la estación y conectores en falla, siempre coherentes entre sí:
 *  marcar conectores propone el estado, y elegir el estado a mano limpia las
 *  marcas que lo contradicen. */
export function useConnectorStatus(savedStatus: ChargerStatus, connectors: Connector[]) {
  const [status, setStatusRaw] = useState<ChargerStatus>(savedStatus);
  const [out, setOutRaw] = useState<number[]>(() => initialOut(savedStatus, connectors));
  function setOut(next: number[]) {
    setOutRaw(next);
    setStatusRaw(statusFromFaults(next.length, connectors.length));
  }
  function setStatus(next: ChargerStatus) {
    setStatusRaw(next);
    if (next === 'active' || (next === 'partial' && out.length === connectors.length)) setOutRaw([]);
  }
  function reset() {
    setStatusRaw(savedStatus);
    setOutRaw(initialOut(savedStatus, connectors));
  }
  /** Lo que se manda al guardar; `plugs` evita marcar el conector equivocado
   *  si alguien cambió la lista mientras tanto. */
  const faults = connectors.length > 1 ? { out, plugs: connectors.map((c) => c.type) } : {};
  return { status, setStatus, out, setOut, reset, faults };
}
