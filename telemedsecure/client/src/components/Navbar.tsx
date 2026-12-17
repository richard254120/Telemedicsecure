import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import ThemeToggle from '../components/ThemeToggle';
import {
  ShieldCheck,
  CheckCircle2,
  LogOut,
  LayoutDashboard,
  Menu,
  X,
  KeyRound,
} from 'lucide-react';

const PUBLIC_LINKS = [
  { label: 'Architecture', href: '/#architecture' },
  { label: 'Stations', href: '/#stations' },
  { label: 'Verify', href: '/#verify' },
  { label: 'FAQ', href: '/#faq' },
];

export default function Navbar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);

  return (
    <nav className="sticky top-0 z-50 border-b border-slate-700/80 bg-slate-950/95 text-slate-100 shadow-lg shadow-black/20 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link to="/" className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500 text-white shadow-md shadow-cyan-500/30">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <span className="leading-tight">
            <span className="block text-sm font-extrabold tracking-tight text-white sm:text-base">
              TeleMedSecure
            </span>
            <span className="hidden text-[10px] font-medium uppercase tracking-[0.16em] text-slate-400 sm:block">
              Clinical telemedicine
            </span>
          </span>
        </Link>

        <div className="hidden items-center gap-1 md:flex">
          {PUBLIC_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="rounded-lg px-3 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              {link.label}
            </a>
          ))}
          <Link
            to="/prescriptions/verify"
            className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${
              location.pathname.startsWith('/prescriptions/verify')
                ? 'bg-emerald-500/20 text-emerald-200'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            Verify Rx
          </Link>
        </div>

        <div className="flex items-center gap-2">
          <ThemeToggle />
          {user ? (
            <div className="hidden items-center gap-2 sm:flex">
              <span className="hidden text-right lg:block">
                <span className="block text-xs font-semibold text-white">
                  {user.firstName} {user.lastName}
                </span>
                <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                  {user.role.replace('_', ' ')}
                </span>
              </span>
              <button
                type="button"
                onClick={() => navigate(`/${user.role.toLowerCase()}`)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-bold text-white shadow-md shadow-cyan-500/25 transition hover:bg-cyan-400"
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => {
                  logout();
                  navigate('/login');
                }}
                className="rounded-xl border border-slate-600 p-2 text-slate-300 transition hover:border-red-400/50 hover:bg-red-500/10 hover:text-red-300"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <Link
              to="/login"
              className="hidden items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-white shadow-md shadow-cyan-500/25 transition hover:bg-cyan-400 sm:inline-flex"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Sign in
            </Link>
          )}

          <button
            type="button"
            className="rounded-xl border border-slate-600 p-2 text-slate-200 md:hidden"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
          >
            {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-slate-700/80 bg-slate-950 px-4 py-3 md:hidden">
          <div className="flex flex-col gap-1">
            {PUBLIC_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="rounded-lg px-3 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-800"
              >
                {link.label}
              </a>
            ))}
            <Link
              to="/prescriptions/verify"
              onClick={() => setOpen(false)}
              className="inline-flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-800"
            >
              <CheckCircle2 className="h-4 w-4 text-emerald-300" />
              Verify prescription
            </Link>
            {user ? (
              <>
                <Link
                  to={`/${user.role.toLowerCase()}`}
                  onClick={() => setOpen(false)}
                  className="rounded-lg bg-cyan-500 px-3 py-2.5 text-center text-sm font-bold text-white"
                >
                  Open dashboard
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    logout();
                    navigate('/login');
                  }}
                  className="rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-red-300"
                >
                  Sign out
                </button>
              </>
            ) : (
              <Link
                to="/login"
                onClick={() => setOpen(false)}
                className="rounded-lg bg-cyan-500 px-3 py-2.5 text-center text-sm font-bold text-white"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      )}
    </nav>
  );
}
