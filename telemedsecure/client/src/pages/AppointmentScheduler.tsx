import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar, PlusCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { API_BASE } from '../config';
import Shell from '../dashboard-shell/Shell';
import { accentForRole, brandSubtitleForRole, buildNav } from '../dashboard-shell/navConfig';
import { Button } from '../dashboard-shell/ui';
import type { CountChip, NavGroup } from '../dashboard-shell/types';
import AppointmentSchedule, { type ScheduleAppointment } from '../components/AppointmentSchedule';

/**
 * `/calendar` — the same scheduling view the doctor station renders in its
 * Consultations tab, mounted inside the station shell so it keeps the rail,
 * the sync header and the role's navigation instead of stacking the marketing
 * Navbar above a clinical page.
 */
export default function AppointmentScheduler() {
  const navigate = useNavigate();
  const { user, getAuthHeaders } = useAuth();

  const [appointments, setAppointments] = useState<ScheduleAppointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/consultations`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const data = await res.json();
      setAppointments(Array.isArray(data) ? data : []);
      setLastSyncedAt(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load appointments');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders]);

  // Initial load: starts with the await so nothing is set during the effect body.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/consultations`, { headers: getAuthHeaders() });
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        const data = await res.json();
        if (cancelled) return;
        setAppointments(Array.isArray(data) ? data : []);
        setLastSyncedAt(Date.now());
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load appointments');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [getAuthHeaders]);

  const role = user?.role ?? 'DOCTOR';

  const nav: NavGroup[] = useMemo(
    () => [
      ...buildNav(role),
      {
        name: 'Scheduling',
        tabs: [
          { id: 'calendar', label: 'Appointment Calendar', caption: 'Month & day schedule', group: 'Scheduling', icon: Calendar, to: '/calendar' },
        ],
      },
    ],
    [role],
  );

  const counts: Record<string, CountChip> = {
    calendar: { value: appointments.length, status: 'success' },
  };

  return (
    <Shell
      user={user}
      nav={nav}
      accent={accentForRole(user?.role)}
      brandTitle="TeleMedSecure"
      brandSubtitle={brandSubtitleForRole(user?.role)}
      activeTab="calendar"
      counts={counts}
      lastSyncedAt={lastSyncedAt}
      isRefreshing={loading}
      onRefresh={load}
      headerActions={
        <Button variant="success" icon={PlusCircle} onClick={() => navigate('/consultations/new')}>
          New Appointment
        </Button>
      }
      onSignOut={() => navigate('/login', { replace: true })}
    >
      <div className="space-y-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-white">
            <Calendar className="h-5 w-5 text-blue-400" />
            Appointment Calendar
          </h2>
          <p className="text-xs text-slate-400">
            Every consultation on one month view — open a day to see its agenda.
          </p>
        </div>

        <AppointmentSchedule
          appointments={appointments}
          loading={loading}
          error={error}
          onNew={() => navigate('/consultations/new')}
          newLabel="New appointment"
          onJoin={(appointment) => navigate(`/waiting-room/${appointment.id}`)}
          emptyHint="No consultations booked on this day."
        />
      </div>
    </Shell>
  );
}
