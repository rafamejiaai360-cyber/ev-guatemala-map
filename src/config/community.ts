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
