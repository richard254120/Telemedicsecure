/**
 * Per-prescription clinical & cryptographic audit trail.
 *
 * The patient portal used to render one global trail beside the whole
 * prescription list, so a patient could not tell which events belonged to
 * which prescription. Each prescription card now carries its own Stage 1 →
 * Last trail (vitals capture → access key → doctor review → issuance →
 * Ed25519 signature → pharmacy dispensing), plus that prescription's chained
 * audit events.
 */
import React from 'react';
import { Badge } from '../dashboard-shell/ui';
import { CheckCircle2, Clock, ShieldCheck } from 'lucide-react';

export type AuditTrailStage = {
  stage: number;
  key?: string;
  title: string;
  description: string;
  status: 'COMPLETED' | 'IN_PROGRESS' | 'PENDING';
  actor?: string | null;
  timestamp?: string | null;
  details?: string | null;
  auditHash?: string | null;
};

export type AuditTrailEvent = {
  id: string;
  action: string;
  resource?: string;
  timestamp: string;
  hash: string;
  actor: string;
  actorRole: string;
};

interface PrescriptionAuditTrailProps {
  stages?: AuditTrailStage[];
  events?: AuditTrailEvent[];
}

const STAGE_LABEL: Record<number, string> = {
  1: 'Vitals',
  2: 'Key Sent',
  3: 'Reviewed',
  4: 'Prescribed',
  5: 'Signed',
  6: 'Dispensed',
  7: 'Picked Up',
  8: 'Revoked',
};

