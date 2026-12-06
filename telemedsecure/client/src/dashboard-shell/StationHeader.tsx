/**
 * Station command banner.
 *
 * Every clinical station used to open with its own hand-rolled identity card:
 * a gradient icon tile, an oversized department name in a second colour, and a
 * licence line — so Nurse, Pharmacy and the physician overview all announced
 * themselves differently while the shell header above them already named the
 * section. This component is that card done once: one accent, one type ramp,
 * and an optional row of shift figures that reuses the admin console's tone
 * scale instead of inventing new colours per station.
 */
import React from 'react';
import type { Tone } from './format';
import { TONE_TEXT } from './format';

export type StationAccent = 'emerald' | 'teal' | 'blue' | 'cyan' | 'amber' | 'purple' | 'rose';

const ACCENT_TILE: Record<StationAccent, string> = {
  emerald: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  teal: 'border-teal-500/30 bg-teal-500/10 text-teal-400',
  blue: 'border-blue-500/30 bg-blue-500/10 text-blue-400',
  cyan: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-400',
  amber: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
  purple: 'border-purple-500/30 bg-purple-500/10 text-purple-400',
  rose: 'border-rose-500/30 bg-rose-500/10 text-rose-400',
};

export interface StationStat {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: Tone;
}

export interface StationHeaderProps {
  /** Small mono label above the title, e.g. "Nursing Station". */
  eyebrow: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon: React.ComponentType<{ className?: string }>;
  accent?: StationAccent;
  /** Quiet context shown on the right of the banner (date, panel size, licence). */
  meta?: React.ReactNode;
  /** Shift figures rendered as a divided strip along the bottom of the banner. */
  stats?: StationStat[];
  actions?: React.ReactNode;
}

export function StationHeader({
  eyebrow,
  title,
  subtitle,
  icon: Icon,
  accent = 'cyan',
  meta,
  stats,
  actions,
}: StationHeaderProps) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-700/70 bg-slate-800/60 shadow-lg">
      <div className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3.5">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border ${ACCENT_TILE[accent]}`}>
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500">{eyebrow}</p>
            <h2 className="mt-0.5 truncate text-lg font-black text-white">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
          </div>
        </div>

        {(meta || actions) && (
          <div className="flex shrink-0 flex-wrap items-center gap-3">
            {meta && <div className="text-[11px] text-slate-400">{meta}</div>}
            {actions}
          </div>
        )}
      </div>

      {stats && stats.length > 0 && (
        <div className="grid grid-cols-2 border-t border-slate-700/60 sm:grid-cols-4 sm:divide-x sm:divide-slate-700/60">
          {stats.map(stat => (
            <div key={stat.label} className="border-t border-slate-700/60 px-5 py-3.5 first:border-t-0 sm:border-t-0">
              <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">{stat.label}</p>
              <p className={`mt-0.5 text-xl font-black ${TONE_TEXT[stat.tone ?? 'info']}`}>{stat.value}</p>
              {stat.hint && <p className="text-[11px] text-slate-400">{stat.hint}</p>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default React.memo(StationHeader);
