/**
 * Login success animation V5.
 *
 * A staff member who has just proved who they are does not get a toast — they
 * get the station they unlocked, revealed under a short assurance sequence:
 * a drawn check inside two counter-rotating rings, the four authorisation
 * steps ticking in (credentials, role scope, session key, audit), and a
 * progress rail that hands over to the live dashboard. The overlay is
 * presentational and skippable; timing lives in index.css.
 *
 * `announceLoginSuccess` is called by the sign-in flow, and either the
 * in-page event or the sessionStorage record (for the full-page redirect the
 * staff-onboarding path performs) is what the app listens for, so the animation
 * appears over the station rather than over the login form.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { KeyRound, Lock, ShieldCheck, Stethoscope, X } from 'lucide-react';

export const LOGIN_SUCCESS_KEY = 'telemed_login_success_v5';
export const LOGIN_SUCCESS_EVENT = 'telemed:login-success';

export interface LoginSuccessPayload {
  name: string;
  role: string;
}

const HOLD_MS = 2600;
const FADE_MS = 460;

const ROLE_PRESENTATION: Record<string, { station: string; accent: string }> = {
  DOCTOR: { station: 'Physician Station', accent: '#60a5fa' },
  NURSE: { station: 'Nursing Station', accent: '#34d399' },
  PHARMACIST: { station: 'Pharmacy Station', accent: '#22d3ee' },
  LAB_TECHNICIAN: { station: 'Laboratory Station', accent: '#fbbf24' },
  RADIOLOGIST: { station: 'Radiology Station', accent: '#2dd4bf' },
  BILLING_OFFICER: { station: 'Billing Office', accent: '#fbbf24' },
  TRIAGE_OFFICER: { station: 'Triage Desk', accent: '#22d3ee' },
  CARE_COORDINATOR: { station: 'Care Coordination', accent: '#34d399' },
  RECEPTIONIST: { station: 'Front Desk', accent: '#38bdf8' },
  PATIENT: { station: 'Patient Portal', accent: '#22d3ee' },
  ADMIN: { station: 'Admin Console', accent: '#c084fc' },
};

function presentationFor(role: string) {
  return ROLE_PRESENTATION[role] ?? { station: 'Clinical Station', accent: '#22d3ee' };
}

/** Record a completed sign-in for the station that is about to mount. */
export function announceLoginSuccess(payload: LoginSuccessPayload) {
  try {
    sessionStorage.setItem(LOGIN_SUCCESS_KEY, JSON.stringify(payload));
  } catch {
    // Private-mode storage can refuse writes; the in-page event still fires.
  }
  window.dispatchEvent(new CustomEvent<LoginSuccessPayload>(LOGIN_SUCCESS_EVENT, { detail: payload }));
}

