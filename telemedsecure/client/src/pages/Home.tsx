import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import bgImage from '../dashboard-shell/image.jpeg';
import {
  ShieldCheck,
  Stethoscope,
  HeartPulse,
  User,
  ShieldAlert,
  Video,
  FileText,
  Blocks,
  Lock,
  ArrowRight,
  CheckCircle2,
  Search,
  Activity,
  KeyRound,
  Copy,
  Check,
  Pill,
  Microscope,
  MonitorCheck,
  ChevronDown,
  Fingerprint,
  Cpu,
  Eye,
} from 'lucide-react';

type RoleView = 'DOCTOR' | 'NURSE' | 'RADIOLOGY' | 'LAB' | 'PHARMACY' | 'ADMIN' | 'PATIENT';

const ROLE_TABS: { id: RoleView; label: string; icon: typeof Stethoscope; accent: string }[] = [
  { id: 'DOCTOR', label: 'Physician', icon: Stethoscope, accent: 'sky' },
  { id: 'NURSE', label: 'Nursing', icon: HeartPulse, accent: 'emerald' },
  { id: 'RADIOLOGY', label: 'Radiology', icon: MonitorCheck, accent: 'cyan' },
  { id: 'LAB', label: 'Lab', icon: Microscope, accent: 'amber' },
  { id: 'PHARMACY', label: 'Pharmacy', icon: Pill, accent: 'teal' },
  { id: 'ADMIN', label: 'Admin', icon: ShieldAlert, accent: 'violet' },
  { id: 'PATIENT', label: 'Patient', icon: User, accent: 'cyan' },
];

const ROLE_ACTIVE: Record<string, string> = {
  sky: 'bg-sky-500 text-white shadow-lg shadow-sky-500/35',
  emerald: 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/35',
  cyan: 'bg-cyan-500 text-white shadow-lg shadow-cyan-500/35',
  amber: 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/35',
  teal: 'bg-teal-500 text-white shadow-lg shadow-teal-500/35',
  violet: 'bg-violet-500 text-white shadow-lg shadow-violet-500/35',
};

