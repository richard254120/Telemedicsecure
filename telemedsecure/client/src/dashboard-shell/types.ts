/**
 * Shared navigation + shell contracts for every role dashboard.
 *
 * The admin console proved the layout (grouped sidebar rail + sticky context
 * header + sync chip + account menu). These types generalise it so Patient,
 * Doctor, Nurse, the allied stations and Admin all mount into the *same* shell,
 * differing only by accent colour and the navigation groups they are given.
 */
import type { ComponentType, ReactNode } from 'react';
import type { AuthUser } from '../context/AuthContext';
import type { ResourceStatus } from './store';
import type { Tone } from './format';

export type IconType = ComponentType<{ className?: string }>;

export interface NavTab {
  id: string;
  label: string;
  /** Secondary line shown in the sticky header when the tab is active. */
  caption?: string;
  group: string;
  icon: IconType;
  /**
   * Route to navigate to (a cross-station or record link). When omitted the tab
   * behaves as an in-page section switcher driven by `onSelectTab`.
   */
  to?: string;
  /** Optional alert count rendered as a pill (e.g. pending items). */
  badge?: number;
  badgeTone?: Tone;
}

export interface NavGroup { name: string; tabs: NavTab[]; }

export type AccentToken = 'blue' | 'emerald' | 'teal' | 'cyan' | 'purple' | 'amber';

export interface AccentClasses {
  activeItem: string;
  activeIcon: string;
  brandTile: string;
  avatar: string;
  roleChip: string;
}

/**
 * Per-role accent ramps. The class strings are written in full (never composed
 * dynamically) so Tailwind's JIT scanner keeps them in the production bundle.
 */
export const ACCENTS: Record<AccentToken, AccentClasses> = {
  purple: {
    activeItem: 'bg-violet-500/25 text-white ring-1 ring-violet-400/60',
    activeIcon: 'text-violet-200',
    brandTile: 'border-violet-400/50 bg-violet-500/20 text-violet-100',
    avatar: 'bg-violet-500/30 text-violet-100',
    roleChip: 'border-violet-400/40 bg-violet-500/20 text-violet-100',
  },
  blue: {
    activeItem: 'bg-sky-500/25 text-white ring-1 ring-sky-400/60',
    activeIcon: 'text-sky-200',
    brandTile: 'border-sky-400/50 bg-sky-500/20 text-sky-100',
    avatar: 'bg-sky-500/30 text-sky-100',
    roleChip: 'border-sky-400/40 bg-sky-500/20 text-sky-100',
  },
  emerald: {
    activeItem: 'bg-emerald-500/25 text-white ring-1 ring-emerald-400/60',
    activeIcon: 'text-emerald-200',
    brandTile: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100',
    avatar: 'bg-emerald-500/30 text-emerald-100',
    roleChip: 'border-emerald-400/40 bg-emerald-500/20 text-emerald-100',
  },
  teal: {
    activeItem: 'bg-teal-500/25 text-white ring-1 ring-teal-400/60',
    activeIcon: 'text-teal-200',
    brandTile: 'border-teal-400/50 bg-teal-500/20 text-teal-100',
    avatar: 'bg-teal-500/30 text-teal-100',
    roleChip: 'border-teal-400/40 bg-teal-500/20 text-teal-100',
  },
  cyan: {
    activeItem: 'bg-cyan-500/25 text-white ring-1 ring-cyan-400/60',
    activeIcon: 'text-cyan-200',
    brandTile: 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100',
    avatar: 'bg-cyan-500/30 text-cyan-100',
    roleChip: 'border-cyan-400/40 bg-cyan-500/20 text-cyan-100',
  },
  amber: {
    activeItem: 'bg-amber-500/25 text-white ring-1 ring-amber-400/60',
    activeIcon: 'text-amber-200',
    brandTile: 'border-amber-400/50 bg-amber-500/20 text-amber-100',
    avatar: 'bg-amber-500/30 text-amber-100',
    roleChip: 'border-amber-400/40 bg-amber-500/20 text-amber-100',
  },
};

export interface CountChip { value: number; status: ResourceStatus; }

export interface ShellProps {
  user: AuthUser | null;
  nav: NavGroup[];
  accent: AccentToken;
  brandTitle: string;
  brandSubtitle?: string;
  /** Active in-page section id (for tab-style dashboards like Admin). */
  activeTab?: string;
  onSelectTab?: (id: string) => void;
  counts?: Record<string, CountChip>;
  lastSyncedAt?: number | null;
  isRefreshing?: boolean;
  sessionExpired?: boolean;
  onRefresh?: () => void;
  /** Buttons rendered in the sticky header (role-specific primary actions). */
  headerActions?: ReactNode;
  onOpenTwoFactor?: () => void;
  onSignOut: () => void;
  mainId?: string;
  backgroundImage?: string;
  backgroundImageClassName?: string;
  backgroundOverlayClassName?: string;
  children: ReactNode;
}
