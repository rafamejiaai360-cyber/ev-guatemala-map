import { useState } from 'react';
import { useStore } from '../store/useStore';
import { communityHref, WHATSAPP_DISPLAY, whatsappChatUrl } from '../config/community';

export default function ContactAdminModal() {
  const { setContactAdminModalOpen } = useStore();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email || !email.includes('@')) { setError('Ingresa un email válido'); return; }
    const phoneDigits = phone.replace(/[^\d]/g, '').replace(/^502/, '');
    if (phone && !/^\d{8}$/.test(phoneDigits)) { setError('El teléfono debe tener 8 dígitos (ej. 5512-3456)'); return; }
    if (!message.trim()) { setError('Escribe tu mensaje'); return; }
    setLoading(true);
    try {
      const res = await fetch('/api/contact-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), phone: phoneDigits, message: message.trim() }),
      });
      const data = await res.json() as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Error al enviar el mensaje');
      setSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al enviar el mensaje');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) setContactAdminModalOpen(false); }}
    >
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm max-h-[90vh] overflow-y-auto">

        {/* Header */}
        <div className="px-6 pt-6 pb-4 text-center border-b border-gray-100">
          <div className="w-10 h-10 rounded-full bg-green-50 flex items-center justify-center mx-auto mb-3">
            <span className="text-lg">📩</span>
          </div>
          <h2 className="text-base font-semibold text-gray-900">Contactar al administrador</h2>
          <p className="text-xs text-gray-400 mt-0.5">Patrocinios, consultas o cualquier otro motivo</p>
        </div>

        {success ? (
          <div className="px-6 py-6 text-center">
            <p className="text-sm text-green-700 bg-green-50 border border-green-100 rounded-xl px-4 py-3">
              ✓ Mensaje enviado. Te contactaremos a {email} lo antes posible.
            </p>
            <button
              type="button"
              onClick={() => setContactAdminModalOpen(false)}
              className="w-full mt-4 py-2.5 bg-gray-800 hover:bg-gray-900 text-white text-sm font-medium rounded-xl transition-colors"
            >
              Cerrar
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="px-6 py-5 space-y-3">
            <a
              href={whatsappChatUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 w-full py-2.5 bg-green-600 hover:bg-green-700 text-white text-sm font-medium rounded-xl transition-colors"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5z" /></svg>
              Escríbenos por WhatsApp
            </a>
            <p className="text-center text-xs text-gray-400">{WHATSAPP_DISPLAY} · Respondemos lo antes posible</p>
            <a
              href={communityHref('contacto')}
              target="_blank"
              rel="nofollow noopener noreferrer"
              className="block text-center text-xs font-medium text-green-700 hover:underline"
            >
              ¿Quieres enterarte de las novedades? Únete a la comunidad ›
            </a>
            <div className="flex items-center gap-3 pt-1">
              <span className="h-px flex-1 bg-gray-100" />
              <span className="text-xs text-gray-400">o déjanos un mensaje</span>
              <span className="h-px flex-1 bg-gray-100" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Nombre <span className="font-normal text-gray-400">(opcional)</span></label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Tu nombre"
                className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2.5 focus:outline-none focus:border-green-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Email</label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="tu@email.com"
                className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2.5 focus:outline-none focus:border-green-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Teléfono <span className="font-normal text-gray-400">(opcional)</span></label>
              <input
                type="tel"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="5512-3456"
                className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2.5 focus:outline-none focus:border-green-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Mensaje</label>
              <textarea
                value={message}
                onChange={e => setMessage(e.target.value)}
                placeholder="Cuéntanos en qué podemos ayudarte…"
                rows={4}
                className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2.5 focus:outline-none focus:border-green-400 resize-none"
              />
            </div>
            {error && <p className="text-xs text-red-500 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white text-sm font-medium rounded-xl transition-colors"
            >
              {loading ? 'Enviando…' : 'Enviar mensaje'}
            </button>
            <p className="text-[11px] leading-snug text-gray-400 text-center">
              Usamos tus datos solo para responderte (<a href="/privacidad.html" target="_blank" rel="noopener noreferrer" className="underline">Política de privacidad</a>).
              Nunca te pediremos contraseñas, códigos, pagos ni fotos de tu DPI por WhatsApp.
            </p>
            <button
              type="button"
              onClick={() => setContactAdminModalOpen(false)}
              className="w-full py-2 text-xs text-gray-400 hover:text-gray-600 transition-colors"
            >
              Cancelar
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
