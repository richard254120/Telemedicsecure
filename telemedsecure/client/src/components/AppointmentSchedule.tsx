/**
 * The one scheduling view.
 *
 * Rendered inside the doctor station's Consultations tab and by the standalone
 * `/calendar` page (which now mounts inside the station shell), so both entry
 * points show the same month grid, the same day agenda and the same statuses.
 * Actions are injected by the parent: the doctor station passes its accept /
 * decline / reschedule / cancel / join controls, the standalone page passes a
 * join link only.
 */
import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Video,
  Plus,
  AlertCircle,
  Hourglass,
  CalendarDays,
  CheckCircle2,
} from 'lucide-react';

export interface ScheduleAppointment {
  id: string;
  status: string;
  scheduledAt: string;
  patient?: { firstName: string; lastName: string; email?: string } | null;
  doctor?: { firstName: string; lastName: string } | null;
}

export interface AppointmentScheduleProps {
  appointments: ScheduleAppointment[];
  loading?: boolean;
  error?: string | null;
  /** Opens the booking form; also enables the "Add" button in the agenda header. */
  onNew?: () => void;
  newLabel?: string;
  /** Counterparty line on each agenda card. Defaults to the patient. */
  nameOf?: (appointment: ScheduleAppointment) => { primary: string; secondary?: string };
  /** Row of buttons for one appointment. Falls back to a Join button when joinable. */
  renderActions?: (appointment: ScheduleAppointment) => ReactNode;
  onJoin?: (appointment: ScheduleAppointment) => void;
  /** Shown as a second line for an empty day. */
  emptyHint?: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const STATUS_META: Record<string, { label: string; chip: string; dot: string }> = {
  PENDING: { label: 'Pending', chip: 'bg-amber-500/10 text-amber-300 border-amber-500/30', dot: 'bg-amber-400' },
  CONFIRMED: { label: 'Confirmed', chip: 'bg-blue-500/10 text-blue-300 border-blue-500/30', dot: 'bg-blue-400' },
  SCHEDULED: { label: 'Scheduled', chip: 'bg-blue-500/10 text-blue-300 border-blue-500/30', dot: 'bg-blue-400' },
  IN_PROGRESS: { label: 'In progress', chip: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30', dot: 'bg-emerald-400' },
  COMPLETED: { label: 'Completed', chip: 'bg-slate-700/60 text-slate-300 border-slate-600', dot: 'bg-slate-400' },
  CANCELLED: { label: 'Cancelled', chip: 'bg-rose-500/10 text-rose-300 border-rose-500/30', dot: 'bg-rose-400' },
  RESCHEDULED: { label: 'Rescheduled', chip: 'bg-indigo-500/10 text-indigo-300 border-indigo-500/30', dot: 'bg-indigo-400' },
  DECLINED: { label: 'Declined', chip: 'bg-rose-500/10 text-rose-300 border-rose-500/30', dot: 'bg-rose-400' },
};

export const statusMeta = (status?: string) =>
  STATUS_META[(status || 'SCHEDULED').toUpperCase()] ?? STATUS_META.SCHEDULED;

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const initialsOf = (first?: string, last?: string) => `${first?.[0] ?? ''}${last?.[0] ?? ''}`.toUpperCase() || '?';

export default function AppointmentSchedule({
  appointments,
  loading = false,
  error = null,
  onNew,
  newLabel = 'New appointment',
  nameOf,
  renderActions,
  onJoin,
  emptyHint = 'This day is clear.',
}: AppointmentScheduleProps) {
  const today = useMemo(() => new Date(), []);
  const [currentDate, setCurrentDate] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState<Date>(today);

  const byDay = useMemo(() => {
    const map = new Map<string, ScheduleAppointment[]>();
    for (const c of appointments) {
      const key = dayKey(new Date(c.scheduledAt));
      const list = map.get(key);
      if (list) list.push(c);
      else map.set(key, [c]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
    }
    return map;
  }, [appointments]);

  const forDay = (date: Date) => byDay.get(dayKey(date)) ?? [];

  const monthAppointments = useMemo(
    () => appointments.filter((c) => {
      const d = new Date(c.scheduledAt);
      return d.getMonth() === currentDate.getMonth() && d.getFullYear() === currentDate.getFullYear();
    }),
    [appointments, currentDate],
  );

  const upcoming = useMemo(() => {
    const now = today.getTime();
    return appointments.filter((c) =>
      new Date(c.scheduledAt).getTime() >= now && !['COMPLETED', 'CANCELLED', 'DECLINED'].includes((c.status || '').toUpperCase()),
    ).length;
  }, [appointments, today]);

  const pending = useMemo(
    () => appointments.filter((c) => (c.status || '').toUpperCase() === 'PENDING').length,
    [appointments],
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

  const detailsOf = (c: ScheduleAppointment) => {
    if (nameOf) return nameOf(c);
    return {
      primary: c.patient ? `${c.patient.firstName} ${c.patient.lastName}` : 'Patient',
      secondary: c.patient?.email,
    };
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
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={goToToday}
            className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-700 hover:text-white"
          >
            Today
          </button>
          <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">Month &amp; day view</span>
        </div>
        {onNew && (
          <button
            type="button"
            onClick={onNew}
            className="inline-flex items-center gap-1.5 self-start rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-500 sm:self-auto"
          >
            <Plus className="h-4 w-4" />
            {newLabel}
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-200">
          <AlertCircle className="h-4 w-4" />
          {error}
        </div>
      )}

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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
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
            <h3 className="text-base font-bold text-white">
              {MONTHS[currentDate.getMonth()]} {currentDate.getFullYear()}
            </h3>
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

              const appointmentsForDay = forDay(date);
              const isToday = date.toDateString() === today.toDateString();
              const isSelected = date.toDateString() === selectedDate.toDateString();
              const dots = Array.from(new Set(appointmentsForDay.map((c) => statusMeta(c.status).dot))).slice(0, 3);

              return (
                <button
                  key={date.toISOString()}
                  type="button"
                  onClick={() => setSelectedDate(date)}
                  aria-pressed={isSelected}
                  aria-label={`${date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}, ${appointmentsForDay.length} appointment${appointmentsForDay.length === 1 ? '' : 's'}`}
                  className={`min-h-[52px] rounded-xl border p-1.5 text-left transition sm:min-h-[86px] sm:p-2 ${
                    isSelected
                      ? 'border-blue-500 bg-blue-500/15 ring-1 ring-blue-500/40'
                      : isToday
                      ? 'border-blue-500/50 bg-blue-500/5 hover:bg-blue-500/10'
                      : 'border-slate-800 bg-slate-950/40 hover:border-slate-700 hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <span className={`text-xs font-semibold ${isToday ? 'text-blue-300' : appointmentsForDay.length ? 'text-white' : 'text-slate-400'}`}>
                      {date.getDate()}
                    </span>
                    {appointmentsForDay.length > 0 && (
                      <span className="hidden rounded-full bg-slate-800 px-1.5 font-mono text-[10px] text-slate-300 sm:inline">
                        {appointmentsForDay.length}
                      </span>
                    )}
                  </div>

                  {appointmentsForDay.length > 0 && (
                    <>
                      <div className="mt-1.5 flex items-center gap-1">
                        {dots.map((dot, i) => (
                          <span key={i} className={`h-1.5 w-1.5 rounded-full ${dot}`} />
                        ))}
                      </div>
                      <p className="mt-1 hidden truncate text-[10px] text-slate-400 sm:block">
                        {timeLabel(appointmentsForDay[0].scheduledAt)}
                        {appointmentsForDay.length > 1 ? ` +${appointmentsForDay.length - 1}` : ''}
                      </p>
                    </>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-800 pt-3">
            {['PENDING', 'CONFIRMED', 'IN_PROGRESS', 'CANCELLED'].map((status) => (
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
            {onNew && (
              <button
                type="button"
                onClick={onNew}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:bg-slate-700 hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            )}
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
              <p className="mt-0.5 text-[11px] text-slate-500">{emptyHint}</p>
              {onNew && (
                <button
                  type="button"
                  onClick={onNew}
                  className="mt-3 rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-blue-500"
                >
                  Schedule appointment
                </button>
              )}
            </div>
          ) : (
            <ol className="space-y-2">
              {selectedAppointments.map((c) => {
                const meta = statusMeta(c.status);
                const details = detailsOf(c);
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
                        {initialsOf(details.primary.split(' ')[0], details.primary.split(' ')[1])}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-white">{details.primary}</p>
                        {details.secondary && <p className="truncate text-[10px] text-slate-500">{details.secondary}</p>}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {renderActions ? (
                        renderActions(c)
                      ) : joinable && onJoin ? (
                        <button
                          type="button"
                          onClick={() => onJoin(c)}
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
  );
}
