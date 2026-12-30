import { useStore, type ThemeMode } from '../store/useStore';

const MODES: Record<ThemeMode, { label: string; icon: string }> = {
  auto: { label: 'automático', icon: 'M5 19.5 12 4.5l7 15M7.6 14h8.8' },
  light: { label: 'claro', icon: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4' },
  dark: { label: 'oscuro', icon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z' },
};

/** Botón de apariencia (mapa y panel): muestra el modo actual (A, sol o luna)
 *  y cada toque pasa al siguiente. Es el mismo ajuste de Perfil → Apariencia. */
export default function ThemeButton({ className }: { className: string }) {
  const { themeMode, cycleThemeMode } = useStore();
  const { label, icon } = MODES[themeMode];
  return (
    <button type="button" className={className} onClick={cycleThemeMode}
      aria-label={`Apariencia: modo ${label}. Toca para cambiar`} title={`Modo ${label}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></svg>
    </button>
  );
}
