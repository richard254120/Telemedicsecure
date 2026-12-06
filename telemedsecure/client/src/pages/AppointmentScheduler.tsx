import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { API_BASE } from '../config';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Video,
  Plus,
  User,
  AlertCircle,
  LayoutDashboard,
  CheckCircle2,
  Hourglass,
  CalendarDays,
} from 'lucide-react';

interface Consultation {
  id: string;
  scheduledAt: string;
  status: string;
  patient: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
  } | null;
  doctor?: {
    id: string;
    firstName: string;
    lastName: string;
  } | null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const STATUS_META: Record<string, { label: string; chip: string; dot: string }> = {
  PENDING: { label: 'Pending', chip: 'bg-amber-500/10 text-amber-300 border-amber-500/30', dot: 'bg-amber-400' },
  CONFIRMED: { label: 'Confirmed', chip: 'bg-blue-500/10 text-blue-300 border-blue-500/30', dot: 'bg-blue-400' },
  SCHEDULED: { label: 'Scheduled', chip: 'bg-blue-500/10 text-blue-300 border-blue-500/30', dot: 'bg-blue-400' },
  IN_PROGRESS: { label: 'In progress', chip: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30', dot: 'bg-emerald-400' },
  COMPLETED: { label: 'Completed', chip: 'bg-slate-700/60 text-slate-300 border-slate-600', dot: 'bg-slate-400' },
  CANCELLED: { label: 'Cancelled', chip: 'bg-rose-500/10 text-rose-300 border-rose-500/30', dot: 'bg-rose-400' },
  RESCHEDULED: { label: 'Rescheduled', chip: 'bg-indigo-500/10 text-indigo-300 border-indigo-500/30', dot: 'bg-indigo-400' },
};

const statusMeta = (status?: string) => STATUS_META[(status || 'SCHEDULED').toUpperCase()] ?? STATUS_META.SCHEDULED;
const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const initialsOf = (first?: string, last?: string) => `${first?.[0] ?? ''}${last?.[0] ?? ''}`.toUpperCase() || '?';

export default function AppointmentScheduler() {
  const navigate = useNavigate();
  const { getAuthHeaders } = useAuth();

  const today = useMemo(() => new Date(), []);
  const [currentDate, setCurrentDate] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState<Date>(today);
  const [consultations, setConsultations] = useState<Consultation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`${API_BASE}/consultations`, { headers: getAuthHeaders() });
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        const data = await res.json();
        if (!cancelled) setConsultations(Array.isArray(data) ? data : []);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load appointments');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [getAuthHeaders]);

  const byDay = useMemo(() => {
    const map = new Map<string, Consultation[]>();
    for (const c of consultations) {
      const key = dayKey(new Date(c.scheduledAt));
      const list = map.get(key);
      if (list) list.push(c);
      else map.set(key, [c]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
    }
    return map;
  }, [consultations]);

  const forDay = (date: Date) => byDay.get(dayKey(date)) ?? [];

  const monthAppointments = useMemo(
    () => consultations.filter((c) => {
      const d = new Date(c.scheduledAt);
      return d.getMonth() === currentDate.getMonth() && d.getFullYear() === currentDate.getFullYear();
    }),
    [consultations, currentDate],
  );

  const upcoming = useMemo(() => {
    const now = today.getTime();
    return consultations.filter((c) =>
      new Date(c.scheduledAt).getTime() >= now && !['COMPLETED', 'CANCELLED'].includes((c.status || '').toUpperCase()),
    ).length;
  }, [consultations, today]);

  const pending = useMemo(
    () => consultations.filter((c) => (c.status || '').toUpperCase() === 'PENDING').length,
    [consultations],
  );

  const monthCells = useMemo(() => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: (Date | null)[] = Array.from({ length: firstWeekday }, () => null);
    for (let day = 1; day <= daysInMonth; day++) cells.push(new Date(year, month, day));
    return cells;
  }, [currentDate]);

  const goToMonth = (offset: number) =>
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + offset, 1));

  const goToToday = () => {
    setCurrentDate(new Date(today.getFullYear(), today.getMonth(), 1));
    setSelectedDate(today);
  };

  const selectedAppointments = forDay(selectedDate);
  const todayCount = forDay(today).length;
  const isSelectedToday = selectedDate.toDateString() === today.toDateString();

  const stats = [
    { label: 'This month', value: monthAppointments.length, icon: CalendarDays, tone: 'text-blue-300' },
    { label: 'Today', value: todayCount, icon: Clock, tone: 'text-cyan-300' },
    { label: 'Upcoming', value: upcoming, icon: Hourglass, tone: 'text-emerald-300' },
    { label: 'Awaiting confirmation', value: pending, icon: AlertCircle, tone: 'text-amber-300' },
  ];

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100">
      <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">

        {/* Page header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <button
              type="button"
              onClick={() => navigate('/doctor')}
              className="mb-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 transition hover:text-slate-200"
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              Back to station
            </button>
            <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-white">
              <Calendar className="h-6 w-6 text-blue-400" />
              Appointment Calendar
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Your consultation schedule — review the month, open a day, and start the visit.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={goToToday}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-700 hover:text-white"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => navigate('/consultations/new')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-500"
            >
              <Plus className="h-4 w-4" />
              New appointment
            </button>
          </div>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-200">
            <AlertCircle className="h-4 w-4" />
            {error} — the calendar may be out of date.
          </div>
        )}

        {/* Month summary */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {stats.map(({ label, value, icon: Icon, tone }) => (
            <div key={label} className="rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">{label}</span>
                <Icon className={`h-4 w-4 ${tone}`} />
              </div>
              <p className="mt-1 text-2xl font-bold text-white">{loading ? '—' : value}</p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Month grid */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5 lg:col-span-2">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => goToMonth(-1)}
                  aria-label="Previous month"
                  className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-300 transition hover:bg-slate-700 hover:text-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => goToMonth(1)}
                  aria-label="Next month"
                  className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-300 transition hover:bg-slate-700 hover:text-white"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <h2 className="text-base font-bold text-white">
                {MONTHS[currentDate.getMonth()]} {currentDate.getFullYear()}
              </h2>
              <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                {monthAppointments.length} appt{monthAppointments.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="mb-1 grid grid-cols-7 gap-1 sm:gap-2">
              {WEEKDAYS.map((day) => (
                <div key={day} className="py-1 text-center font-mono text-[10px] uppercase tracking-wider text-slate-500">
                  {day}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1 sm:gap-2">
              {monthCells.map((date, index) => {
                if (!date) return <div key={`blank-${index}`} className="min-h-[52px] sm:min-h-[86px]" />;

                const appointments = forDay(date);
                const isToday = date.toDateString() === today.toDateString();
                const isSelected = date.toDateString() === selectedDate.toDateString();
                const dots = Array.from(new Set(appointments.map((c) => statusMeta(c.status).dot))).slice(0, 3);

                return (
                  <button
                    key={date.toISOString()}
                    type="button"
                    onClick={() => setSelectedDate(date)}
                    aria-pressed={isSelected}
                    aria-label={`${date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}, ${appointments.length} appointment${appointments.length === 1 ? '' : 's'}`}
                    className={`min-h-[52px] rounded-xl border p-1.5 text-left transition sm:min-h-[86px] sm:p-2 ${
                      isSelected
                        ? 'border-blue-500 bg-blue-500/15 ring-1 ring-blue-500/40'
                        : isToday
                        ? 'border-blue-500/50 bg-blue-500/5 hover:bg-blue-500/10'
                        : 'border-slate-800 bg-slate-950/40 hover:border-slate-700 hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex items-start justify-between">
                      <span
                        className={`text-xs font-semibold ${
                          isToday ? 'text-blue-300' : appointments.length ? 'text-white' : 'text-slate-400'
                        }`}
                      >
                        {date.getDate()}
                      </span>
                      {appointments.length > 0 && (
                        <span className="hidden rounded-full bg-slate-800 px-1.5 font-mono text-[10px] text-slate-300 sm:inline">
                          {appointments.length}
                        </span>
                      )}
                    </div>

                    {appointments.length > 0 && (
                      <>
                        <div className="mt-1.5 flex items-center gap-1">
                          {dots.map((dot, i) => (
                            <span key={i} className={`h-1.5 w-1.5 rounded-full ${dot}`} />
                          ))}
                        </div>
                        <p className="mt-1 hidden truncate text-[10px] text-slate-400 sm:block">
                          {timeLabel(appointments[0].scheduledAt)}
                          {appointments.length > 1 ? ` +${appointments.length - 1}` : ''}
                        </p>
                      </>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Legend */}
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-800 pt-3">
              {['CONFIRMED', 'IN_PROGRESS', 'PENDING', 'CANCELLED'].map((status) => (
                <span key={status} className="flex items-center gap-1.5 text-[10px] text-slate-400">
                  <span className={`h-1.5 w-1.5 rounded-full ${statusMeta(status).dot}`} />
                  {statusMeta(status).label}
                </span>
              ))}
            </div>
          </section>

          {/* Day agenda */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                  {isSelectedToday ? 'Today' : 'Selected day'}
                </p>
                <h3 className="text-sm font-bold text-white">
                  {selectedDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {selectedAppointments.length} appointment{selectedAppointments.length === 1 ? '' : 's'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/consultations/new')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:bg-slate-700 hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>

            {loading ? (
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-20 animate-pulse rounded-xl border border-slate-800 bg-slate-800/40" />
                ))}
              </div>
            ) : selectedAppointments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center">
                <Calendar className="mx-auto h-8 w-8 text-slate-600" />
                <p className="mt-2 text-xs font-semibold text-slate-300">No appointments</p>
                <p className="mt-0.5 text-[11px] text-slate-500">This day is clear.</p>
                <button
                  type="button"
                  onClick={() => navigate('/consultations/new')}
                  className="mt-3 rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-blue-500"
                >
                  Schedule appointment
                </button>
              </div>
            ) : (
              <ol className="space-y-2">
                {selectedAppointments.map((c) => {
                  const meta = statusMeta(c.status);
                  const joinable = ['CONFIRMED', 'SCHEDULED', 'IN_PROGRESS'].includes((c.status || '').toUpperCase());
                  return (
                    <li key={c.id} className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-blue-300">
                          {timeLabel(c.scheduledAt)}
                        </span>
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.chip}`}>
                          {meta.label}
                        </span>
                      </div>

                      <div className="mt-2 flex items-center gap-2">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-slate-300">
                          {c.patient ? initialsOf(c.patient.firstName, c.patient.lastName) : <User className="h-3.5 w-3.5" />}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-white">
                            {c.patient ? `${c.patient.firstName} ${c.patient.lastName}` : 'Patient'}
                          </p>
                          {c.patient?.email && (
                            <p className="truncate text-[10px] text-slate-500">{c.patient.email}</p>
                          )}
                        </div>
                      </div>

                      {c.doctor && (
                        <p className="mt-1.5 text-[10px] text-slate-400">
                          Clinician: {c.doctor.firstName} {c.doctor.lastName}
                        </p>
                      )}

                      <div className="mt-2 flex items-center gap-2">
                        {joinable ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/waiting-room/${c.id}`)}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-blue-500"
                          >
                            <Video className="h-3.5 w-3.5" />
                            Start visit
                          </button>
                        ) : (
                          <span className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-500">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            No action needed
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
