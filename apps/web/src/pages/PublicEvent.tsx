import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api';

interface EventTicket {
  id: string;
  name: string;
  priceMinor: number;
  currency: string;
  capacity: number | null;
}
interface PublicEvent {
  id: string;
  name: string;
  description: string;
  slug: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  venueName: string;
  venueAddress: string;
  onlineUrl: string;
  capacity: number | null;
  currency: string;
  ticketTypes: EventTicket[];
}
interface RegistrationResult {
  registration: {
    id: string;
    status: string;
    ticketCode?: string;
  };
  cancellationToken?: string;
  cancelUrl?: string;
  paymentRequired?: boolean;
  amountMinor?: number;
  currency?: string;
  message?: string;
}

function formatDate(value: string, timezone: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'full', timeStyle: 'short', timeZone: timezone || 'UTC'
  }).format(date);
}
function money(minor: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100);
}

export default function PublicEvent() {
  const { slug } = useParams<{ slug: string }>();
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [ticketTypeId, setTicketTypeId] = useState('');
  const [attendeeName, setAttendeeName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [cancelMessage, setCancelMessage] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<RegistrationResult | null>(null);
  const idempotencyKey = useRef<string | null>(null);
  const resetRequestKey = () => { idempotencyKey.current = null; };

  useEffect(() => {
    if (!slug) return;
    let active = true;
    setLoading(true);
    api.events.getPublic(slug).then((response) => {
      if (!active) return;
      setEvent(response.event);
      setTicketTypeId(response.event.ticketTypes?.[0]?.id || '');
    }).catch((err) => {
      if (active) setError(err instanceof Error ? err.message : 'Event could not be loaded.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [slug]);

  const submitRegistration = async (eventForm: FormEvent) => {
    eventForm.preventDefault();
    if (!slug || !ticketTypeId || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      idempotencyKey.current ||= crypto.randomUUID();
      const response = await api.events.registerPublic(slug, {
        ticketTypeId,
        attendeeName,
        email,
        phone
      }, idempotencyKey.current);
      setResult(response as RegistrationResult);
      idempotencyKey.current = null;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration could not be completed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div style={styles.center}><div style={styles.card}>Loading event…</div></div>;
  }
  if (!event) {
    return <div style={styles.center}><div style={styles.card}><h1>Event unavailable</h1><p>{error || 'This event may have been unpublished or removed.'}</p></div></div>;
  }
  const cancelRegistration = async () => {
    if (!slug || !result?.cancellationToken || cancelling || cancelled) return;
    setCancelling(true);
    setCancelMessage('');
    setError('');
    try {
      const response = await api.events.cancelPublic(slug, result.cancellationToken);
      setCancelled(true);
      setCancelMessage(response.message || 'Your registration has been cancelled.');
      setResult((current) => current ? {
        ...current,
        registration: { ...current.registration, status: 'cancelled', ticketCode: undefined },
        cancellationToken: undefined
      } : current);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your registration could not be cancelled.');
    } finally {
      setCancelling(false);
    }
  };

  if (result) {
    const confirmed = result.registration.status === 'registered';
    return (
      <div style={styles.center}>
        <div style={styles.card}>
          <div style={{ ...styles.mark, background: confirmed ? '#14532d' : '#78350f' }}>{confirmed ? '✓' : '!'}</div>
          <h1 style={styles.title}>{confirmed ? 'Registration confirmed' : 'Registration pending payment'}</h1>
          <p style={styles.muted}>{cancelled ? cancelMessage : result.message || (confirmed ? 'Your place is confirmed.' : 'Your place is reserved temporarily.')}</p>
          {error && <div style={styles.error} role="alert">{error}</div>}
          {confirmed && result.registration.ticketCode && !cancelled && (
            <div style={styles.ticket}>
              <span style={styles.muted}>Your check-in code</span>
              <strong style={styles.code}>{result.registration.ticketCode}</strong>
            </div>
          )}
          {result.cancellationToken && !cancelled && (
            <div style={styles.ticket}>
              <span style={styles.muted}>One-time cancellation token</span>
              <strong style={{ ...styles.code, fontSize: 12, overflowWrap: 'anywhere' }}>{result.cancellationToken}</strong>
              <p style={styles.muted}>Save this token now. It is shown only once and is required to cancel this registration from this page. Do not share it with anyone.</p>
              <button
                type="button"
                style={styles.cancel}
                onClick={() => void cancelRegistration()}
                disabled={cancelling}
              >
                {cancelling ? 'Cancelling…' : 'Cancel registration'}
              </button>
            </div>
          )}
          {!result.cancellationToken && !cancelled && (
            <p style={styles.muted}>A cancellation token is not available for this duplicate request. Use the token from the original registration confirmation.</p>
          )}
          <a style={styles.link} href="/">Powered by Operza</a>
        </div>
      </div>
    );
  }

  const selectedTicket = event.ticketTypes.find((ticket) => ticket.id === ticketTypeId);
  return (
    <div style={styles.page}>
      <main style={styles.container}>
        <div style={styles.brand}>OPERZA EVENTS</div>
        <section style={styles.card}>
          <div style={styles.eyebrow}>{event.venueName || 'Event registration'}</div>
          <h1 style={styles.title}>{event.name}</h1>
          {event.description && <p style={styles.description}>{event.description}</p>}
          <div style={styles.details}>
            <div><strong>Date &amp; time</strong><span>{formatDate(event.startsAt, event.timezone)}</span></div>
            <div><strong>Ends</strong><span>{formatDate(event.endsAt, event.timezone)}</span></div>
            {event.venueAddress && <div><strong>Location</strong><span>{event.venueAddress}</span></div>}
            {event.onlineUrl && <div><strong>Online</strong><span>Online event · joining details are provided by the organiser.</span></div>}
          </div>
        </section>

        <section style={styles.card}>
          <h2 style={styles.sectionTitle}>Register your place</h2>
          {error && <div style={styles.error}>{error}</div>}
          {event.ticketTypes.length === 0 ? (
            <p style={styles.muted}>Registration is not available at the moment.</p>
          ) : (
            <form onSubmit={submitRegistration} style={styles.form}>
              <label style={styles.field}>
                <span>Ticket type</span>
                <select value={ticketTypeId} onChange={(e) => { resetRequestKey(); setTicketTypeId(e.target.value); }} required style={styles.input}>
                  {event.ticketTypes.map((ticket) => (
                    <option key={ticket.id} value={ticket.id}>
                      {ticket.name} · {ticket.priceMinor === 0 ? 'Free' : money(ticket.priceMinor, ticket.currency)}
                    </option>
                  ))}
                </select>
              </label>
              {selectedTicket && selectedTicket.priceMinor > 0 && (
                <div style={styles.notice}>This is a paid ticket. The place will be held temporarily, but no payment will be taken until the organiser connects a payment provider.</div>
              )}
              <label style={styles.field}><span>Full name</span><input value={attendeeName} onChange={(e) => { resetRequestKey(); setAttendeeName(e.target.value); }} required minLength={2} maxLength={160} style={styles.input} autoComplete="name" /></label>
              <label style={styles.field}><span>Email address</span><input type="email" value={email} onChange={(e) => { resetRequestKey(); setEmail(e.target.value); }} required maxLength={254} style={styles.input} autoComplete="email" /></label>
              <label style={styles.field}><span>Phone (optional)</span><input type="tel" value={phone} onChange={(e) => { resetRequestKey(); setPhone(e.target.value); }} style={styles.input} autoComplete="tel" /></label>
              <button style={styles.submit} disabled={submitting || !ticketTypeId}>{submitting ? 'Submitting…' : selectedTicket?.priceMinor ? 'Reserve ticket' : 'Register for free'}</button>
            </form>
          )}
        </section>
        <footer style={styles.footer}>Event registration powered by <strong>Operza</strong></footer>
      </main>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: { minHeight: '100vh', background: '#0b1120', color: '#f8fafc', padding: '40px 16px', fontFamily: 'Inter, system-ui, sans-serif' },
  container: { maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 },
  brand: { color: '#a5b4fc', fontSize: 11, letterSpacing: '.16em', fontWeight: 750, textAlign: 'center' },
  card: { background: '#111827', border: '1px solid #263247', borderRadius: 14, padding: '24px clamp(18px, 4vw, 32px)', boxShadow: '0 16px 50px rgba(0,0,0,.18)' },
  eyebrow: { color: '#a5b4fc', textTransform: 'uppercase', fontSize: 11, fontWeight: 700, letterSpacing: '.1em' },
  title: { color: '#f8fafc', fontSize: 'clamp(24px,4vw,34px)', lineHeight: 1.15, letterSpacing: '-.03em', margin: '10px 0' },
  description: { color: '#cbd5e1', fontSize: 14, lineHeight: 1.7, whiteSpace: 'pre-wrap' },
  details: { display: 'grid', gap: 12, marginTop: 22, paddingTop: 18, borderTop: '1px solid #263247' },
  sectionTitle: { margin: '0 0 16px', fontSize: 18, color: '#f8fafc' },
  form: { display: 'grid', gap: 14 },
  field: { display: 'grid', gap: 7, color: '#cbd5e1', fontSize: 13 },
  input: { width: '100%', boxSizing: 'border-box', background: '#0b1120', border: '1px solid #334155', borderRadius: 8, color: '#f8fafc', fontSize: 14, padding: '11px 12px' },
  submit: { border: 0, borderRadius: 8, background: '#4f46e5', color: '#fff', fontSize: 14, fontWeight: 700, padding: '12px 16px', cursor: 'pointer', marginTop: 4 },
  cancel: { border: '1px solid #b91c1c', borderRadius: 8, background: '#450a0a', color: '#fecaca', fontSize: 13, fontWeight: 700, padding: '10px 14px', cursor: 'pointer' },
  notice: { padding: 12, background: '#422006', border: '1px solid #92400e', borderRadius: 8, color: '#fde68a', fontSize: 12, lineHeight: 1.5 },
  error: { padding: 12, background: '#450a0a', border: '1px solid #991b1b', borderRadius: 8, color: '#fecaca', fontSize: 13, marginBottom: 12 },
  muted: { color: '#94a3b8', fontSize: 13, lineHeight: 1.55 },
  mark: { display: 'grid', placeItems: 'center', height: 44, width: 44, margin: '0 auto', borderRadius: 99, color: '#fff', fontSize: 22, fontWeight: 800 },
  ticket: { background: '#0b1120', border: '1px dashed #475569', borderRadius: 10, padding: 16, display: 'grid', gap: 8, textAlign: 'center', margin: '18px 0' },
  code: { color: '#c7d2fe', fontFamily: 'ui-monospace, SFMono-Regular, monospace', fontSize: 22, letterSpacing: '.12em' },
  link: { color: '#a5b4fc', fontSize: 12, display: 'block', textAlign: 'center', marginTop: 20, textDecoration: 'none' },
  center: { minHeight: '100vh', background: '#0b1120', color: '#f8fafc', display: 'grid', placeItems: 'center', padding: 20, fontFamily: 'Inter, system-ui, sans-serif' },
  footer: { color: '#64748b', fontSize: 11, textAlign: 'center', padding: 14 }
};
