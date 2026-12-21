// Etiquetas y fechas compartidas por la pestaña "Reportes" y su historial.
export const KIND_LABEL: Record<string, { label: string; cls: string }> = {
  partial: { label: '⚠️ Funciona a medias', cls: 'bg-amber-50 text-amber-700' },
  broken: { label: '❌ No funciona', cls: 'bg-red-50 text-red-600' },
  blocked: { label: '🚫 No pude usarla', cls: 'bg-orange-50 text-orange-700' },
  gone: { label: '🗑️ Ya no existe', cls: 'bg-gray-100 text-gray-600' },
};

export function sqlDate(s: string): Date {
  return new Date(s.replace(' ', 'T') + 'Z');
}

// Fecha y hora de Guatemala; el año solo si no es el actual
export function fmt(s: string): string {
  const d = sqlDate(s);
  return d.toLocaleString('es-GT', {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Guatemala',
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' as const } : {}),
  });
}
