import type { ChargerStation, ChargerStatus, Connector } from '../types';

// Falla por conector (dic 2026, a pedido de Rafa): una estación puede tener un
// conector dañado y otro bueno. El dañado lleva `out: true` dentro de
// `connectors`; solo lo marca el admin al revisar reportes.

/** Conectores con los que sí se puede contar. Si ninguno está marcado (o lo
 *  están todos) se devuelven todos: ahí manda el estado de la estación. */
export function workingConnectors(s: ChargerStation): Connector[] {
  if (s.status === 'active') return s.connectors;
  const ok = s.connectors.filter((c) => !c.out);
  return ok.length ? ok : s.connectors;
}

/** Conectores marcados en falla mientras otros sí funcionan. */
export function brokenConnectors(s: ChargerStation): Connector[] {
  const ok = workingConnectors(s);
  return s.connectors.filter((c) => !ok.includes(c));
}

/** Estado que corresponde según cuántos conectores fallan. */
export function statusFromFaults(broken: number, total: number): ChargerStatus {
  return broken === 0 ? 'active' : broken >= total ? 'offline' : 'partial';
}
