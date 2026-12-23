import type { Connector } from '../../types';
import { connectorLabels } from '../mobile/shared';

// Marca qué conectores fallan (dic 2026). Solo sale si la estación tiene más
// de uno; con uno solo, el estado de la estación ya lo dice todo.
export default function ConnectorFaults({ connectors, out, onChange }: {
  connectors: Connector[];
  out: number[];
  onChange: (out: number[]) => void;
}) {
  if (connectors.length < 2) return null;
  return (
    <div>
      <div className="text-xs font-medium text-gray-700 mb-1">Conectores (toca el que está en falla)</div>
      <div className="flex flex-wrap gap-1.5">
        {connectorLabels(connectors).map((label, i) => {
          const bad = out.includes(i);
          return (
            <button key={i} type="button" aria-pressed={bad}
              onClick={() => onChange(bad ? out.filter((x) => x !== i) : [...out, i].sort((a, b) => a - b))}
              className={`text-xs font-semibold rounded-full px-3 py-2 ${bad ? 'bg-red-50 text-red-600' : 'bg-green-50 text-green-700'}`}>
              {label}: {bad ? 'En falla' : 'Funciona'}
            </button>
          );
        })}
      </div>
    </div>
  );
}
