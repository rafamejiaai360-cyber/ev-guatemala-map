// Solo personas reales en los contadores (8 dic 2026, pedido de Rafa).
// El Worker hace el filtro de verdad (isAutomated: identificación y redes de
// centros de datos); esto solo evita mandar lo que ya se sabe que es robot.

const BOT_UA = /bot\b|bot\/|crawl|spider|slurp|preview|headlesschrome|phantomjs|lighthouse|google-|googleother|adsbot|mediapartners/i;

/** ¿Lo abre un robot o un navegador automatizado? */
export function isAutomatedClient(): boolean {
  try {
    if (navigator.webdriver) return true;
    return BOT_UA.test(navigator.userAgent || '');
  } catch {
    return false;
  }
}

/** Corre `fn` cuando la página está a la vista (no precargada ni oculta). */
export function whenVisible(fn: () => void): void {
  const doc = document as Document & { prerendering?: boolean };
  if (!doc.prerendering && doc.visibilityState === 'visible') { fn(); return; }
  const onChange = () => {
    if (doc.prerendering || doc.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', onChange);
    document.removeEventListener('prerenderingchange', onChange);
    fn();
  };
  document.addEventListener('visibilitychange', onChange);
  document.addEventListener('prerenderingchange', onChange);
}