export const PrescriptionAuditTrail: React.FC<PrescriptionAuditTrailProps> = ({ stages, events }) => {
  const stageList = Array.isArray(stages) ? stages : [];
  const eventList = Array.isArray(events) ? events : [];

  const totalStages = stageList.length;
  const completedCount = stageList.filter(st => st.status === 'COMPLETED').length;
  const inProgressStage = stageList.find(st => st.status === 'IN_PROGRESS');
  const progressPct = totalStages === 0 ? 0 : Math.round((completedCount / totalStages) * 100);
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (progressPct / 100) * circumference;

  return (
    <section
      className="rounded-2xl border border-slate-700/70 bg-slate-900/60 p-4 space-y-4"
      aria-label="Complete clinical and prescription audit trail"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-cyan-400" />
          <span>Complete Clinical &amp; Prescription Audit Trail (Stage 1 to Last)</span>
        </h4>
        <span className="text-[11px] font-mono text-slate-400">
          {completedCount}/{totalStages || 0} stages sealed
        </span>
      </header>

      {totalStages === 0 ? (
        <p className="text-xs text-slate-400 flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5" />
          <span>No process stages recorded for this prescription yet.</span>
        </p>
      ) : (
        <>
          {/* Progress overview + connected stepper */}
          <div className="flex flex-col md:flex-row items-center gap-5 p-4 rounded-xl bg-slate-950/60 border border-slate-800">
            <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
              <svg className="w-24 h-24 -rotate-90" viewBox="0 0 104 104" aria-label={`Prescription progress ${progressPct}%`}>
                <circle cx="52" cy="52" r={radius} fill="none" stroke="rgba(51,65,85,0.55)" strokeWidth="8" />
                <circle
                  cx="52"
                  cy="52"
                  r={radius}
                  fill="none"
                  stroke="#22d3ee"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={strokeDashoffset}
                  className="transition-all duration-700 ease-out"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-lg font-black font-mono text-white leading-none">{progressPct}%</span>
                <span className="text-[10px] font-semibold text-slate-400 mt-1">{completedCount}/{totalStages}</span>
              </div>
            </div>

            <div className="flex-1 w-full space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-white">
                    {completedCount === totalStages
                      ? 'Prescription journey complete and sealed'
                      : inProgressStage
                        ? `Active Stage ${inProgressStage.stage}: ${inProgressStage.title}`
                        : 'Awaiting Stage 1'}
                  </p>
                  <p className="text-xs text-slate-400">
                    {completedCount === totalStages
                      ? 'Every clinical and cryptographic stage is complete for this prescription.'
                      : inProgressStage
                        ? inProgressStage.description
                        : 'The trail will populate as this prescription moves through care.'}
                  </p>
                </div>
                <Badge tone={completedCount === totalStages ? 'success' : completedCount > 0 ? 'info' : 'neutral'}>
                  {completedCount === totalStages ? '100% COMPLETE' : 'IN PROGRESS'}
                </Badge>
              </div>

              <div className="flex items-center justify-between gap-1">
                {stageList.map((st, idx) => {
                  const isDone = st.status === 'COMPLETED';
                  const isActive = st.status === 'IN_PROGRESS';
                  return (
                    <React.Fragment key={`${st.stage}-${st.key ?? st.title}`}>
                      <div className="flex flex-col items-center gap-1.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all ${
                            isDone
                              ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300 shadow-sm shadow-emerald-500/30'
                              : isActive
                                ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300 animate-pulse'
                                : 'bg-slate-800/80 border-slate-700 text-slate-500'
                          }`}
                          title={`Stage ${st.stage}: ${st.title}`}
                        >
                          {isDone ? <CheckCircle2 className="w-4 h-4" /> : st.stage}
                        </div>
                        <span
                          className={`text-[10px] font-semibold text-center truncate max-w-[76px] ${
                            isDone ? 'text-emerald-300' : isActive ? 'text-cyan-300' : 'text-slate-500'
                          }`}
                        >
                          {STAGE_LABEL[st.stage] ?? `S${st.stage}`}
                        </span>
                      </div>
                      {idx < stageList.length - 1 && (
                        <div
                          className={`flex-1 h-0.5 rounded-full mb-5 transition-all ${
                            isDone ? 'bg-gradient-to-r from-emerald-400 to-cyan-400' : 'bg-slate-800'
                          }`}
                        />
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Detailed stage breakdown */}
          <div className="space-y-2">
            {stageList.map(st => (
              <div
                key={`${st.stage}-${st.key ?? st.title}`}
                className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                  st.status === 'COMPLETED'
                    ? 'bg-emerald-500/10 border-emerald-500/30'
                    : st.status === 'IN_PROGRESS'
                      ? 'bg-amber-500/10 border-amber-500/30'
                      : 'bg-slate-900/60 border-slate-800'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-[11px] font-bold border-2 mt-0.5 ${
                      st.status === 'COMPLETED'
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                        : st.status === 'IN_PROGRESS'
                          ? 'bg-amber-500/20 border-amber-400 text-amber-300 animate-pulse'
                          : 'bg-slate-800 border-slate-700 text-slate-500'
                    }`}
                  >
                    {st.status === 'COMPLETED' ? <CheckCircle2 className="w-3.5 h-3.5" /> : st.stage}
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-800 text-slate-200 border border-slate-700">
                        STAGE {st.stage}
                      </span>
                      <span className="text-sm font-bold text-white">{st.title}</span>
                    </div>
                    <p className="text-xs text-slate-300">{st.description}</p>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                      {st.actor && (
                        <span>
                          Actor: <strong className="text-slate-200">{st.actor}</strong>
                        </span>
                      )}
                      {st.timestamp && <span className="font-mono">{new Date(st.timestamp).toLocaleString()}</span>}
                      {st.details && <span>Note: {st.details}</span>}
                      {st.auditHash && (
                        <span className="font-mono text-cyan-400">SHA-256: {String(st.auditHash).slice(0, 14)}…</span>
                      )}
                    </div>
                  </div>
                </div>
                <Badge tone={st.status === 'COMPLETED' ? 'success' : st.status === 'IN_PROGRESS' ? 'warning' : 'neutral'}>
                  {st.status}
                </Badge>
              </div>
            ))}
          </div>

          {eventList.length > 0 && (
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <h5 className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                Cryptographic Audit Ledger ({eventList.length} Chained Event{eventList.length === 1 ? '' : 's'})
              </h5>
              <div className="grid gap-1.5 max-h-56 overflow-y-auto pr-1">
                {eventList.map(ev => (
                  <div
                    key={ev.id}
                    className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-bold text-cyan-300 shrink-0">{ev.action}</span>
                      <span className="text-slate-400 truncate">
                        by {ev.actor} ({ev.actorRole})
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-mono text-slate-400">
                      <span>{new Date(ev.timestamp).toLocaleString()}</span>
                      <span className="text-emerald-400">{String(ev.hash).slice(0, 10)}…</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};

export default PrescriptionAuditTrail;
