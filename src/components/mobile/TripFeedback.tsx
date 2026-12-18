import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../store/useStore';
import type { TripPlan } from '../../utils/tripPlanner';

// Comentarios del planificador mientras está en beta (dic 2026, pedido de
// Rafa). Llegan directo a su Telegram por el Worker (/api/trip/feedback).
// Se adjunta el viaje (auto, batería, destino, km, paradas) para poder
// reproducir el error; nunca coordenadas ni el punto de partida.

type Kind = 'ok' | 'error' | 'idea';
const KINDS: { id: Kind; label: string }[] = [
  { id: 'ok', label: '👍 Me sirvió' },
  { id: 'error', label: '🐞 Tuvo un error' },
  { id: 'idea', label: '💡 Tengo una idea' },
];

function device() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return 'iPhone/iPad';
  if (/Android/.test(ua)) return 'Android';
  return 'Computadora';
}

export function BetaBadge() {
  return <span className="m-beta" title="Función nueva en prueba">Beta</span>;
}

export default function TripFeedback({ plan, battery, dest, screen, openSeq = 0 }: {
  plan: TripPlan | null;
  /** Sube cuando se toca "Opinar" en el encabezado: abre y baja hasta aquí. */
  openSeq?: number;
  battery: number;
  dest: string | null;
  screen: string;
}) {
  const { currentUser, authToken, selectedVehicle } = useStore();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind | null>(null);
  const [text, setText] = useState('');
  const [contact, setContact] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!openSeq) return;
    setOpen(true);
    window.setTimeout(() => boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  }, [openSeq]);

  async function send() {
    if (!kind && !text.trim()) { setError('Elige una opción o escribe algo.'); return; }
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/trip/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) },
        body: JSON.stringify({
          kind, text: text.trim(), contact: currentUser ? '' : contact.trim(),
          ctx: {
            screen, device: device(), vehicle: selectedVehicle ? `${selectedVehicle.brand} ${selectedVehicle.model}` : undefined,
            battery, dest: dest ?? undefined,
            ...(plan ? { km: plan.totalKm, stops: plan.stops.length, arrivePct: plan.arrivePct, verdict: plan.kind } : {}),
          },
        }),
      });
      const data = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'No se pudo enviar. Intenta de nuevo.');
      setSent(true);
    } catch (e) {
      setError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'Sin conexión. Intenta de nuevo.');
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    return (
      <div ref={boxRef} className="m-fb m-fb-done" role="status">
        <b>¡Gracias por tu comentario!</b>
        <span>Lo leemos todos y nos ayuda a mejorar el planificador.</span>
      </div>
    );
  }
  if (!open) {
    return (
      <div ref={boxRef} className="m-fb">
        <div className="m-fb-row">
          <div><BetaBadge /> <b>Función en prueba</b><span>¿Te funcionó? ¿Viste algún error? Cuéntanos.</span></div>
          <button type="button" className="m-fb-open" onClick={() => setOpen(true)}>Opinar</button>
        </div>
      </div>
    );
  }
  return (
    <div ref={boxRef} className="m-fb">
      <b>¿Cómo te funcionó el planificador?</b>
      <div className="m-fb-kinds">
        {KINDS.map((k) => (
          <button key={k.id} type="button" className={`m-chip${kind === k.id ? ' on' : ''}`} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>{k.label}</button>
        ))}
      </div>
      <textarea
        className="m-fb-text"
        rows={3}
        maxLength={1000}
        placeholder={kind === 'error' ? '¿Qué pasó? Por ejemplo: la ruta no pasaba por la estación, el % no cuadra…' : 'Escribe aquí (opcional)'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {!currentUser && (
        <input
          className="m-fb-contact"
          maxLength={80}
          placeholder="Tu WhatsApp o correo, si quieres respuesta (opcional)"
          value={contact}
          onChange={(e) => setContact(e.target.value)}
        />
      )}
      <p className="m-note">Junto con tu comentario mandamos el auto, la batería, el destino y los km del viaje para revisar el error. Nunca tu ubicación.</p>
      {error && <p className="m-trip-error" role="alert">{error}</p>}
      <div className="m-fb-actions">
        <button type="button" className="m-fb-cancel" onClick={() => setOpen(false)}>Cancelar</button>
        <button type="button" className="m-fb-send" disabled={sending} onClick={() => void send()}>{sending ? 'Enviando…' : 'Enviar'}</button>
      </div>
    </div>
  );
}
