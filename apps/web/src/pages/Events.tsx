import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { Badge, EmptyState } from '../components/ui';
import { api } from '../lib/api';

interface TicketType {
  id: string;
  name: string;
  priceMinor: number;
  currency: string;
  capacity: number | null;
  status: string;
}
interface EventRow {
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
  status: 'draft' | 'published' | 'cancelled' | 'completed';
  registrations: number;
  ticketTypes: TicketType[];
}
interface Attendee {
  id: string;
  attendeeName: string;
  email: string;
  phone: string;
  ticketCode: string;
  status: string;
  registeredAt: string;
  checkedInAt?: string | null;
}
interface TicketDraft {
  name: string;
  price: string;
  capacity: string;
}

const CURRENCIES = ['PKR', 'USD', 'EUR', 'GBP', 'INR'];

function money(minor: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100);
}
function dateLabel(value: string, timezone: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Not set'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone || 'UTC' }).format(date);
}
function localInputValue(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export default function Events() {
  const [events, setEvents] = useState<EventRow[]>([]);
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [loading, setLoading] = useState(true);
  const [attendeesLoading, setAttendeesLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attendeeFilter, setAttendeeFilter] = useState('');
  const [checkInBusy, setCheckInBusy] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [startsAt, setStartsAt] = useState(() => localInputValue(new Date(Date.now() + 7 * 86_400_000)));
  const [endsAt, setEndsAt] = useState(() => localInputValue(new Date(Date.now() + 7 * 86_400_000 + 3_600_000)));
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const [venueName, setVenueName] = useState('');
  const [venueAddress, setVenueAddress] = useState('');
  const [onlineUrl, setOnlineUrl] = useState('');
  const [capacity, setCapacity] = useState('');
  const [currency, setCurrency] = useState('PKR');
  const [tickets, setTickets] = useState<TicketDraft[]>([{ name: 'General admission', price: '0', capacity: '' }]);

  const selectedEvent = events.find((event) => event.id === selectedEventId) || null;
  const filteredAttendees = attendees.filter((attendee) => {
    const query = attendeeFilter.trim().toLowerCase();
    return !query || attendee.attendeeName.toLowerCase().includes(query) ||
      attendee.email.toLowerCase().includes(query) || attendee.ticketCode.toLowerCase().includes(query);
  });
  const stats = useMemo(() => ({
    total: events.length,
    published: events.filter((event) => event.status === 'published').length,
    registrations: events.reduce((sum, event) => sum + (event.registrations || 0), 0)
  }), [events]);

  const refreshEvents = async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api.events.list();
      setEvents(result.events || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Events could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshEvents();
  }, []);

  const refreshAttendees = async (eventId: string) => {
    setAttendeesLoading(true);
    try {
      const result = await api.events.attendees(eventId);
      setAttendees(result.attendees || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Attendee list could not be loaded.');
    } finally {
      setAttendeesLoading(false);
    }
  };

  const openAttendees = (event: EventRow) => {
    setSelectedEventId(event.id);
    setAttendeeFilter('');
    setNotice('');
    void refreshAttendees(event.id);
  };

  const resetDraft = () => {
    setName('');
    setDescription('');
    setVenueName('');
    setVenueAddress('');
    setOnlineUrl('');
    setCapacity('');
    setCurrency('PKR');
    setTickets([{ name: 'General admission', price: '0', capacity: '' }]);
    const start = new Date(Date.now() + 7 * 86_400_000);
    setStartsAt(localInputValue(start));
    setEndsAt(localInputValue(new Date(start.getTime() + 3_600_000)));
  };

  const createEvent = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const start = new Date(startsAt);
      const end = new Date(endsAt);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        throw new Error('The event end time must be after the start time.');
      }
      if (tickets.some((ticket) => !ticket.name.trim() || !Number.isFinite(Number(ticket.price)) || Number(ticket.price) < 0)) {
        throw new Error('Each ticket needs a name and a non-negative price.');
      }
      await api.events.create({
        name,
        description,
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        timezone,
        venueName,
        venueAddress,
        onlineUrl,
        capacity: capacity.trim() ? Number(capacity) : null,
        currency,
        ticketTypes: tickets.map((ticket) => ({
          name: ticket.name.trim(),
          priceMinor: Math.round(Number(ticket.price) * 100),
          currency,
          capacity: ticket.capacity.trim() ? Number(ticket.capacity) : null
        }))
      });
      setCreating(false);
      resetDraft();
      setNotice('Event created as a draft. Review its details, then publish it to enable public registration.');
      await refreshEvents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Event could not be created.');
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (event: EventRow, action: 'publish' | 'cancel') => {
    setError('');
    setNotice('');
    try {
      const result = action === 'publish'
        ? await api.events.publish(event.id)
        : await api.events.cancel(event.id);
      setEvents((current) => current.map((item) => item.id === event.id ? result.event : item));
      setNotice(action === 'publish' ? 'Event published. Public registration is now available.' : 'Event cancelled and removed from public listings.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Event status could not be changed.');
    }
  };

  const cancelAttendee = async (attendee: Attendee) => {
    if (!selectedEvent || !window.confirm('Cancel this registration for ' + attendee.attendeeName + '?')) return;
    setCheckInBusy(attendee.id);
    setError('');
    setNotice('');
    try {
      await api.events.cancelAttendee(selectedEvent.id, attendee.id);
      await refreshAttendees(selectedEvent.id);
      await refreshEvents();
      setNotice('Registration cancelled. Any payment refund must be handled by the configured payment provider.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration could not be cancelled.');
    } finally {
      setCheckInBusy(null);
    }
  };

  const checkIn = async (attendee: Attendee) => {
    if (!selectedEvent) return;
    setCheckInBusy(attendee.id);
    setError('');
    try {
      await api.events.checkIn(selectedEvent.id, { registrationId: attendee.id });
      await refreshAttendees(selectedEvent.id);
      setNotice(attendee.attendeeName + ' checked in.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check-in failed.');
    } finally {
      setCheckInBusy(null);
    }
  };

  return (
    <main className="operza-dashboard atlas-dashboard">
      <header className="atlas-dashboard__header">
        <div className="atlas-dashboard__heading">
          <div className="atlas-dashboard__breadcrumb">Workspace <span>/</span> Events &amp; Ticketing</div>
          <h1>Events</h1>
        </div>
        <div className="atlas-dashboard__toolbar">
          <button className="atlas-quick-action-button" onClick={() => { setError(''); setCreating(true); }}>
            <Icon name="plus" size={13} /> Create event
          </button>
        </div>
      </header>

      <section className="atlas-hero">
        <div className="atlas-eyebrow">EVENT MANAGEMENT</div>
        <h2>Publish events, manage ticket types and check in attendees</h2>
        <p>Create free or paid ticket types, share a public registration page and track attendee check-in. Paid tickets remain pending until a payment provider is connected.</p>
      </section>

      <section className="atlas-kpis" aria-label="Event metrics">
        <article className="operza-kpi atlas-kpi"><div className="atlas-kpi__label">Total events</div><div className="atlas-kpi__value">{stats.total}</div><div className="atlas-kpi__note">Draft and published</div></article>
        <article className="operza-kpi atlas-kpi"><div className="atlas-kpi__label">Published</div><div className="atlas-kpi__value">{stats.published}</div><div className="atlas-kpi__note">Public registration enabled</div></article>
        <article className="operza-kpi atlas-kpi"><div className="atlas-kpi__label">Registrations</div><div className="atlas-kpi__value">{stats.registrations}</div><div className="atlas-kpi__note">Confirmed and checked in</div></article>
      </section>

      {error && <div className="callout callout--danger" role="alert" style={{ marginTop: 16 }}>{error}</div>}
      {notice && <div className="callout callout--info" role="status" style={{ marginTop: 16 }}>{notice}</div>}

      <section className="card-premium" style={{ marginTop: 20 }}>
        <div className="card__head">
          <div className="card__title">Your events</div>
          <div className="card__actions"><span className="hint">{events.length} events</span><button className="btn btn--sm" onClick={() => void refreshEvents()} disabled={loading}>Refresh</button></div>
        </div>
        {loading ? (
          <div className="card__body"><div className="hint">Loading events…</div></div>
        ) : events.length === 0 ? (
          <div className="card__body"><EmptyState icon={<Icon name="ticket" size={18} />} title="No events yet" text="Create your first event and add ticket types. It will remain a draft until you publish it." /></div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Event</th><th>Date &amp; time</th><th>Tickets</th><th>Registrations</th><th>Status</th><th /></tr></thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id}>
                    <td><div className="cell-main">{event.name}</div><div className="cell-sub">{event.venueName || (event.onlineUrl ? 'Online event' : 'Venue not set')}</div></td>
                    <td><div className="cell-main">{dateLabel(event.startsAt, event.timezone)}</div><div className="cell-sub">{event.timezone}</div></td>
                    <td><div className="cell-main">{event.ticketTypes.length}</div><div className="cell-sub">{event.ticketTypes.map((ticket) => ticket.priceMinor === 0 ? 'Free' : money(ticket.priceMinor, ticket.currency)).join(' · ')}</div></td>
                    <td>{event.registrations}{event.capacity ? ' / ' + event.capacity : ''}</td>
                    <td><Badge tone={event.status === 'published' ? 'green' : event.status === 'cancelled' ? 'red' : 'default'}>{event.status}</Badge></td>
                    <td>
                      <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        {event.status === 'draft' && <button className="btn btn--sm btn--primary" onClick={() => void changeStatus(event, 'publish')}>Publish</button>}
                        {event.status === 'published' && <button className="btn btn--sm" onClick={() => void changeStatus(event, 'cancel')}>Cancel</button>}
                        <button className="btn btn--sm" onClick={() => openAttendees(event)}>Attendees</button>
                        {event.status === 'published' && <a className="btn btn--sm" href={'/event/' + event.slug} target="_blank" rel="noreferrer">Public page</a>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedEvent && (
        <section className="card-premium" style={{ marginTop: 20 }}>
          <div className="card__head">
            <div><div className="card__title">Attendees · {selectedEvent.name}</div><div className="cell-sub">Check in confirmed free-ticket registrations using the registration record.</div></div>
            <div className="card__actions">
              <input className="input" style={{ width: 220 }} value={attendeeFilter} onChange={(event) => setAttendeeFilter(event.target.value)} placeholder="Search attendee or ticket" />
              <button className="btn btn--sm" onClick={() => { setSelectedEventId(''); setAttendees([]); }}>Close</button>
            </div>
          </div>
          {attendeesLoading ? <div className="card__body"><div className="hint">Loading attendees…</div></div> : filteredAttendees.length === 0 ? (
            <div className="card__body"><EmptyState icon={<Icon name="users" size={18} />} title="No attendees found" text="Registrations for this event will appear here." /></div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Attendee</th><th>Ticket code</th><th>Registered</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {filteredAttendees.map((attendee) => (
                    <tr key={attendee.id}>
                      <td><div className="cell-main">{attendee.attendeeName}</div><div className="cell-sub">{attendee.email} {attendee.phone ? '· ' + attendee.phone : ''}</div></td>
                      <td><span className="cell-sub" style={{ fontFamily: 'var(--font-mono)' }}>{attendee.ticketCode || 'Pending payment'}</span></td>
                      <td>{dateLabel(attendee.registeredAt, selectedEvent.timezone)}</td>
                      <td><Badge tone={attendee.status === 'checked_in' ? 'green' : attendee.status === 'pending_payment' ? 'amber' : attendee.status === 'cancelled' ? 'red' : 'default'}>{attendee.status.replaceAll('_', ' ')}</Badge></td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          {attendee.status === 'registered' && <button className="btn btn--sm btn--primary" disabled={checkInBusy === attendee.id} onClick={() => void checkIn(attendee)}>{checkInBusy === attendee.id ? 'Working…' : 'Check in'}</button>}
                          {(attendee.status === 'registered' || attendee.status === 'pending_payment') && <button className="btn btn--sm btn--secondary" disabled={checkInBusy === attendee.id} onClick={() => void cancelAttendee(attendee)}>Cancel</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {creating && (
        <Modal title="Create event" wide onClose={() => { if (!saving) setCreating(false); }}>
          <form onSubmit={createEvent} className="stack" style={{ gap: 14 }}>
            <div className="grid grid--2">
              <label className="field"><span>Event name</span><input className="input" required minLength={3} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Product launch webinar" /></label>
              <label className="field"><span>Time zone</span><input className="input" required value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="Asia/Karachi" /></label>
            </div>
            <label className="field"><span>Description</span><textarea className="textarea" rows={3} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What attendees can expect…" /></label>
            <div className="grid grid--2">
              <label className="field"><span>Starts</span><input className="input" type="datetime-local" required value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></label>
              <label className="field"><span>Ends</span><input className="input" type="datetime-local" required value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></label>
            </div>
            <div className="grid grid--2">
              <label className="field"><span>Venue name</span><input className="input" value={venueName} onChange={(e) => setVenueName(e.target.value)} placeholder="IUB Auditorium" /></label>
              <label className="field"><span>Venue address</span><input className="input" value={venueAddress} onChange={(e) => setVenueAddress(e.target.value)} placeholder="Bahawalpur, Pakistan" /></label>
            </div>
            <label className="field"><span>Online event URL (optional)</span><input className="input" type="url" value={onlineUrl} onChange={(e) => setOnlineUrl(e.target.value)} placeholder="https://meet.example.com/..." /></label>
            <div className="grid grid--2">
              <label className="field"><span>Event capacity (optional)</span><input className="input" type="number" min={1} max={1000000} value={capacity} onChange={(e) => setCapacity(e.target.value)} placeholder="Unlimited" /></label>
              <label className="field"><span>Currency</span><select className="select" value={currency} onChange={(e) => setCurrency(e.target.value)}>{CURRENCIES.map((code) => <option key={code}>{code}</option>)}</select></label>
            </div>
            <div className="builder-box">
              <div className="row row--between"><strong>Ticket types</strong><button type="button" className="btn btn--sm" onClick={() => setTickets((items) => [...items, { name: 'New ticket', price: '0', capacity: '' }])} disabled={tickets.length >= 12}>Add ticket type</button></div>
              {tickets.map((ticket, index) => (
                <div key={index} className="grid grid--3" style={{ marginTop: 10, alignItems: 'end' }}>
                  <label className="field"><span>Ticket name</span><input className="input" required value={ticket.name} onChange={(e) => setTickets((items) => items.map((item, i) => i === index ? { ...item, name: e.target.value } : item))} /></label>
                  <label className="field"><span>Price ({currency})</span><input className="input" type="number" min={0} step="0.01" required value={ticket.price} onChange={(e) => setTickets((items) => items.map((item, i) => i === index ? { ...item, price: e.target.value } : item))} /></label>
                  <label className="field"><span>Ticket capacity</span><div className="row" style={{ gap: 6 }}><input className="input" type="number" min={1} value={ticket.capacity} onChange={(e) => setTickets((items) => items.map((item, i) => i === index ? { ...item, capacity: e.target.value } : item))} placeholder="Unlimited" />{tickets.length > 1 && <button type="button" className="icon-btn" aria-label="Remove ticket type" onClick={() => setTickets((items) => items.filter((_, i) => i !== index))}><Icon name="trash" size={14} /></button>}</div></label>
                </div>
              ))}
              <div className="hint" style={{ marginTop: 8 }}>Free registrations are confirmed immediately. Paid ticket reservations stay pending until payment integration is configured.</div>
            </div>
            <div className="row row--between">
              <button className="btn" type="button" disabled={saving} onClick={() => setCreating(false)}>Cancel</button>
              <button className="btn btn--primary" type="submit" disabled={saving || name.trim().length < 3}>{saving ? 'Creating…' : 'Create draft event'}</button>
            </div>
          </form>
        </Modal>
      )}
    </main>
  );
}