export function readLoginSuccess(): LoginSuccessPayload | null {
  try {
    const raw = sessionStorage.getItem(LOGIN_SUCCESS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LoginSuccessPayload> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    return { name: String(parsed.name ?? 'Clinician'), role: String(parsed.role ?? '') };
  } catch {
    return null;
  }
}

export function clearLoginSuccess() {
  try {
    sessionStorage.removeItem(LOGIN_SUCCESS_KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

interface Props {
  name: string;
  role: string;
  onDone: () => void;
}

export default function LoginSuccessOverlay({ name, role, onDone }: Props) {
  const [leaving, setLeaving] = useState(false);
  const { station, accent } = useMemo(() => presentationFor(role), [role]);

  const dismiss = useCallback(() => setLeaving(true), []);

  // Hand over to the station after the sequence has been read.
  useEffect(() => {
    const hold = window.setTimeout(() => setLeaving(true), HOLD_MS);
    return () => window.clearTimeout(hold);
  }, []);

  useEffect(() => {
    if (!leaving) return;
    const finish = window.setTimeout(onDone, FADE_MS);
    return () => window.clearTimeout(finish);
  }, [leaving, onDone]);

  // Click or keyboard skips the sequence — nobody should wait on an animation.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (['Escape', 'Enter', ' '].includes(event.key)) dismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dismiss]);

  const steps = [
    { icon: Lock, label: 'Credentials accepted', detail: 'Password factor verified' },
    { icon: ShieldCheck, label: 'Role scope confirmed', detail: role || 'Station authorisation' },
    { icon: KeyRound, label: 'Session key negotiated', detail: 'ECDH P-256 · AES-256-GCM' },
    { icon: Stethoscope, label: 'Station unlocked', detail: 'Access written to the audit chain' },
  ];

  return (
    <div
      role="status"
      aria-live="polite"
      onClick={dismiss}
      className={`fixed inset-0 z-[9998] flex cursor-pointer select-none items-center justify-center overflow-hidden bg-slate-950/95 px-5 backdrop-blur-md transition-opacity duration-[460ms] ${
        leaving ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* Ambient station tint + slow vertical scan, so the reveal reads as the
          station's own colour rather than a generic modal. */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: `radial-gradient(circle at 50% 42%, ${accent}1f 0%, transparent 62%)` }}
      />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1/3 login-v5-sweep bg-gradient-to-b from-transparent via-white/5 to-transparent" />

      <div className="relative flex w-full max-w-md flex-col items-center text-center">
        {/* Assurance emblem */}
        <div className="relative flex h-36 w-36 items-center justify-center">
          <span
            className="login-v5-ring absolute inset-0 rounded-full border border-dashed"
            style={{ borderColor: `${accent}55` }}
          />
          <span
            className="login-v5-ring-slow absolute inset-4 rounded-full border"
            style={{ borderColor: `${accent}33` }}
          />
          <span
            className="login-v5-pulse absolute inset-0 rounded-full border"
            style={{ borderColor: `${accent}66` }}
          />
          <span
            className="login-v5-pop relative flex h-24 w-24 items-center justify-center rounded-[26px] border"
            style={{
              borderColor: `${accent}66`,
              backgroundColor: `${accent}1a`,
              boxShadow: `0 0 60px ${accent}33, inset 0 0 24px ${accent}1a`,
            }}
          >
            <svg viewBox="0 0 48 48" className="h-12 w-12" aria-hidden>
              <path
                d="M14 25.5 L21 32.5 L34 17"
                fill="none"
                stroke={accent}
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="login-v5-check"
              />
            </svg>
          </span>
        </div>

        <p
          className="login-v5-step mt-7 font-mono text-[10px] uppercase tracking-[0.32em]"
          style={{ color: accent, animationDelay: '120ms' }}
        >
          Identity verified
        </p>
        <h2
          className="login-v5-step mt-1.5 text-2xl font-black tracking-tight text-white"
          style={{ animationDelay: '180ms' }}
        >
          Access granted
        </h2>
        <p className="login-v5-step mt-1 text-sm text-slate-300" style={{ animationDelay: '240ms' }}>
          {name}
          <span className="mx-2 text-slate-600">·</span>
          <span className="font-semibold" style={{ color: accent }}>
            {station}
          </span>
        </p>

        {/* Authorisation steps */}
        <ul className="mt-7 w-full space-y-2 text-left">
          {steps.map((step, index) => {
            const Icon = step.icon;
            return (
              <li
                key={step.label}
                className="login-v5-step flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5"
                style={{ animationDelay: `${420 + index * 180}ms` }}
              >
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
                  style={{ borderColor: `${accent}44`, backgroundColor: `${accent}14`, color: accent }}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-white">{step.label}</span>
                  <span className="block truncate font-mono text-[10px] uppercase tracking-wider text-slate-500">
                    {step.detail}
                  </span>
                </span>
                <span className="font-mono text-[10px] font-bold" style={{ color: accent }}>
                  OK
                </span>
              </li>
            );
          })}
        </ul>

        {/* Progress rail */}
        <div className="mt-7 h-1 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className="login-v5-progress h-full rounded-full"
            style={{ background: `linear-gradient(90deg, ${accent}, #ffffff)` }}
          />
        </div>

        <button
          type="button"
          onClick={dismiss}
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 transition hover:text-slate-300"
        >
          <X className="h-3 w-3" />
          Skip to station
        </button>
      </div>
    </div>
  );
}
