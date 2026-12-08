import { isAutomatedClient } from '../utils/realVisitor';

// Comunidad de WhatsApp de EV Guatemala (dic 2026): solo avisos, publica el
// admin. Los miembros no ven los números de los demás. Se entra por este
// enlace, por decisión propia: nunca se agrega a nadie con el teléfono que
// dejó al registrarse (la política de privacidad no cubre ese uso).
export const WHATSAPP_COMMUNITY_URL = 'https://chat.whatsapp.com/ECd0yei4V891DFz64hX2OX';

// La invitación que sale después de crear cuenta, una sola vez por dispositivo.
const COMMUNITY_SEEN_KEY = 'ev_wa_community_prompt';

/** ¿Toca mostrar la invitación a la comunidad tras registrarse? */
export function shouldOfferCommunity(): boolean {
  try { return localStorage.getItem(COMMUNITY_SEEN_KEY) !== '1'; } catch { return false; }
}
export function markCommunityOffered() {
  try { localStorage.setItem(COMMUNITY_SEEN_KEY, '1'); } catch { /* sin almacenamiento */ }
}

// Línea de WhatsApp Business de la app (dic 2026), para "Contáctanos".
export const WHATSAPP_NUMBER = '50245259159';
export const WHATSAPP_DISPLAY = '+502 4525-9159';
export function whatsappChatUrl(text = 'Hola, te escribo desde movilidadelectricagt.com') {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
}

// Cuántas veces se VIO la invitación y cuántas tocaron "Ahora no" (8 dic
// 2026), para compararlo con los clics en "Unirme". Sin datos de quién. No
// cuentan dispositivos de admin ni robots.
export function trackCommunityPrompt(event: 'shown' | 'dismissed') {
  try {
    if (localStorage.getItem('ev_no_count') === '1' || isAutomatedClient()) return;
    const body = JSON.stringify({ event });
    if (!navigator.sendBeacon?.('/api/community-prompt', new Blob([body], { type: 'application/json' }))) {
      fetch('/api/community-prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
    }
  } catch { /* nunca rompe la app */ }
}

// Los botones de la app pasan por /comunidad/<origen> (lo atiende el Worker):
// cuenta el clic, sin datos de quién, y redirige a WHATSAPP_COMMUNITY_URL.
// Los dispositivos de admin (ev_no_count) agregan ?nc=1 para no contarse.
export type CommunitySource = 'perfil' | 'actividad' | 'invitacion' | 'registro' | 'contacto' | 'compartir';
export function communityHref(source: CommunitySource): string {
  let noCount = false;
  try { noCount = localStorage.getItem('ev_no_count') === '1'; } catch { /* sin almacenamiento */ }
  return `/comunidad/${source}${noCount ? '?nc=1' : ''}`;
}

// Invitación única para TODOS (no solo quien crea cuenta): se ofrece a partir
// de la 2.ª vez que alguien abre la app en ese dispositivo.
const OPEN_COUNT_KEY = 'ev_open_count';
export function countAppOpen(): number {
  try {
    if (sessionStorage.getItem('ev_open_counted') === '1') return Number(localStorage.getItem(OPEN_COUNT_KEY) || '0');
    sessionStorage.setItem('ev_open_counted', '1');
    const n = Number(localStorage.getItem(OPEN_COUNT_KEY) || '0') + 1;
    localStorage.setItem(OPEN_COUNT_KEY, String(n));
    return n;
  } catch { return 0; }
}