export default function Home() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [verifyRxId, setVerifyRxId] = useState('');
  const [activeArchStep, setActiveArchStep] = useState(0);
  const [activeRoleView, setActiveRoleView] = useState<RoleView>('DOCTOR');
  const [isEncryptedView, setIsEncryptedView] = useState(true);
  const [copiedKey, setCopiedKey] = useState(false);
  const [activeFaq, setActiveFaq] = useState<number | null>(null);
  const [liveBpm, setLiveBpm] = useState(72);

  useEffect(() => {
    const interval = setInterval(() => {
      setLiveBpm((prev) => {
        const delta = Math.floor(Math.random() * 5) - 2;
        const next = prev + delta;
        return next >= 68 && next <= 78 ? next : 72;
      });
    }, 2500);
    return () => clearInterval(interval);
  }, []);

  const handleQuickVerify = (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyRxId.trim()) {
      navigate(`/prescriptions/${encodeURIComponent(verifyRxId.trim())}/verify`);
    } else {
      navigate('/prescriptions/verify');
    }
  };

  const copySamplePayload = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const archSteps = [
    {
      title: 'ECDH P-256 Key Exchange',
      subtitle: 'Zero-knowledge session derivation',
      icon: Fingerprint,
      color: 'text-cyan-300',
      selected: 'bg-cyan-500/20 border-cyan-400/50 ring-2 ring-cyan-400/40',
      badge: 'LAYER 01 · CRYPTOGRAPHIC HANDSHAKE',
      description:
        'Browsers generate ephemeral elliptic-curve keypairs locally. Session keys are derived with ECDH P-256 — private keys never touch TeleMedSecure servers.',
      specs: [
        { label: 'Curve', val: 'NIST P-256 (secp256r1)' },
        { label: 'Derivation', val: 'HKDF-SHA256' },
        { label: 'Server knowledge', val: 'Zero-knowledge' },
        { label: 'Replay shield', val: 'Monotonic nonces' },
      ],
      samplePayload: '04c7d23a9b1834e56fa89c01...[65-byte uncompressed public point]',
    },
    {
      title: 'WebRTC E2EE Media',
      subtitle: 'Frame-level insertable encryption',
      icon: Video,
      color: 'text-sky-300',
      selected: 'bg-sky-500/20 border-sky-400/50 ring-2 ring-sky-400/40',
      badge: 'LAYER 02 · REAL-TIME MEDIA CIPHER',
      description:
        'Audio and video frames are encrypted with AES-256-GCM before packetization. Relays and middleboxes see only opaque ciphertext.',
      specs: [
        { label: 'Frame cipher', val: 'AES-256-GCM' },
        { label: 'Latency', val: '< 2.1 ms / frame' },
        { label: 'Transport', val: 'Insertable Streams' },
        { label: 'Auth tag', val: '128-bit MAC' },
      ],
      samplePayload: 'ciphertext: a8f9c011e4b882... | authTag: 7f3b890a21',
    },
    {
      title: 'Ed25519 e-Prescriptions',
      subtitle: 'DEA EPCS cryptographic signing',
      icon: FileText,
      color: 'text-emerald-300',
      selected: 'bg-emerald-500/20 border-emerald-400/50 ring-2 ring-emerald-400/40',
      badge: 'LAYER 03 · NON-REPUDIATION SIGNING',
      description:
        'Clinicians sign canonical RFC 8785 JSON prescriptions with Ed25519. Pharmacies verify authenticity offline from the QR payload.',
      specs: [
        { label: 'Scheme', val: 'Ed25519' },
        { label: 'Compliance', val: 'DEA EPCS II–V' },
        { label: 'Verification', val: 'Offline public-key QR' },
        { label: 'Canonicalization', val: 'RFC 8785' },
      ],
      samplePayload: 'sig_ed25519: 9b2d8e4f1a6c507812bc34de56fa...[64-byte signature]',
    },
    {
      title: 'Merkle Audit Trail',
      subtitle: 'Immutable integrity anchoring',
      icon: Blocks,
      color: 'text-amber-300',
      selected: 'bg-amber-500/20 border-amber-400/50 ring-2 ring-amber-400/40',
      badge: 'LAYER 04 · FORENSIC INTEGRITY ANCHOR',
      description:
        'Every clinical and access event is chained with SHA-256 and anchored as a Merkle root for mathematical proof of non-tampering.',
      specs: [
        { label: 'Hash', val: 'SHA-256 linked chain' },
        { label: 'Tree', val: 'Binary Merkle root' },
        { label: 'Contract', val: 'AuditAnchor.sol' },
        { label: 'Tamper alarm', val: 'Instant invalidation' },
      ],
      samplePayload: 'merkleRoot: 0x8a9f02c61d5e4b789104bcde23fa67812903fe56',
    },
  ];

  const roleContent: Record<
    RoleView,
    { title: string; body: string; points: string[]; accent: string; panel: string }
  > = {
    DOCTOR: {
      title: 'Physician workstation & e-prescribing',
      body: 'Provisioned doctor stations for signed prescribing, encrypted consult rooms, and vitals review.',
      points: [
        'Ed25519 digital signing with non-repudiation keypairs',
        'Real-time vitals telemetry with anomaly flags',
        'DEA EPCS Schedule II–V readiness',
      ],
      accent: 'text-sky-300',
      panel: 'text-sky-300',
    },
    NURSE: {
      title: 'Nursing triage & vitals station',
      body: 'Nurses capture biometric telemetry, flag thresholds, and triage patients into physician queues.',
      points: [
        'Encrypted BP, HR, SpO₂, and temperature capture',
        'Automated anomaly thresholds and doctor alerts',
        'AES-256 envelope encryption for stored vitals',
      ],
      accent: 'text-emerald-300',
      panel: 'text-emerald-300',
    },
    RADIOLOGY: {
      title: 'Teleradiology & DICOM PACS',
      body: 'Radiologists review MRI, CT, and X-ray studies encrypted at rest and linked to consult records.',
      points: [
        'Multi-modality MRI, CT, ultrasound, and X-ray support',
        'Zero-footprint DICOM web viewer',
        'Signed reports with integrity verification',
      ],
      accent: 'text-cyan-300',
      panel: 'text-cyan-300',
    },
    LAB: {
      title: 'Pathology & diagnostic lab',
      body: 'Lab scientists enter panels, monitor critical ranges, and release tamper-proof results.',
      points: [
        'Reference-range analysis and critical alerts',
        'Molecular, biochemical, and hematology tracking',
        'Instant critical-value push to treating doctors',
      ],
      accent: 'text-amber-300',
      panel: 'text-amber-300',
    },
    PHARMACY: {
      title: 'Pharmacy dispensing & EPCS verify',
      body: 'Pharmacists verify prescription signatures, manage inventory, and mark medications dispensed.',
      points: [
        'Offline Ed25519 QR signature verification',
        'Double-dispense prevention with nullifier locks',
        'Full DEA EPCS controlled-substance compliance',
      ],
      accent: 'text-teal-300',
      panel: 'text-teal-300',
    },
    ADMIN: {
      title: 'Admin provisioning & forensics',
      body: 'Administrators provision staff, issue onboarding tokens, and monitor continuous HIPAA rules.',
      points: [
        'Verified clinical account provisioning',
        'Nine continuous anomaly detectors',
        'Merkle root anchoring for audit integrity',
      ],
      accent: 'text-violet-300',
      panel: 'text-violet-300',
    },
    PATIENT: {
      title: 'Patient self-service portal',
      body: 'Patients book care, share vitals and symptoms, and hold verifiable prescriptions in-browser.',
      points: [
        'Encrypted WebRTC consultation rooms',
        'Verifiable prescription wallet QR codes',
        'GDPR Art. 17 erasure and key-shredding',
      ],
      accent: 'text-cyan-300',
      panel: 'text-cyan-300',
    },
  };

  const faqItems = [
    {
      question: 'How does zero-knowledge encryption protect consultations?',
      answer:
        'Keys are generated in the browser with ECDH P-256. The signaling server helps peers connect but never receives private keys or plaintext media. Frames are encrypted with AES-256-GCM before transport.',
    },
    {
      question: 'How do pharmacies verify prescriptions without calling the hospital?',
      answer:
        'Each prescription is canonicalized under RFC 8785 and signed with the physician’s Ed25519 key. The QR embeds the signed digest so pharmacies can verify authenticity offline.',
    },
    {
      question: 'What does the Merkle audit anchor do?',
      answer:
        'Security events form a continuous SHA-256 chain. Tree roots are anchored for immutable proof — administrators cannot secretly alter or delete audit history.',
    },
    {
      question: 'How are clinical staff accounts provisioned?',
      answer:
        'Staff cannot freely self-register. Administrators issue time-bound onboarding tokens that grant a specific clinical role after identity verification.',
    },
  ];

  const activeRole = roleContent[activeRoleView];
  const activeArch = archSteps[activeArchStep];

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-slate-950 text-slate-100 selection:bg-cyan-500 selection:text-white">
      <div
        className="pointer-events-none fixed inset-0 z-0 bg-cover bg-center bg-no-repeat brightness-[0.35] saturate-[0.55]"
        style={{ backgroundImage: `url(${bgImage})` }}
        aria-hidden="true"
      />
      <div
        className="pointer-events-none fixed inset-0 z-0 bg-gradient-to-b from-slate-950/92 via-slate-950/88 to-slate-950/95"
        aria-hidden="true"
      />

      <div className="relative z-10 flex flex-1 flex-col">
        {/* Top brand bar */}
        <header className="border-b border-slate-600/70 bg-slate-950/90 backdrop-blur-xl">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500 text-white shadow-lg shadow-cyan-500/40">
                <ShieldCheck className="h-5 w-5" />
              </span>
              <div className="leading-tight">
                <p className="text-base font-extrabold tracking-tight text-white sm:text-lg">TeleMedSecure</p>
                <p className="text-[11px] font-medium text-cyan-200">Zero-trust clinical telemedicine</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Signaling live
              </span>
              {user ? (
                <button
                  type="button"
                  onClick={() => navigate(`/${user.role.toLowerCase()}`)}
                  className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-cyan-500/30 transition hover:bg-cyan-400"
                >
                  Open dashboard
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <Link
                  to="/login"
                  className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-cyan-500/30 transition hover:bg-cyan-400"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Sign in
                </Link>
              )}
            </div>
          </div>
        </header>

        {/* Hero — brand-first, one composition */}
        <section className="relative mx-auto flex w-full max-w-7xl flex-1 flex-col justify-center px-4 pb-16 pt-16 sm:px-6 sm:pb-20 sm:pt-20 lg:px-8">
          <div className="max-w-3xl space-y-6">
            <p className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl lg:text-6xl">
              TeleMedSecure
            </p>
            <h1 className="max-w-2xl text-xl font-semibold leading-snug text-cyan-100 sm:text-2xl lg:text-3xl">
              Cryptographically secured care your clinicians can trust
            </h1>
            <p className="max-w-xl text-base leading-relaxed text-slate-200 sm:text-lg">
              End-to-end encrypted consultations, nurse-signed vitals, and verifiable e-prescriptions — readable, compliant, and built for real clinical stations.
            </p>
            <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">
              {user ? (
                <button
                  type="button"
                  onClick={() => navigate(`/${user.role.toLowerCase()}`)}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-6 py-3.5 text-sm font-bold text-white shadow-xl shadow-cyan-500/35 transition hover:bg-cyan-400"
                >
                  Go to my {user.role.toLowerCase()} dashboard
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <Link
                  to="/login"
                  id="hero-unified-login-button"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-6 py-3.5 text-sm font-bold text-white shadow-xl shadow-cyan-500/35 transition hover:bg-cyan-400"
                >
                  <KeyRound className="h-4 w-4" />
                  Access clinical portal
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              <Link
                to="/prescriptions/verify"
                id="hero-verify-rx-button"
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-400/50 bg-slate-950/70 px-6 py-3.5 text-sm font-bold text-white backdrop-blur-md transition hover:border-emerald-400/60 hover:bg-emerald-500/15"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                Verify e-prescription
              </Link>
            </div>
          </div>
        </section>

        {/* Live session strip */}
        <section className="mx-auto w-full max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
          <div className="surface-on-photo grid gap-6 rounded-2xl p-5 sm:p-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-600/70 pb-3">
                <div>
                  <p className="text-xs font-bold text-white">
                    Session #SEC-79402{' '}
                    <span className="ml-1 rounded bg-cyan-500/25 px-1.5 py-0.5 font-mono text-[10px] text-cyan-100">
                      E2EE ACTIVE
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-300">Dr. Marcus Vance, MD · Cardiology</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsEncryptedView(!isEncryptedView)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-[11px] font-bold transition ${
                    isEncryptedView
                      ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                      : 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
                  }`}
                >
                  {isEncryptedView ? (
                    <>
                      <Lock className="h-3 w-3" /> AES-GCM WIRE
                    </>
                  ) : (
                    <>
                      <Eye className="h-3 w-3" /> CLINICAL VIEW
                    </>
                  )}
                </button>
              </div>

              <div className="rounded-xl border border-slate-600/70 bg-slate-950/80 p-4">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-mono text-slate-300">
                    <Activity className="h-3.5 w-3.5 text-cyan-300" />
                    LEAD II ECG
                  </span>
                  <span className="font-mono font-bold text-emerald-300">
                    {liveBpm} <span className="text-[10px] font-normal text-slate-400">BPM</span>
                  </span>
                </div>
                <div className="flex h-14 w-full items-center overflow-hidden">
                  <svg className="h-12 w-full" viewBox="0 0 300 40" fill="none">
                    <path
                      d="M0 20 L50 20 L60 20 L65 5 L70 35 L75 10 L80 25 L85 20 L150 20 L160 20 L165 5 L170 35 L175 10 L180 25 L185 20 L250 20 L260 20 L265 5 L270 35 L275 10 L280 25 L285 20 L300 20"
                      stroke="#22d3ee"
                      strokeWidth="2.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="animate-ecg"
                    />
                  </svg>
                </div>
              </div>

              <div className="rounded-xl border border-slate-600/70 bg-slate-950/80 p-4 font-mono text-xs">
                {isEncryptedView ? (
                  <div className="space-y-1.5 break-all text-cyan-200">
                    <p className="text-slate-400">// Relays see only ciphertext</p>
                    <p>iv: &quot;9f2a71c890123b56&quot;</p>
                    <p>ciphertext: &quot;7f89b41a29c017ef8490a6c2d1487ea93f6b92c4...&quot;</p>
                    <p>tag: &quot;a4e891c39023&quot;</p>
                  </div>
                ) : (
                  <div className="space-y-2 text-slate-100">
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-400">Patient</span>
                      <span className="font-semibold text-white">Eleanor Vance (42)</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-400">Diagnosis</span>
                      <span className="font-semibold text-emerald-300">Sinus bradycardia (resolved)</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-400">BP / SpO₂</span>
                      <span className="font-semibold text-cyan-200">120/78 · 99%</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 content-start lg:col-span-5">
              {[
                { label: 'E2E video', value: 'P-256 ECDH', tone: 'text-cyan-300' },
                { label: 'Signed Rx', value: 'Ed25519', tone: 'text-emerald-300' },
                { label: 'Audit chain', value: 'SHA-256', tone: 'text-amber-300' },
                { label: 'Privacy', value: 'GDPR Art. 17', tone: 'text-sky-300' },
              ].map((item) => (
                <div key={item.label} className="rounded-xl border border-slate-600/70 bg-slate-950/75 p-4">
                  <p className={`text-lg font-extrabold ${item.tone}`}>{item.value}</p>
                  <p className="mt-1 text-xs text-slate-300">{item.label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Architecture */}
        <section id="architecture" className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="mb-8 max-w-2xl">
            <p className="mb-2 inline-flex items-center gap-2 rounded-full border border-cyan-400/40 bg-cyan-500/15 px-3 py-1 text-xs font-bold uppercase tracking-wider text-cyan-100">
              <Cpu className="h-3.5 w-3.5" />
              Protocol pipeline
            </p>
            <h2 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              How clinical data stays protected
            </h2>
            <p className="mt-2 text-sm text-slate-200 sm:text-base">
              Step through each cryptographic layer — keys, media cipher, signed prescriptions, and audit anchors.
            </p>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {archSteps.map((step, idx) => {
              const Icon = step.icon;
              const selected = activeArchStep === idx;
              return (
                <button
                  key={step.title}
                  type="button"
                  onClick={() => setActiveArchStep(idx)}
                  className={`rounded-2xl border p-4 text-left transition ${
                    selected ? step.selected : 'surface-on-photo text-slate-300 hover:border-slate-400/70 hover:text-white'
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className={`font-mono text-[10px] font-bold uppercase ${selected ? step.color : 'text-slate-400'}`}>
                      Layer 0{idx + 1}
                    </span>
                    <Icon className={`h-4 w-4 ${selected ? step.color : 'text-slate-400'}`} />
                  </div>
                  <p className={`truncate text-sm font-bold ${selected ? 'text-white' : 'text-slate-100'}`}>{step.title}</p>
                  <p className="mt-0.5 truncate text-[11px] text-slate-300">{step.subtitle}</p>
                </button>
              );
            })}
          </div>

          <div className="surface-on-photo rounded-2xl p-6 sm:p-8">
            <div className="grid items-start gap-8 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <p className="inline-flex rounded-full border border-slate-500 bg-slate-900 px-3 py-1 font-mono text-[11px] font-bold uppercase text-cyan-200">
                  {activeArch.badge}
                </p>
                <h3 className="text-xl font-extrabold text-white sm:text-2xl">{activeArch.title}</h3>
                <p className="text-sm leading-relaxed text-slate-200">{activeArch.description}</p>
                <div className="rounded-xl border border-slate-600/80 bg-slate-950/80 p-3.5 font-mono text-xs">
                  <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase text-slate-400">
                    <span>Sample payload</span>
                    <button
                      type="button"
                      onClick={() => copySamplePayload(activeArch.samplePayload)}
                      className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200"
                    >
                      {copiedKey ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                      {copiedKey ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <p className="break-all text-cyan-200">{activeArch.samplePayload}</p>
                </div>
              </div>
              <div className="space-y-3 rounded-2xl border border-slate-600/80 bg-slate-950/85 p-5 font-mono text-xs lg:col-span-5">
                <div className="flex items-center justify-between border-b border-slate-700 pb-2">
                  <span className={`inline-flex items-center gap-1.5 font-bold ${activeArch.color}`}>
                    <span className="h-2 w-2 rounded-full bg-current" />
                    CRYPTO_SPEC
                  </span>
                  <span className="text-[10px] text-slate-400">RFC · FIPS</span>
                </div>
                {activeArch.specs.map((spec) => (
                  <div key={spec.label} className="flex items-center justify-between gap-3 text-[11px]">
                    <span className="text-slate-400">{spec.label}</span>
                    <span className="text-right font-semibold text-white">{spec.val}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Role matrix */}
        <section className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="mb-8 max-w-2xl">
            <p className="mb-2 inline-flex items-center gap-2 rounded-full border border-sky-400/40 bg-sky-500/15 px-3 py-1 text-xs font-bold uppercase tracking-wider text-sky-100">
              <Lock className="h-3.5 w-3.5" />
              Role-based stations
            </p>
            <h2 className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              Built for specialized clinical workflows
            </h2>
            <p className="mt-2 text-sm text-slate-200">
              Every role opens a dedicated workstation with clear accents that stay readable on photo backgrounds.
            </p>
          </div>

          <div className="surface-on-photo mb-5 flex flex-wrap justify-center gap-2 rounded-2xl p-2">
            {ROLE_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeRoleView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveRoleView(tab.id)}
                  className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-bold transition ${
                    active ? ROLE_ACTIVE[tab.accent] : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="surface-on-photo rounded-2xl p-6 sm:p-8">
            <div className="grid items-start gap-8 lg:grid-cols-2">
              <div className="space-y-4">
                <h3 className="text-xl font-extrabold text-white">{activeRole.title}</h3>
                <p className="text-sm leading-relaxed text-slate-200">{activeRole.body}</p>
                <ul className="space-y-2.5 pt-1 text-sm text-slate-100">
                  {activeRole.points.map((point) => (
                    <li key={point} className="flex items-start gap-2.5">
                      <CheckCircle2 className={`mt-0.5 h-4 w-4 shrink-0 ${activeRole.accent}`} />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="space-y-3 rounded-2xl border border-slate-600/80 bg-slate-950/85 p-5 font-mono text-xs">
                <div className={`flex justify-between border-b border-slate-700 pb-2 font-bold ${activeRole.panel}`}>
                  <span>{activeRoleView}_CAPABILITIES</span>
                  <span className="text-[10px] font-normal text-slate-400">RBAC</span>
                </div>
                <div className="space-y-2 text-[11px] text-slate-300">
                  <div className="flex justify-between gap-3">
                    <span>Access path</span>
                    <span className="text-white">Unified login hub</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Video privacy</span>
                    <span className="text-cyan-200">WebRTC E2EE</span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span>Audit</span>
                    <span className="text-emerald-300">Merkle-anchored</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-8 flex flex-col items-center justify-between gap-4 border-t border-slate-700/80 pt-6 sm:flex-row">
              <p className="text-center text-xs text-slate-300 sm:text-left">
                Staff and patients enter through one authentication gateway with role-colored stations.
              </p>
              <Link
                to="/login"
                className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-slate-500 bg-slate-900 px-5 py-2.5 text-xs font-bold text-white transition hover:border-cyan-400/60 hover:bg-cyan-500/15"
              >
                <KeyRound className="h-3.5 w-3.5 text-cyan-300" />
                Open access hub
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </section>

        {/* Verifier */}
        <section className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="surface-on-photo rounded-2xl p-6 sm:p-8">
            <p className="mb-2 inline-flex items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-100">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Public verification
            </p>
            <h3 className="text-xl font-extrabold text-white sm:text-2xl">Instant prescription & audit verifier</h3>
            <p className="mt-2 max-w-2xl text-sm text-slate-200">
              Pharmacies, patients, and inspectors can verify Ed25519 signatures or Merkle hashes without signing in.
            </p>
            <form onSubmit={handleQuickVerify} className="mt-5 flex flex-col gap-3 sm:flex-row">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={verifyRxId}
                  onChange={(e) => setVerifyRxId(e.target.value)}
                  placeholder="Enter prescription ID or forensic hash…"
                  className="w-full rounded-xl border border-slate-500 bg-slate-950 px-10 py-3 font-mono text-xs text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-500/30 transition hover:bg-emerald-400"
              >
                Verify signature
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </div>
        </section>

        {/* Pillars */}
        <section className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <h2 className="mb-2 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">Security pillars</h2>
          <p className="mb-8 max-w-2xl text-sm text-slate-200">
            Clear accent colors for each control plane — designed to stay visible on station photo backgrounds.
          </p>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: Video,
                title: 'E2EE video consults',
                body: 'WebRTC insertable streams with ECDH P-256. Frames encrypt before they leave the browser.',
                tone: 'border-cyan-400/45 text-cyan-300',
              },
              {
                icon: FileText,
                title: 'Ed25519 e-prescriptions',
                body: 'Canonical JSON signed with Ed25519. Stops fraud, tampering, and unauthorized dispensing.',
                tone: 'border-emerald-400/45 text-emerald-300',
              },
              {
                icon: Blocks,
                title: 'Merkle audit trail',
                body: 'SHA-256 linked events with root anchoring for immediate detection of log changes.',
                tone: 'border-amber-400/45 text-amber-300',
              },
              {
                icon: ShieldAlert,
                title: 'Rules engine',
                body: 'Continuous HIPAA and GDPR detectors for access velocity and privileged operations.',
                tone: 'border-sky-400/45 text-sky-300',
              },
            ].map((pillar) => {
              const Icon = pillar.icon;
              return (
                <div key={pillar.title} className={`surface-on-photo space-y-3 rounded-2xl border p-5 ${pillar.tone.split(' ')[0]}`}>
                  <div className={`flex h-10 w-10 items-center justify-center rounded-xl border bg-slate-950/80 ${pillar.tone}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <h4 className="text-base font-bold text-white">{pillar.title}</h4>
                  <p className="text-xs leading-relaxed text-slate-200">{pillar.body}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* FAQ */}
        <section className="mx-auto w-full max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
          <h2 className="mb-2 text-center text-2xl font-extrabold text-white">Frequently asked questions</h2>
          <p className="mb-8 text-center text-sm text-slate-300">Security, verification, and clinical provisioning.</p>
          <div className="space-y-3">
            {faqItems.map((item, idx) => {
              const open = activeFaq === idx;
              return (
                <div key={item.question} className="surface-on-photo overflow-hidden rounded-2xl">
                  <button
                    type="button"
                    onClick={() => setActiveFaq(open ? null : idx)}
                    className="flex w-full items-center justify-between gap-3 p-5 text-left text-sm font-bold text-white transition hover:text-cyan-200"
                  >
                    <span>{item.question}</span>
                    <ChevronDown className={`h-4 w-4 shrink-0 text-cyan-300 transition ${open ? 'rotate-180' : ''}`} />
                  </button>
                  {open && (
                    <div className="border-t border-slate-700/80 px-5 pb-5 pt-3 text-xs leading-relaxed text-slate-200">
                      {item.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <footer className="mt-auto border-t border-slate-700/80 bg-slate-950/95 px-4 py-10 text-xs text-slate-400 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-6 md:flex-row">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-500 text-white">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <span className="text-sm font-bold text-white">TeleMedSecure</span>
                <p className="text-[10px] text-slate-400">Zero-knowledge telemedicine architecture</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-4 text-[11px] text-slate-300">
              <span>HIPAA §164.312</span>
              <span>·</span>
              <span>DEA EPCS</span>
              <span>·</span>
              <span>GDPR 2016/679</span>
              <span>·</span>
              <span>HITECH</span>
            </div>
            <p className="text-[11px] text-slate-500">&copy; 2026 TeleMedSecure. All rights reserved.</p>
          </div>
        </footer>
      </div>
    </div>
  );
}
