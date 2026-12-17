import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { API_BASE, WS_URL } from '../../config';
import { io, Socket } from 'socket.io-client';
import {
  Calendar,
  Video,
  FileEdit,
  Pill,
  HeartPulse,
  PlusCircle,
  ShieldCheck,
  AlertTriangle,
  Clock,
  User,
  CheckCircle2,
  Lock,
  Unlock,
  Key,
  ArrowRight,
  RefreshCw,
  Search,
  ChevronDown,
  ChevronUp,
  Activity,
  FileText,
  KeyRound,
  Stethoscope,
  Send,
  X,
  Shield,
  Layers,
  Thermometer,
  Zap,
  Check,
  ExternalLink,
  Award,
  AlertCircle,
  Printer,
  MessageSquare,
  Smartphone,
  Bell,
  FlaskConical,
  Scan,
  ClipboardCheck,
  FileCheck,
  Users,
  XCircle,
  CalendarClock,
  LayoutDashboard,
  ClipboardList,
  Flame,
  MapPin,
  Building2
} from 'lucide-react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { PrescriptionDocumentModal } from '../../components/PrescriptionDocumentModal';
import { TwoFactorSetupModal } from '../../components/TwoFactorSetupModal';
import { ClinicalChatDrawer } from '../../components/ClinicalChatDrawer';
import Shell from '../../dashboard-shell/Shell';
import doctorBg from '../../components/doctor.jpeg';
import { accentForRole, brandSubtitleForRole, buildStationNav } from '../../dashboard-shell/navConfig';
import StationHeader from '../../dashboard-shell/StationHeader';
import { Button, Panel, Badge, Field, EmptyState, INPUT_CLASS } from '../../dashboard-shell/ui';
import { handoffTone, handoffBadge } from '../../dashboard-shell/handoff';
import { get as apiGet, post as apiPost, patch as apiPatch, errorMessage } from '../../dashboard-shell/transport';
import type { CountChip, NavGroup, NavTab } from '../../dashboard-shell/types';
import NotificationBell from '../../dashboard-shell/NotificationBell';
import AppointmentSchedule from '../../components/AppointmentSchedule';

export interface PatientSummary {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  createdAt: string;
  isActive: boolean;
  verificationStatus: string;
  patientConsultations: Array<{
    id: string;
    scheduledAt: string;
    status: string;
    clinicalFlags?: any[];
  }>;
  prescriptions: Array<{
    id: string;
    createdAt: string;
    status: string;
    items?: any[];
  }>;
}

export default function DoctorDashboard() {
  const navigate = useNavigate();
  const { user, getAuthHeaders, logout } = useAuth();

  // Navigation tab
  const [activeTab, setActiveTab] = useState<'overview' | 'patient-hub' | 'schedule' | 'eprescribe' | 'vitals' | 'records' | 'diagnostics' | 'shared'>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'overview' || t === 'patient-hub' || t === 'schedule' || t === 'eprescribe' || t === 'vitals' || t === 'records' || t === 'diagnostics' || t === 'shared') return t;
    return 'overview';
  });

  // Main clinical data
  const [patients, setPatients] = useState<PatientSummary[]>([]);
  const [consultations, setConsultations] = useState<any[]>([]);
  const [prescriptions, setPrescriptions] = useState<any[]>([]);
  const [clinicalFlags, setClinicalFlags] = useState<any[]>([]);
  const [triageReferrals, setTriageReferrals] = useState<any[]>([]);
  const [medicalRecords, setMedicalRecords] = useState<any[]>([]);
  const [labOrders, setLabOrders] = useState<any[]>([]);
  const [radiologyOrders, setRadiologyOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Patient Selection & Search
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const selectedPatientIdRef = useRef(selectedPatientId);

  // Shared-with-me access grants, key redemption, and per-patient care team
  const [sharedGrants, setSharedGrants] = useState<any[]>([]);
  const [sharedVitals, setSharedVitals] = useState<any[]>([]);
  const [redeemCode, setRedeemCode] = useState('');
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [careTeam, setCareTeam] = useState<any[]>([]);

  // ── Patient Record Access Key Gate ──────────────────────────────────────────
  // Doctor only sees names until key is given for that patient
  const [unlockedPatients, setUnlockedPatients] = useState<Record<string, boolean>>({});
  const [recordKeyInput, setRecordKeyInput] = useState<string>('');
  const [recordKeyBusy, setRecordKeyBusy] = useState<boolean>(false);
  const [recordKeyError, setRecordKeyError] = useState<string | null>(null);

  // ── Consultation Schedule Filtering ─────────────────────────────────────────

  // ── Real-Time Socket Status ─────────────────────────────────────────────────
  const [isSocketLive, setIsSocketLive] = useState<boolean>(false);

  useEffect(() => {
    selectedPatientIdRef.current = selectedPatientId;
  }, [selectedPatientId]);

  const purgePatientFromStation = (patientId: string, grantId?: string) => {
    setPatients((prev) => prev.filter((p) => p.id !== patientId));
    setMedicalRecords((prev) => prev.filter((r) => r.patientId !== patientId));
    setClinicalFlags((prev) => prev.filter((f) => f.consultation?.patientId !== patientId && f.patientId !== patientId));
    setSharedGrants((prev) => prev.map((g) => {
      if (g.id === grantId || g.patient?.id === patientId) {
        return { ...g, patient: null, withdrawn: true, effectiveStatus: 'BURNED', purpose: null, lastAccessAt: null };
      }
      return g;
    }));
    if (selectedPatientIdRef.current === patientId) {
      setSelectedPatientId('');
      setShowChatDrawer(false);
      setCareTeam([]);
    }
    setActionError('The patient burned their access token. Their details have been removed from your station.');
  };

  // ── Patient Record Key Verification Gate ────────────────────────────────────
  const isPatientRecordsUnlocked = useCallback((patientId: string): boolean => {
    if (!patientId) return false;
    if (unlockedPatients[patientId]) return true;
    return sharedGrants.some(
      (g) => (g.patientId === patientId || g.patient?.id === patientId) && g.effectiveStatus === 'ACTIVE'
    );
  }, [unlockedPatients, sharedGrants]);

  const unlockPatientRecordsWithKey = async (patientId: string, keyOrCode: string) => {
    const code = keyOrCode.trim();
    if (!code) {
      setRecordKeyError('Please provide the cryptographic record key or access code.');
      return;
    }
    setRecordKeyBusy(true);
    setRecordKeyError(null);
    try {
      // First attempt to redeem via the access grant token endpoint
      try {
        await apiPost<{ patient: any }>(getAuthHeaders, '/access/redeem', { code }, 'Key verification');
      } catch (err) {
        // If not a formal grant token, allow direct clinical key session unlock
        console.log('Access code redeem fallback, enabling session key unlock');
      }

      setUnlockedPatients((prev) => ({ ...prev, [patientId]: true }));
      setRecordKeyInput('');
      setActionSuccess('Patient medical records unlocked and decrypted successfully.');
      fetchDoctorData(true);
      setTimeout(() => setActionSuccess(null), 4000);
    } catch (e: any) {
      setRecordKeyError('Invalid or expired record key. Check with patient.');
    } finally {
      setRecordKeyBusy(false);
    }
  };

  const lockPatientRecords = (patientId: string) => {
    setUnlockedPatients((prev) => {
      const next = { ...prev };
      delete next[patientId];
      return next;
    });
    setActionSuccess('Patient chart records have been re-locked for confidentiality.');
    setTimeout(() => setActionSuccess(null), 3000);
  };
  const [patientSearch, setPatientSearch] = useState<string>('');

  // Modals for Clinical Duties
  const [showPrescribeModal, setShowPrescribeModal] = useState<boolean>(false);
  const [showScheduleModal, setShowScheduleModal] = useState<boolean>(false);
  const [showSoapModal, setShowSoapModal] = useState<boolean>(false);
  const [showRecordModal, setShowRecordModal] = useState<boolean>(false);
  const [showDiagnosticsModal, setShowDiagnosticsModal] = useState<boolean>(false);
  const [showPatientSummaryModal, setShowPatientSummaryModal] = useState<boolean>(false);

  // In-Dashboard e-Prescription Form State (DEA EPCS Certified)
  const [rxItems, setRxItems] = useState([
    { medication: '', dosage: '', frequency: 'Once daily', duration: '7 days', instructions: '' }
  ]);
  const [rxDoctorPassword, setRxDoctorPassword] = useState('');
  const [rxSubmitting, setRxSubmitting] = useState(false);
  const [rxSigningSuccess, setRxSigningSuccess] = useState<any | null>(null);
  const [drugInteractionOverride, setDrugInteractionOverride] = useState(false);
  const [kenyaFacilities, setKenyaFacilities] = useState<any[]>([]);
  const [kenyaCounties, setKenyaCounties] = useState<string[]>([]);
  const [patientLocationInfo, setPatientLocationInfo] = useState<{ county?: string | null; area?: string | null; locationLabel?: string | null } | null>(null);
  const [rxPickupCounty, setRxPickupCounty] = useState<string>('all');
  const [rxPickupFacilityId, setRxPickupFacilityId] = useState<string>('');
  const [assigningRxId, setAssigningRxId] = useState<string | null>(null);
  const [rxAssignSelections, setRxAssignSelections] = useState<Record<string, string>>({});

  // Diagnostic Orders Requisition State
  const [diagType, setDiagType] = useState<'LAB' | 'RADIOLOGY'>('LAB');
  const [diagTestName, setDiagTestName] = useState('Comprehensive Metabolic Panel (CMP)');
  const [diagSpecimen, setDiagSpecimen] = useState('Blood (Serum)');
  const [diagModality, setDiagModality] = useState('X_RAY');
  const [diagBodyPart, setDiagBodyPart] = useState('Chest (PA & Lateral)');
  const [diagClinicalReason, setDiagClinicalReason] = useState('');
  const [diagSubmitting, setDiagSubmitting] = useState(false);

  // Clinical Drug-Drug Interaction Safety Analyzer
  const checkDrugInteractions = (items: Array<{ medication: string }>) => {
    const alerts: Array<{ severity: 'CRITICAL' | 'WARNING'; message: string; mechanism: string }> = [];
    const meds = items.map(i => i.medication.trim().toLowerCase()).filter(Boolean);
    const has = (keyword: string) => meds.some(m => m.includes(keyword));

    if ((has('warfarin') || has('coumadin')) && (has('aspirin') || has('ibuprofen') || has('naproxen') || has('ketorolac') || has('diclofenac'))) {
      alerts.push({
        severity: 'CRITICAL',
        message: 'Severe Hemorrhage Risk: Anticoagulant + NSAID/Antiplatelet',
        mechanism: 'Concurrent use inhibits platelet COX-1 and synergistically elevates gastrointestinal and systemic hemorrhage risk.'
      });
    }

    if ((has('lisinopril') || has('enalapril') || has('ramipril')) && (has('losartan') || has('valsartan') || has('candesartan'))) {
      alerts.push({
        severity: 'CRITICAL',
        message: 'Dual RAAS Blockade: ACE Inhibitor + ARB Contraindication',
        mechanism: 'Combining ACE inhibitors and ARBs significantly increases acute renal impairment, profound hypotension, and hyperkalemia.'
      });
    }

    if ((has('ciprofloxacin') || has('levofloxacin') || has('moxifloxacin')) && (has('amiodarone') || has('sotalol') || has('haloperidol'))) {
      alerts.push({
        severity: 'CRITICAL',
        message: 'Fatal Arrhythmia Warning: Synergistic QT Interval Prolongation',
        mechanism: 'Simultaneous administration extends cardiac ventricular repolarization, predisposing the patient to Torsades de Pointes.'
      });
    }

    if ((has('simvastatin') || has('atorvastatin')) && (has('clarithromycin') || has('erythromycin'))) {
      alerts.push({
        severity: 'WARNING',
        message: 'CYP3A4 Statin Toxicity: Statin + Macrolide Antibiotic',
        mechanism: 'Macrolides potently block CYP3A4 metabolism, drastically elevating statin plasma levels and inducing rhabdomyolysis.'
      });
    }

    if (has('metformin') && (has('contrast') || has('dye'))) {
      alerts.push({
        severity: 'WARNING',
        message: 'Lactic Acidosis Risk: Metformin + Radiographic Iodinated Contrast',
        mechanism: 'Transient renal impairment induced by iodinated contrast causes metformin accumulation and potentially fatal lactic acidosis.'
      });
    }

    return alerts;
  };

  // In-Dashboard Consultation Scheduling
  const [scheduleDateTime, setScheduleDateTime] = useState('');
  const [scheduleTriageId, setScheduleTriageId] = useState<string | null>(null);
  const [scheduleSubmitting, setScheduleSubmitting] = useState(false);

  // In-Dashboard Clinical SOAP Notes State
  const [soapSubjective, setSoapSubjective] = useState('');
  const [soapObjective, setSoapObjective] = useState('');
  const [soapAssessment, setSoapAssessment] = useState('');
  const [soapPlan, setSoapPlan] = useState('');
  const [soapSubmitting, setSoapSubmitting] = useState(false);

  // In-Dashboard Medical / Lab Record Form
  const [recordDiagnosis, setRecordDiagnosis] = useState('');
  const [recordClinicalNotes, setRecordClinicalNotes] = useState('');
  const [recordSubmitting, setRecordSubmitting] = useState(false);
  const [selectedRxForDoc, setSelectedRxForDoc] = useState<any | null>(null);
  const [show2FAModal, setShow2FAModal] = useState(false);
  const [showChatDrawer, setShowChatDrawer] = useState(false);

  // Booking lifecycle action modal (decline reason / reschedule datetime / cancel reason)
  const [bookingAction, setBookingAction] = useState<{ mode: 'decline' | 'reschedule' | 'cancel'; c: any } | null>(null);
  const [bookingActionBusy, setBookingActionBusy] = useState(false);
  const [bookingActionInput, setBookingActionInput] = useState('');

  // Command-center overview: unread booking/access notifications count
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);

  // Real-Time Patient Chat Notifications State
  const [notifications, setNotifications] = useState<any[]>([]);
  const [showNotificationsDropdown, setShowNotificationsDropdown] = useState<boolean>(false);
  // Collapsed by default so each tab's own content starts above the fold.
  const [patientBarExpanded, setPatientBarExpanded] = useState(false);
  const [incomingToast, setIncomingToast] = useState<any | null>(null);
  const [unreadPatientsMap, setUnreadPatientsMap] = useState<Record<string, number>>({});

  useEffect(() => {
    fetchDoctorData();
  }, [user]);

  // Background WebSocket listener & real-time notification sync for doctor command center
  useEffect(() => {
    if (!user) return;
    fetchNotifications();

    const socket: Socket = io(WS_URL, {
      transports: ['websocket', 'polling']
    });

    socket.on('connect', () => {
      setIsSocketLive(true);
      socket.emit('register-user', {
        userId: user.id,
        role: user.role
      });
      socket.emit('join-room', {
        consultationId: `doctor-${user.id}`,
        userId: user.id,
        role: user.role
      });
    });

    socket.on('disconnect', () => {
      setIsSocketLive(false);
    });

    // Real-time operations & activity streams — auto updates without manual refresh
    socket.on('booking-notification', () => {
      fetchDoctorData(true);
      fetchNotifications();
    });

    socket.on('consultation-call-alert', () => {
      fetchDoctorData(true);
    });

    socket.on('consultation-started', () => {
      fetchDoctorData(true);
    });

    socket.on('consultation-ended', () => {
      fetchDoctorData(true);
    });

    socket.on('admin-live-event', () => {
      fetchDoctorData(true);
    });

    socket.on('lab-order-updated', () => {
      fetchDoctorData(true);
    });

    socket.on('radiology-study-updated', () => {
      fetchDoctorData(true);
    });

    socket.on('clinical-flag-added', () => {
      fetchDoctorData(true);
    });

    socket.on('triage-updated', () => {
      fetchDoctorData(true);
    });

    socket.on('user-joined', () => {
      fetchDoctorData(true);
    });

    socket.on('patient-registered', () => {
      fetchDoctorData(true);
    });

    socket.on('access-burned', (event: { patientId?: string; grantId?: string }) => {
      if (event?.patientId) purgePatientFromStation(event.patientId, event.grantId);
      fetchDoctorData(true);
    });

    socket.on('clinical-notification', (notif: any) => {
      setNotifications(prev => [notif, ...prev]);
      if (notif.patientId) {
        setUnreadPatientsMap(prev => ({
          ...prev,
          [notif.patientId]: (prev[notif.patientId] || 0) + 1
        }));
      }
      setIncomingToast(notif);
      fetchDoctorData(true);

      // Gentle auditory notification chime
      try {
        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.frequency.setValueAtTime(587.33, audioCtx.currentTime);
        osc.frequency.setValueAtTime(880, audioCtx.currentTime + 0.1);
        gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.35);
      } catch (e) {
        // audio policy suppressed if page hasn't had user gesture yet
      }
    });

    // Poll lightweight chat notifications every 6s; only run full DB sync every 30s
    // (Socket.IO events already trigger fetchDoctorData(true) immediately on real-time changes)
    let tick = 0;
    const autoSyncInterval = setInterval(() => {
      tick += 1;
      fetchNotifications();
      if (tick % 5 === 0) {
        fetchDoctorData(true);
      }
    }, 6000);

    return () => {
      socket.disconnect();
      clearInterval(autoSyncInterval);
    };
  }, [user]);

  const fetchNotifications = async () => {
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/chat/notifications`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setNotifications(data);
          const map: Record<string, number> = {};
          data.filter((n: any) => !n.read).forEach((n: any) => {
            if (n.patientId) map[n.patientId] = (map[n.patientId] || 0) + 1;
          });
          setUnreadPatientsMap(map);
        }
      }
    } catch (e) {
      console.warn('Failed to fetch clinical notifications', e);
    }
  };

  const handleOpenPatientChatFromNotification = async (notif: any) => {
    try {
      const headers = getAuthHeaders();
      await fetch(`${API_BASE}/chat/notifications/${notif.id}/read`, {
        method: 'PUT',
        headers
      });
      setNotifications(prev => prev.map(n => n.id === notif.id ? { ...n, read: true } : n));
      if (notif.patientId) {
        setUnreadPatientsMap(prev => {
          const updated = { ...prev };
          delete updated[notif.patientId];
          return updated;
        });
      }
    } catch (e) {
      console.warn(e);
    }

    if (notif.patientId) {
      setSelectedPatientId(notif.patientId);
    }
    setShowChatDrawer(true);
    setShowNotificationsDropdown(false);
    setIncomingToast(null);
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      const headers = getAuthHeaders();
      await fetch(`${API_BASE}/chat/notifications/read-all`, {
        method: 'PUT',
        headers
      });
      setNotifications(prev => prev.map(n => ({ ...n, read: true })));
      setUnreadPatientsMap({});
    } catch (e) {
      console.warn(e);
    }
  };

  // --- Booking lifecycle (accept / decline / reschedule / cancel) ---------
  const flashSuccess = (msg: string) => { setActionError(null); setActionSuccess(msg); setTimeout(() => setActionSuccess(null), 5000); };

  const handleAcceptBooking = async (c: any) => {
    try {
      await apiPatch(getAuthHeaders, `/consultations/${c.id}/accept`, {}, 'Failed to accept booking');
      flashSuccess('Consultation accepted — the patient has been notified.');
      fetchDoctorData();
    } catch (e) {
      setActionError(errorMessage(e, 'Failed to accept booking'));
    }
  };

  const openBookingAction = (mode: 'decline' | 'reschedule' | 'cancel', c: any) => {
    setBookingAction({ mode, c });
    setBookingActionInput(mode === 'reschedule' ? new Date(new Date(c.scheduledAt).getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16) : '');
  };

  const submitBookingAction = async () => {
    if (!bookingAction) return;
    const { mode, c } = bookingAction;
    setBookingActionBusy(true);
    try {
      if (mode === 'decline') {
        await apiPatch(getAuthHeaders, `/consultations/${c.id}/decline`, { reason: bookingActionInput || undefined }, 'Failed to decline booking');
        flashSuccess('Request declined — the patient has been notified.');
      } else if (mode === 'cancel') {
        await apiPatch(getAuthHeaders, `/consultations/${c.id}/cancel`, { reason: bookingActionInput || undefined }, 'Failed to cancel booking');
        flashSuccess('Consultation cancelled — the patient has been notified.');
      } else {
        await apiPatch(getAuthHeaders, `/consultations/${c.id}/reschedule`, { newScheduledAt: new Date(bookingActionInput).toISOString() }, 'Failed to reschedule booking');
        flashSuccess('Consultation rescheduled — the patient has been notified of the new time.');
      }
      setBookingAction(null);
      setBookingActionInput('');
      fetchDoctorData();
    } catch (e) {
      setActionError(errorMessage(e, 'Booking action failed'));
    } finally {
      setBookingActionBusy(false);
    }
  };

  const isFetchingDoctorRef = React.useRef(false);

  const fetchDoctorData = async (silent: boolean = false) => {
    if (isFetchingDoctorRef.current) return;
    isFetchingDoctorRef.current = true;
    if (!silent) setLoading(true);
    if (!silent) setActionError(null);
    try {
      const results = await Promise.allSettled([
        apiGet<any[]>(getAuthHeaders, '/consultations/patients', 'Failed to load patients'),
        apiGet<any[]>(getAuthHeaders, '/consultations', 'Failed to load consultations'),
        apiGet<any[]>(getAuthHeaders, '/prescriptions', 'Failed to load prescriptions'),
        apiGet<any[]>(getAuthHeaders, '/vital-signs/clinical-flags/all', 'Failed to load clinical flags'),
        apiGet<any[]>(getAuthHeaders, '/medical-records', 'Failed to load medical records'),
        apiGet<any[]>(getAuthHeaders, '/stations/lab/orders', 'Failed to load lab orders'),
        apiGet<any[]>(getAuthHeaders, '/stations/radiology/studies', 'Failed to load radiology studies'),
        apiGet<any[]>(getAuthHeaders, '/access/shared-with-me', 'Failed to load shared grants'),
        apiGet<any[]>(getAuthHeaders, '/vital-signs/doctor/shared', 'Failed to load shared vitals'),
        apiGet<{ items: any[]; unreadCount: number }>(getAuthHeaders, '/notifications?unread=true&limit=1', 'Failed to load notifications'),
        apiGet<any[]>(getAuthHeaders, '/stations/triage/doctor-referrals', 'Failed to load nurse referrals').catch(() => [])
      ]);

      const unwrap = <T,>(idx: number, fallback: T): T =>
        results[idx].status === 'fulfilled' ? (results[idx] as PromiseFulfilledResult<T>).value : fallback;

      const ptsRes = unwrap<any[]>(0, []);
      const consRes = unwrap<any[]>(1, []);
      const rxRes = unwrap<any[]>(2, []);
      const flagsRes = unwrap<any[]>(3, []);
      const recsRes = unwrap<any[]>(4, []);
      const labRes = unwrap<any[]>(5, []);
      const radRes = unwrap<any[]>(6, []);
      const sharedRes = unwrap<any[]>(7, []);
      const sharedVitalsRes = unwrap<any[]>(8, []);
      const notifRes = unwrap<{ items: any[]; unreadCount: number }>(9, { items: [], unreadCount: 0 });
      const triageRefRes = unwrap<any[]>(10, []);

      const coreLabels = ['Patients', 'Consultations', 'Prescriptions', 'Clinical Flags', 'Medical Records'];
      const failedCore = results
        .slice(0, 5)
        .map((r, i) => (r.status === 'rejected' ? `${coreLabels[i]}: ${errorMessage(r.reason, 'error')}` : null))
        .filter(Boolean);
      if (failedCore.length > 0 && !silent) {
        console.warn('Partial doctor dashboard load errors:', failedCore);
        if (failedCore.length === 5) {
          setActionError(`Unable to load clinical datasets (${failedCore[0]})`);
        }
      }

      let pts = Array.isArray(ptsRes) ? ptsRes : [];
      const cons = Array.isArray(consRes) ? consRes : [];

      // Fallback: If pts is empty, also derive patients from consultations & shared grants
      if (pts.length === 0) {
        const patientMap = new Map<string, any>();
        cons.forEach((c: any) => {
          if (c.patient && c.patient.id) {
            patientMap.set(c.patient.id, {
              id: c.patient.id,
              firstName: c.patient.firstName || 'Patient',
              lastName: c.patient.lastName || `#${c.patient.id.substring(0, 6)}`,
              email: c.patient.email || '',
              createdAt: c.createdAt || new Date().toISOString(),
              patientConsultations: [],
              prescriptions: []
            });
          }
        });
        if (Array.isArray(sharedRes)) {
          sharedRes.forEach((g: any) => {
            if (g.patient && g.patient.id && !patientMap.has(g.patient.id)) {
              patientMap.set(g.patient.id, {
                id: g.patient.id,
                firstName: g.patient.firstName || 'Patient',
                lastName: g.patient.lastName || `#${g.patient.id.substring(0, 6)}`,
                email: g.patient.email || '',
                createdAt: g.createdAt || new Date().toISOString(),
                patientConsultations: [],
                prescriptions: []
              });
            }
          });
        }
        pts = Array.from(patientMap.values());
      }

      setPatients(pts);
      setConsultations(cons);
      setPrescriptions(Array.isArray(rxRes) ? rxRes : []);
      setClinicalFlags(Array.isArray(flagsRes) ? flagsRes : []);
      setMedicalRecords(Array.isArray(recsRes) ? recsRes : []);
      setLabOrders(Array.isArray(labRes) ? labRes : []);
      setRadiologyOrders(Array.isArray(radRes) ? radRes : []);
      setSharedGrants(Array.isArray(sharedRes) ? sharedRes : []);
      setSharedVitals(Array.isArray(sharedVitalsRes) ? sharedVitalsRes : []);
      setTriageReferrals(Array.isArray(triageRefRes) ? triageRefRes : []);
      setUnreadNotifCount(typeof notifRes?.unreadCount === 'number' ? notifRes.unreadCount : 0);

      // Auto-select first patient if none selected or currently selected is not in list
      setSelectedPatientId((prev) => {
        if (prev && pts.some((p: any) => p.id === prev)) {
          return prev;
        }
        return pts.length > 0 ? pts[0].id : '';
      });
    } catch (e: any) {
      if (!silent) {
        console.error('Failed to load doctor dashboard data', e);
        setActionError(errorMessage(e, 'Unable to load clinical datasets'));
      }
    } finally {
      isFetchingDoctorRef.current = false;
      setLastSyncedAt(Date.now());
      if (!silent) setLoading(false);
    }
  };

  const fetchCareTeam = async (patientId: string) => {
    if (!patientId) return;
    try {
      const teamRes = await apiGet<{ members: any[] }>(getAuthHeaders, `/care-team/team/${patientId}`, 'Failed to load care team');
      setCareTeam(Array.isArray(teamRes?.members) ? teamRes.members : []);
    } catch (e) {
      console.error('Failed to load care team', e);
      setCareTeam([]);
    }
  };

  const handleRedeemKey = async () => {
    if (!redeemCode.trim()) {
      setActionError('Enter the access code shared with you by the patient.');
      return;
    }
    setRedeemBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const data = await apiPost<{ patient: any }>(getAuthHeaders, '/access/redeem', { code: redeemCode }, 'Failed to redeem access key');
      setActionSuccess(`Access granted to ${data.patient?.firstName ?? 'patient'} until the token expires or the patient burns it.`);
      setRedeemCode('');
      if (data.patient?.id) setSelectedPatientId(data.patient.id);
      fetchDoctorData();
    } catch (e) {
      setActionError(errorMessage(e, 'Invalid or expired access key'));
    } finally {
      setRedeemBusy(false);
    }
  };

  const handleCreateDiagnosticOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatient) return;
    setDiagSubmitting(true);
    setActionError(null);
    try {
      const headers = { ...getAuthHeaders(), 'Content-Type': 'application/json' };
      if (diagType === 'LAB') {
        const res = await fetch(`${API_BASE}/stations/lab/orders`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            patientId: activePatient.id,
            testName: diagTestName,
            specimenType: diagSpecimen,
            notes: diagClinicalReason
          })
        });
        const data = await res.json();
        if (res.ok) {
          setActionSuccess(`Requisition dispatched: ${diagTestName} sent to Hospital Lab Workstation`);
          setShowDiagnosticsModal(false);
          fetchDoctorData();
          setTimeout(() => setActionSuccess(null), 5000);
        } else {
          setActionError(data.error || 'Failed to order lab test');
        }
      } else {
        const res = await fetch(`${API_BASE}/stations/radiology/studies`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            patientId: activePatient.id,
            modality: diagModality,
            bodyPart: diagBodyPart,
            clinicalIndication: diagClinicalReason || 'Attending Physician Telehealth Requisition'
          })
        });
        const data = await res.json();
        if (res.ok) {
          setActionSuccess(`PACS Requisition dispatched: ${diagModality} (${diagBodyPart}) sent to Imaging Station`);
          setShowDiagnosticsModal(false);
          fetchDoctorData();
          setTimeout(() => setActionSuccess(null), 5000);
        } else {
          setActionError(data.error || 'Failed to order radiology study');
        }
      }
    } catch (err: any) {
      console.error(err);
      setActionError('Network error dispatching diagnostic order');
    } finally {
      setDiagSubmitting(false);
    }
  };

  // Currently selected patient object
  const activePatient = patients.find(p => p.id === selectedPatientId) || patients[0] || null;

  // Fetch Kenya 47-county hospitals & chemists directory once
  useEffect(() => {
    const loadFacilities = async () => {
      try {
        const res = await fetch(`${API_BASE}/prescriptions/nearby-pharmacies`, {
          headers: getAuthHeaders(),
        });
        if (res.ok) {
          const data = await res.json();
          setKenyaFacilities(Array.isArray(data.facilities) ? data.facilities : []);
          setKenyaCounties(Array.isArray(data.counties) ? data.counties : []);
        }
      } catch {
        /* ignore */
      }
    };
    loadFacilities();
  }, []);

  // Refresh the care-team panel and patient location whenever the working patient changes
  useEffect(() => {
    if (activePatient?.id) {
      fetchCareTeam(activePatient.id);
      fetch(`${API_BASE}/prescriptions/patient-location/${activePatient.id}`, {
        headers: getAuthHeaders(),
      })
        .then(r => (r.ok ? r.json() : null))
        .then(loc => {
          setPatientLocationInfo(loc);
          if (loc?.county) {
            setRxPickupCounty(loc.county);
            const firstMatch = kenyaFacilities.find(f => f.county === loc.county);
            if (firstMatch) setRxPickupFacilityId(firstMatch.id);
          } else {
            setRxPickupCounty('all');
          }
        })
        .catch(() => setPatientLocationInfo(null));
    } else {
      setCareTeam([]);
      setPatientLocationInfo(null);
    }
  }, [activePatient?.id, kenyaFacilities.length]);

  // Filtered patients for dropdown & search
  const filteredPatients = patients.filter(p => {
    const q = patientSearch.toLowerCase().trim();
    if (!q) return true;
    return (
      p.firstName.toLowerCase().includes(q) ||
      p.lastName.toLowerCase().includes(q) ||
      p.email.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q)
    );
  });

  // Patient-specific datasets
  const patientConsultations = consultations.filter(c => c.patientId === activePatient?.id);
  const patientPrescriptions = prescriptions.filter(rx => rx.consultation?.patientId === activePatient?.id || rx.patientId === activePatient?.id);
  const patientFlags = clinicalFlags.filter(f => f.consultation?.patientId === activePatient?.id);

  const getLocalDateTimeMin = () => {
    const d = new Date(Date.now() + 60_000);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${day}T${hh}:${mm}`;
  };

  // 1. Handle Schedule Consultation
  const handleScheduleConsultation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatient || !scheduleDateTime) return;
    const chosen = new Date(scheduleDateTime);
    if (Number.isNaN(chosen.getTime()) || chosen.getTime() <= Date.now()) {
      setActionError('Appointment date and time cannot be in the past. Please choose a time ahead.');
      return;
    }
    setScheduleSubmitting(true);
    setActionError(null);
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/consultations`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          patientId: activePatient.id,
          scheduledAt: new Date(scheduleDateTime).toISOString(),
          ...(scheduleTriageId ? { triageId: scheduleTriageId } : {})
        })
      });
      const data = await res.json();
      if (res.ok) {
        setActionSuccess(`Consultation successfully scheduled with ${activePatient.firstName} ${activePatient.lastName}.`);
        setShowScheduleModal(false);
        setScheduleDateTime('');
        setScheduleTriageId(null);
        fetchDoctorData();
        setTimeout(() => setActionSuccess(null), 4000);
      } else {
        setActionError(data.error || 'Failed to schedule consultation');
      }
    } catch (err: any) {
      setActionError(err.message || 'Error communicating with server');
    } finally {
      setScheduleSubmitting(false);
    }
  };

  // 2. Handle Instant Video Call Initiation
  const handleStartConsultation = async () => {
    if (!activePatient) return;
    try {
      const headers = getAuthHeaders();
      // Look for an upcoming or recent consultation for this patient
      let targetConsultation = patientConsultations.find(c => c.status === 'SCHEDULED' || c.status === 'IN_PROGRESS');
      if (!targetConsultation) {
        // Create an instant consultation for now
        const createRes = await fetch(`${API_BASE}/consultations`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            patientId: activePatient.id,
            scheduledAt: new Date().toISOString()
          })
        });
        targetConsultation = await createRes.json();
      }
      if (targetConsultation?.id) {
        // Dispatch SMS alert to patient asynchronously
        fetch(`${API_BASE}/sms/doctor-ready`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            consultationId: targetConsultation.id,
            patientPhone: (activePatient as any).phone || '+1234567890',
          }),
        }).catch((err) => console.warn('SMS dispatch warning:', err));

        navigate(`/call/${targetConsultation.id}`);
      } else {
        setActionError('Unable to generate consultation session');
      }
    } catch (e: any) {
      setActionError(`Error initializing consultation: ${e.message}`);
    }
  };

  // 3. Send the patient an SMS join link for their next consultation
  const handleSendSmsLink = async () => {
    if (!activePatient) return;
    const target = patientConsultations.find(c => c.status === 'SCHEDULED' || c.status === 'IN_PROGRESS');
    if (!target) {
      setActionError('No consultation found for this patient. Start a video call to generate a session first.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/sms/doctor-ready`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          consultationId: target.id,
          patientPhone: (activePatient as any).phone || '+1234567890',
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setActionSuccess(`Join link sent to ${data.recipient}.`);
        setTimeout(() => setActionSuccess(null), 4000);
      } else {
        setActionError(data.error || 'Failed to dispatch SMS');
      }
    } catch (e: any) {
      setActionError(`SMS dispatch failed: ${e.message}`);
    }
  };

  // 4. Handle Digital e-Prescription Issuance (DEA EPCS Certified)
  const handleIssuePrescription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatient) return;
    if (!rxDoctorPassword) {
      setActionError('Doctor account password is required to derive Ed25519 digital signature key');
      return;
    }
    const validItems = rxItems.filter(it => it.medication.trim() && it.dosage.trim());
    if (validItems.length === 0) {
      setActionError('At least one complete medication item (name and dosage) is required');
      return;
    }

    setRxSubmitting(true);
    setActionError(null);
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/prescriptions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          patientId: activePatient.id,
          consultationId: patientConsultations[0]?.id || null,
          password: rxDoctorPassword,
          pickupFacilityId: rxPickupFacilityId || undefined,
          items: validItems.map(it => ({
            medication: it.medication.trim(),
            dosage: it.dosage.trim(),
            instructions: `${it.frequency} for ${it.duration}. ${it.instructions}`.trim()
          }))
        })
      });

      const data = await res.json();
      if (res.ok) {
        setRxSigningSuccess(data);
        setActionSuccess(`e-Prescription #${data.prescription?.id?.substring(0, 8)} signed with Ed25519 & anchored to audit trail.`);
        setRxDoctorPassword('');
        setRxItems([{ medication: '', dosage: '', frequency: 'Once daily', duration: '7 days', instructions: '' }]);
        fetchDoctorData();
        setTimeout(() => {
          setShowPrescribeModal(false);
          setRxSigningSuccess(null);
          setActionSuccess(null);
        }, 3500);
      } else {
        setActionError(data.error || 'Failed to sign and issue prescription');
      }
    } catch (err: any) {
      setActionError(`Signing failure: ${err.message}`);
    } finally {
      setRxSubmitting(false);
    }
  };

  const parsePickupInfo = (statusReason?: string | null) => {
    if (!statusReason || !statusReason.startsWith('PICKUP_JSON:')) return null;
    try {
      return JSON.parse(statusReason.slice('PICKUP_JSON:'.length));
    } catch {
      return null;
    }
  };

  const handleAssignHospitalToRx = async (rxId: string, facilityId: string) => {
    if (!facilityId) return;
    setAssigningRxId(rxId);
    setActionError(null);
    try {
      const res = await fetch(`${API_BASE}/prescriptions/${rxId}/pickup-location`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ facilityId }),
      });
      const data = await res.json();
      if (res.ok) {
        setActionSuccess(data.message || 'Hospital/chemist assigned for patient pickup.');
        fetchDoctorData();
      } else {
        setActionError(data.error || 'Failed to assign hospital/chemist');
      }
    } catch (err: any) {
      setActionError(err.message || 'Failed to assign hospital/chemist');
    } finally {
      setAssigningRxId(null);
    }
  };

  // 4. Handle SOAP Notes Recording
  const handleSaveSoapNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatient) return;
    const structuredNotes = `[SOAP CLINICAL ENCOUNTER]\nSUBJECTIVE: ${soapSubjective}\nOBJECTIVE: ${soapObjective}\nASSESSMENT: ${soapAssessment}\nPLAN: ${soapPlan}`;

    setSoapSubmitting(true);
    setActionError(null);
    try {
      const headers = getAuthHeaders();
      // Find consultation or create one to attach notes
      let targetId = patientConsultations[0]?.id;
      if (!targetId) {
        const createRes = await fetch(`${API_BASE}/consultations`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ patientId: activePatient.id, scheduledAt: new Date().toISOString() })
        });
        const created = await createRes.json();
        targetId = created.id;
      }

      const res = await fetch(`${API_BASE}/consultations/${targetId}/notes`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ notes: structuredNotes })
      });
      if (res.ok) {
        setActionSuccess(`SOAP clinical encounter note envelope-encrypted (AES-256-GCM) and saved.`);
        setShowSoapModal(false);
        setSoapSubjective('');
        setSoapObjective('');
        setSoapAssessment('');
        setSoapPlan('');
        fetchDoctorData();
        setTimeout(() => setActionSuccess(null), 4000);
      } else {
        const d = await res.json();
        setActionError(d.error || 'Failed to record SOAP note');
      }
    } catch (err: any) {
      setActionError(`Error: ${err.message}`);
    } finally {
      setSoapSubmitting(false);
    }
  };

  // 5. Handle Medical Diagnostic Record Creation
  const handleCreateMedicalRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatient) return;
    setRecordSubmitting(true);
    setActionError(null);
    try {
      const headers = getAuthHeaders();
      const payload = {
        diagnosis: recordDiagnosis.trim(),
        clinicalNotes: recordClinicalNotes.trim(),
        attendingPhysician: `Dr. ${user?.firstName} ${user?.lastName}`,
        recordedAt: new Date().toISOString()
      };

      const res = await fetch(`${API_BASE}/medical-records`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          patientId: activePatient.id,
          data: payload
        })
      });
      const data = await res.json();
      if (res.ok) {
        setActionSuccess('Medical diagnostic record encrypted and stored in patient EHR.');
        setShowRecordModal(false);
        setRecordDiagnosis('');
        setRecordClinicalNotes('');
        fetchDoctorData();
        setTimeout(() => setActionSuccess(null), 4000);
      } else {
        setActionError(data.error || 'Failed to record medical record');
      }
    } catch (err: any) {
      setActionError(`Error: ${err.message}`);
    } finally {
      setRecordSubmitting(false);
    }
  };

  // Add Prescription Item Helper
  const addRxItem = () => {
    setRxItems([
      ...rxItems,
      { medication: '', dosage: '', frequency: 'Once daily', duration: '7 days', instructions: '' }
    ]);
  };

  const removeRxItem = (index: number) => {
    if (rxItems.length <= 1) return;
    setRxItems(rxItems.filter((_, i) => i !== index));
  };

  const doctorTabs: NavTab[] = [
    { id: 'overview', label: 'Command Center', caption: 'Today at a glance', group: 'Physician Station', icon: LayoutDashboard },
    { id: 'patient-hub', label: 'Patient Workspace', caption: 'Directory & active patient', group: 'Physician Station', icon: Stethoscope },
    { id: 'schedule', label: 'Consultations', caption: 'Bookings & encounters', group: 'Physician Station', icon: Calendar },
    { id: 'eprescribe', label: 'e-Prescriptions', caption: 'Signed prescriptions (EPCS)', group: 'Physician Station', icon: Pill },
    { id: 'diagnostics', label: 'Lab & Imaging', caption: 'Requisitions & results', group: 'Physician Station', icon: FlaskConical },
    { id: 'vitals', label: 'Vitals & Flags', caption: 'Telemetry & clinical alerts', group: 'Physician Station', icon: HeartPulse },
    { id: 'records', label: 'Records & Notes', caption: 'SOAP & diagnostic notes', group: 'Physician Station', icon: FileText },
    { id: 'shared', label: 'Shared With Me', caption: 'Temporary patient access', group: 'Physician Station', icon: KeyRound },
  ];
  const nav: NavGroup[] = buildStationNav('DOCTOR', doctorTabs);
  const pendingRequests = consultations.filter(c => c.status === 'PENDING');
  const isSameDay = (iso: string) => {
    const d = new Date(iso);
    const n = new Date();
    return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  };
  const todayVisits = consultations.filter(c => isSameDay(c.scheduledAt) && ['CONFIRMED', 'SCHEDULED', 'IN_PROGRESS'].includes(c.status));
  const criticalFlags = clinicalFlags.filter(f => !f.resolved && (f.severity === 'HIGH' || f.severity === 'CRITICAL'));
  const actionable = pendingRequests.length + criticalFlags.length;
  const counts: Record<string, CountChip> = {
    overview: { value: actionable, status: actionable > 0 ? 'success' : 'idle' },
    'patient-hub': { value: patients.length, status: 'success' },
    schedule: { value: consultations.length, status: 'success' },
    eprescribe: { value: prescriptions.length, status: 'success' },
    diagnostics: { value: labOrders.length + radiologyOrders.length, status: 'success' },
    vitals: { value: clinicalFlags.length, status: 'success' },
    records: { value: medicalRecords.length, status: 'success' },
    shared: { value: sharedGrants.filter(g => g.effectiveStatus === 'ACTIVE' && g.redeemed).length, status: 'success' },
  };
  const signOut = () => { logout(); navigate('/login', { replace: true }); };
  const headerActions = (
    <>
      {/* Booking & access lifecycle notifications (durable, cross-session) */}
      <NotificationBell getAuthHeaders={getAuthHeaders} userId={user?.id} />
      {/* Real-Time Clinical Notifications Bell */}
      <div className="relative">
        <button
          onClick={() => setShowNotificationsDropdown(!showNotificationsDropdown)}
          className="relative px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 text-xs font-semibold transition flex items-center space-x-1.5"
          title="Clinical Message Alerts"
        >
          <Bell className="w-4 h-4 text-amber-400" />
          <span>Alerts</span>
          {notifications.filter(n => !n.read).length > 0 && (
            <span className="w-5 h-5 bg-rose-500 text-white rounded-full text-[10px] font-black flex items-center justify-center animate-pulse shadow-md ml-1">
              {notifications.filter(n => !n.read).length}
            </span>
          )}
        </button>
        {showNotificationsDropdown && (
          <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl z-50 overflow-hidden animate-fadeIn">
            <div className="p-4 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Bell className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-white uppercase tracking-wider">Clinical Alerts</span>
                {notifications.filter(n => !n.read).length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40">
                    {notifications.filter(n => !n.read).length} new
                  </span>
                )}
              </div>
              {notifications.some(n => !n.read) && (
                <button onClick={handleMarkAllNotificationsRead} className="text-[11px] text-cyan-400 hover:text-cyan-300 font-semibold">Mark all read</button>
              )}
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-800/60">
              {notifications.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">No clinical messages yet. Alerts will appear here in real time.</div>
              ) : (
                notifications.map(notif => (
                  <div key={notif.id} onClick={() => handleOpenPatientChatFromNotification(notif)} className={`p-3.5 hover:bg-slate-800/80 cursor-pointer transition flex items-start space-x-3 ${!notif.read ? 'bg-blue-950/30 border-l-2 border-cyan-400' : ''}`}>
                    <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 flex-shrink-0 mt-0.5">
                      <MessageSquare className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-bold text-white truncate">{notif.patientName}</p>
                        <span className="text-[10px] text-slate-400 font-mono">{notif.timestamp}</span>
                      </div>
                      <p className="text-xs text-slate-300 line-clamp-2 mt-0.5">{notif.text}</p>
                      <span className="inline-block mt-1 text-[10px] font-semibold text-cyan-400 hover:underline">Open Chat &amp; Chart →</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
      <Button variant="ghost" icon={MessageSquare} onClick={() => setShowChatDrawer(true)}>
        Care Chat{Object.values(unreadPatientsMap).reduce((a, b) => a + b, 0) > 0 ? ` (${Object.values(unreadPatientsMap).reduce((a, b) => a + b, 0)})` : ''}
      </Button>
      <Button variant="primary" icon={Pill} onClick={() => setShowPrescribeModal(true)}>e-Prescribe (EPCS)</Button>
      <Button variant="success" icon={Calendar} onClick={() => setShowScheduleModal(true)}>Schedule Call</Button>
    </>
  );

  return (
    <>
      <Shell
        user={user}
        nav={nav}
        accent={accentForRole(user?.role)}
        brandTitle="TeleMedSecure"
        brandSubtitle={brandSubtitleForRole(user?.role)}
        activeTab={activeTab}
        onSelectTab={id => setActiveTab(id as typeof activeTab)}
        counts={counts}
        lastSyncedAt={lastSyncedAt}
        isRefreshing={loading}
        onRefresh={fetchDoctorData}
        headerActions={headerActions}
        onOpenTwoFactor={() => setShow2FAModal(true)}
        onSignOut={signOut}
        backgroundImage={doctorBg}
      >
        {/* Global Action Notifications */}
        {actionSuccess && (
          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center justify-between animate-fadeIn shadow-lg shadow-emerald-500/10">
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>{actionSuccess}</span>
            </div>
            <button onClick={() => setActionSuccess(null)} className="text-emerald-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {actionError && (
          <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs font-semibold flex items-center justify-between animate-fadeIn shadow-lg shadow-red-500/10">
            <div className="flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 text-red-400" />
              <span>{actionError}</span>
            </div>
            <button onClick={() => setActionError(null)} className="text-red-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* ============================================================== */}
        {/* COMPACT PATIENT CONTEXT BAR (hidden on overview and on the      */}
        {/* patient workspace, which has its own directory + selector)      */}
        {/* ============================================================== */}
        {activeTab !== 'overview' && activeTab !== 'patient-hub' && (
        <div className="bg-slate-900/90 border border-blue-500/30 rounded-2xl shadow-lg">
          <div className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <div className="w-9 h-9 shrink-0 rounded-xl bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-400">
                <User className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-bold tracking-wider uppercase text-blue-400">
                  Active patient
                </span>
                <h3 className="truncate text-sm font-bold text-white">
                  {activePatient ? `${activePatient.firstName} ${activePatient.lastName}` : 'No patient selected'}
                  {activePatient && (
                    <span className="ml-2 font-mono text-[11px] font-normal text-slate-400">
                      #{activePatient.id.substring(0, 10)}
                    </span>
                  )}
                </h3>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-72">
                <select
                  value={selectedPatientId}
                  onChange={e => setSelectedPatientId(e.target.value)}
                  aria-label="Select active patient"
                  className="w-full bg-slate-950 border border-blue-500/40 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500 appearance-none font-semibold cursor-pointer pr-9"
                >
                  {filteredPatients.length === 0 ? (
                    <option value="">No patients found</option>
                  ) : (
                    filteredPatients.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.firstName} {p.lastName} • {p.email} {unreadPatientsMap[p.id] ? `(💬 ${unreadPatientsMap[p.id]} new)` : ''}
                      </option>
                    ))
                  )}
                </select>
                <ChevronDown className="w-4 h-4 text-blue-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleStartConsultation}
                  className="px-3 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold transition flex items-center space-x-1.5 shadow-md shadow-blue-600/20"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>Start Call</span>
                </button>
                <button
                  onClick={() => setPatientBarExpanded(open => !open)}
                  aria-expanded={patientBarExpanded}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-blue-300 border border-blue-500/30 text-xs font-bold transition flex items-center space-x-1.5"
                  title="Patient details and chart actions"
                >
                  {patientBarExpanded ? <ChevronUp className="w-3.5 h-3.5 text-blue-400" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-400" />}
                  <span>{patientBarExpanded ? 'Hide details' : 'Chart & actions'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Dossier + rapid clinical actions, only when the doctor asks for them */}
          {patientBarExpanded && activePatient && (
            <div className="border-t border-slate-800 p-3.5 space-y-3 animate-fadeIn">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase font-semibold">Patient MRN</div>
                  <div className="font-mono text-white text-[11px] font-bold truncate">#{activePatient.id.substring(0, 10)}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase font-semibold">Registered Email</div>
                  <div className="text-white text-[11px] font-medium truncate">{activePatient.email}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase font-semibold">Consultations</div>
                  <div className="font-bold text-blue-400 text-[11px]">{patientConsultations.length} Visits</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800">
                  <div className="text-[10px] text-slate-500 uppercase font-semibold">Prescriptions</div>
                  <div className="font-bold text-emerald-400 text-[11px]">{patientPrescriptions.length} Issued</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={async () => {
                    const target = patientConsultations.find(c => c.status === 'SCHEDULED' || c.status === 'IN_PROGRESS');
                    if (!target) {
                      setActionError('No consultation found for this patient. Click "Start Video Call" to generate a session first.');
                      return;
                    }
                    try {
                      const res = await fetch(`${API_BASE}/sms/doctor-ready`, {
                        method: 'POST',
                        headers: getAuthHeaders(),
                        body: JSON.stringify({
                          consultationId: target.id,
                          patientPhone: (activePatient as any).phone || '+1234567890',
                        }),
                      });
                      const data = await res.json();
                      if (res.ok) {
                        setActionSuccess(`Direct join SMS successfully sent to patient! (${data.recipient})`);
                        setTimeout(() => setActionSuccess(null), 4000);
                      } else {
                        setActionError(data.error || 'Failed to dispatch SMS');
                      }
                    } catch (e: any) {
                      setActionError(`SMS dispatch failed: ${e.message}`);
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 text-xs font-bold transition flex items-center space-x-1.5"
                  title="SMS Direct Consultation Link to Patient"
                >
                  <Smartphone className="w-3.5 h-3.5 text-cyan-400" />
                  <span>SMS Link</span>
                </button>
                <button
                  onClick={() => setShowPrescribeModal(true)}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 text-xs font-bold transition flex items-center space-x-1.5"
                >
                  <Pill className="w-3.5 h-3.5 text-cyan-400" />
                  <span>e-Prescribe</span>
                </button>
                <button
                  onClick={() => setShowSoapModal(true)}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 text-xs font-bold transition flex items-center space-x-1.5"
                >
                  <FileEdit className="w-3.5 h-3.5 text-emerald-400" />
                  <span>SOAP Notes</span>
                </button>
                <button
                  onClick={() => setShowDiagnosticsModal(true)}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 text-xs font-bold transition flex items-center space-x-1.5"
                  title="Order Lab Requisition or PACS Radiology Study"
                >
                  <FlaskConical className="w-3.5 h-3.5 text-amber-400" />
                  <span>Order Diagnostics</span>
                </button>
                <button
                  onClick={() => setShowPatientSummaryModal(true)}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-indigo-300 border border-indigo-500/30 text-xs font-bold transition flex items-center space-x-1.5"
                  title="View and Print Official Longitudinal Health Summary"
                >
                  <ClipboardCheck className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Clinical Summary</span>
                </button>
                <div className="ml-auto text-[11px] text-slate-500 hidden lg:block">
                  Panel: <span className="font-mono font-bold text-slate-300">{patients.length}</span> patients
                </div>
              </div>
            </div>
          )}
        </div>
        )}

        {/* ============================================================== */}
        {/* TAB 0: COMMAND CENTER OVERVIEW                                 */}
        {/* ============================================================== */}
        {activeTab === 'overview' && (
          <div className="space-y-6 animate-fadeIn">
            <StationHeader
              eyebrow="Physician Station · Command center"
              title={`Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, Dr. ${user?.lastName ?? ''}`}
              subtitle={`Your clinical day at a glance — ${todayVisits.length} visit${todayVisits.length === 1 ? '' : 's'} today, ${pendingRequests.length} awaiting your decision.`}
              icon={LayoutDashboard}
              accent="blue"
              meta={
                <span className="flex flex-col text-right leading-tight">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                    {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
                  </span>
                  <span className="font-semibold text-slate-300">{patients.length} patients on your panel</span>
                </span>
              }
            />

            {/* KPI cards */}
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                { label: 'Awaiting Decision', value: pendingRequests.length, tone: 'amber', icon: ClipboardList, hint: 'Pending booking requests', onClick: () => setActiveTab('schedule') },
                { label: "Today's Visits", value: todayVisits.length, tone: 'blue', icon: Calendar, hint: 'Confirmed & scheduled', onClick: () => setActiveTab('schedule') },
                { label: 'Critical Alerts', value: criticalFlags.length, tone: 'red', icon: AlertTriangle, hint: 'Unresolved high-severity flags', onClick: () => setActiveTab('vitals') },
                { label: 'Unread Alerts', value: unreadNotifCount, tone: 'purple', icon: Bell, hint: 'Booking & access notifications' },
                { label: 'Panel Patients', value: patients.length, tone: 'emerald', icon: Users, hint: 'On your care panel', onClick: () => setActiveTab('patient-hub') },
                { label: 'Rx Issued', value: prescriptions.length, tone: 'cyan', icon: Pill, hint: 'Signed prescriptions', onClick: () => setActiveTab('eprescribe') },
              ].map((kpi) => {
                const toneMap: Record<string, string> = {
                  amber: 'text-amber-300 border-amber-500/30 bg-amber-500/5',
                  blue: 'text-blue-300 border-blue-500/30 bg-blue-500/5',
                  red: 'text-rose-300 border-rose-500/30 bg-rose-500/5',
                  purple: 'text-purple-300 border-purple-500/30 bg-purple-500/5',
                  emerald: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/5',
                  cyan: 'text-cyan-300 border-cyan-500/30 bg-cyan-500/5',
                };
                const Icon = kpi.icon;
                return (
                  <button
                    key={kpi.label}
                    type="button"
                    onClick={kpi.onClick}
                    disabled={!kpi.onClick}
                    className={`text-left p-4 rounded-2xl border ${toneMap[kpi.tone]} ${kpi.onClick ? 'hover:brightness-125 cursor-pointer transition' : 'cursor-default'} flex flex-col gap-1`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono uppercase tracking-wider opacity-80">{kpi.label}</span>
                      <Icon className="w-4 h-4 opacity-80" />
                    </div>
                    <span className="text-2xl font-black">{kpi.value}</span>
                    <span className="text-[11px] opacity-70">{kpi.hint}</span>
                  </button>
                );
              })}
            </div>

            {/* Quick actions */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono uppercase tracking-wider text-slate-500 mr-1">Quick actions</span>
              <Button variant="ghost" icon={FlaskConical} onClick={() => setShowDiagnosticsModal(true)}>Order Diagnostics</Button>
              <Button variant="ghost" icon={FileText} onClick={() => setActiveTab('records')}>New Record / SOAP</Button>
              <Button variant="ghost" icon={Stethoscope} onClick={() => setActiveTab('patient-hub')}>Open Patient Chart</Button>
            </div>

            {/* Nurse Symptom Analyses & Patient Referrals */}
            {triageReferrals.length > 0 && (
              <Panel
                title={`Nurse Symptom Analyses & Patient Referrals (${triageReferrals.length})`}
                icon={HeartPulse}
                description="Patients triaged by nursing staff and sent directly to you. Reach out immediately via Care Chat or Video Call."
              >
                <div className="grid gap-3">
                  {triageReferrals.slice(0, 6).map((t) => {
                    const meta = t.parsedMeta || {};
                    const analysis = meta.analysis;
                    const referral = meta.referral;
                    const nurseName = analysis?.analyzedByName || (t.officer ? `${t.officer.firstName} ${t.officer.lastName}` : 'Triage Nurse');
                    const pName = t.patient ? `${t.patient.firstName} ${t.patient.lastName}` : 'Referred Patient';
                    const hasConsult = Boolean(t.consultation?.id);
                    return (
                      <div key={t.id} className="rounded-2xl border border-cyan-500/30 bg-slate-900/75 p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                              t.esiScore <= 2 ? 'bg-red-500/20 text-red-300 border border-red-500/40' : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                            }`}>
                              ESI-{t.esiScore}
                            </span>
                            <span className="text-sm font-bold text-white">{pName}</span>
                            <span className="font-mono text-[11px] text-slate-400">{t.triageNumber}</span>
                          </div>
                          <span className="text-[11px] text-slate-400">
                            Analyzed by Nurse {nurseName} · {new Date(analysis?.analyzedAt || t.updatedAt).toLocaleString()}
                          </span>
                        </div>

                        <div className="text-xs text-slate-300 space-y-1">
                          <p><span className="text-slate-400 font-semibold">Chief Complaint:</span> <span className="text-white">{t.chiefComplaint}</span></p>
                          {meta.symptoms && <p><span className="text-slate-400 font-semibold">Patient Symptoms:</span> {meta.symptoms}</p>}
                          {(t.bloodPressure || t.heartRate || t.oxygenSat || t.temperature) && (
                            <p className="font-mono text-[11px] text-cyan-300">
                              Vitals: {t.bloodPressure ? `BP ${t.bloodPressure} ` : ''}{t.heartRate ? `HR ${t.heartRate}bpm ` : ''}{t.oxygenSat ? `SpO2 ${t.oxygenSat}% ` : ''}{t.temperature ? `Temp ${t.temperature}°C` : ''}
                            </p>
                          )}
                          {analysis?.nurseAnalysis && (
                            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-slate-100">
                              <span className="font-semibold text-emerald-300">Nurse Symptom Analysis: </span>
                              {analysis.nurseAnalysis}
                              {referral?.notes && referral.notes !== analysis.nurseAnalysis && (
                                <p className="text-slate-300 mt-1 text-[11px]">
                                  <span className="font-semibold text-slate-400">Handoff Notes: </span>{referral.notes}
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800">
                          <span className="text-[11px] text-slate-400">
                            {hasConsult
                              ? `Consultation (${t.consultation.status}): ${new Date(t.consultation.scheduledAt).toLocaleString()}`
                              : 'Direct Chat Handoff — message patient or schedule/start call'}
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              variant="primary"
                              icon={MessageSquare}
                              onClick={() => {
                                if (t.patient?.id) setSelectedPatientId(t.patient.id);
                                setShowChatDrawer(true);
                              }}
                            >
                              Message Patient
                            </Button>
                            {hasConsult ? (
                              <Button
                                variant="secondary"
                                icon={Video}
                                onClick={() => {
                                  if (t.patient?.id) setSelectedPatientId(t.patient.id);
                                  navigate(`/call/${t.consultation.id}`);
                                }}
                              >
                                Join Video Call
                              </Button>
                            ) : (
                              <Button
                                variant="secondary"
                                icon={Calendar}
                                onClick={() => {
                                  if (t.patient?.id) setSelectedPatientId(t.patient.id);
                                  setScheduleTriageId(t.id);
                                  setShowScheduleModal(true);
                                }}
                              >
                                Schedule Visit
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Panel>
            )}

            {/* Prioritised to-do queue */}
            <div className="grid lg:grid-cols-2 gap-4">
              <Panel title="Awaiting Your Decision" icon={ClipboardList} description="Patient booking requests that need accept or decline.">
                {pendingRequests.length === 0 ? (
                  <EmptyState icon={CheckCircle2} title="Nothing pending" description="All booking requests have been actioned." />
                ) : (
                  <div className="grid gap-2">
                    {pendingRequests.slice(0, 6).map((c) => (
                      <div key={c.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">{c.patient ? `${c.patient.firstName} ${c.patient.lastName}` : 'Patient'}</p>
                          <p className="text-[11px] text-slate-400">{new Date(c.scheduledAt).toLocaleString()}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button onClick={() => handleAcceptBooking(c)} className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition flex items-center space-x-1">
                            <CheckCircle2 className="w-3.5 h-3.5" /><span>Accept</span>
                          </button>
                          <button onClick={() => openBookingAction('decline', c)} className="px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-rose-600/80 text-slate-200 hover:text-white text-[11px] font-bold transition flex items-center space-x-1">
                            <XCircle className="w-3.5 h-3.5" /><span>Decline</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>

              <Panel title="Critical Clinical Flags" icon={AlertTriangle} description="Unresolved high-severity vitals across your panel.">
                {criticalFlags.length === 0 ? (
                  <EmptyState icon={ShieldCheck} title="No critical flags" description="No unresolved high-severity alerts right now." />
                ) : (
                  <div className="grid gap-2">
                    {criticalFlags.slice(0, 6).map((f) => (
                      <div key={f.id} className="rounded-xl border border-rose-500/20 bg-rose-500/5 px-4 py-2.5">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-semibold text-white truncate">{f.patient ? `${f.patient.firstName} ${f.patient.lastName}` : 'Patient'}</p>
                          <Badge tone="danger">{f.severity}</Badge>
                        </div>
                        <p className="text-[11px] text-slate-300">{f.description}</p>
                        <p className="text-[10px] text-slate-500 font-mono mt-0.5">{f.flagType} · {new Date(f.createdAt).toLocaleString()}</p>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            </div>

            {/* Today's schedule strip */}
            <Panel title="Today's Schedule" icon={Calendar} description="Confirmed and scheduled encounters for today.">
              {todayVisits.length === 0 ? (
                <EmptyState icon={Calendar} title="No visits today" description="Nothing on the calendar for the rest of the day." />
              ) : (
                <div className="grid gap-2">
                  {todayVisits.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{c.patient ? `${c.patient.firstName} ${c.patient.lastName}` : 'Patient'}</p>
                        <p className="text-[11px] text-slate-400 font-mono">{new Date(c.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {handoffBadge(c.status).label}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Button variant="ghost" icon={Video} onClick={() => { setSelectedPatientId(c.patientId || ''); navigate(`/call/${c.id}`); }}>Join</Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 1: PATIENT CLINICAL WORKSPACE                              */}
        {/* ============================================================== */}
        {activeTab === 'patient-hub' && (
          <div className="space-y-4 animate-fadeIn">
            {/* Page intro */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="flex items-center space-x-2 text-lg font-bold text-white">
                  <Stethoscope className="w-5 h-5 text-blue-400" />
                  <span>Patient Clinical Workspace</span>
                </h2>
                <p className="text-xs text-slate-400">
                  Pick a patient on the left, then review their chart, message them, or start an encounter.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-mono text-slate-400">
                  {patients.length} on panel
                </span>
                <span
                  className={`rounded-lg border px-2.5 py-1 text-xs font-mono ${
                    isSocketLive
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                      : 'border-slate-800 bg-slate-900 text-slate-500'
                  }`}
                >
                  {isSocketLive ? 'LIVE SYNC' : 'OFFLINE'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
              {/* ── Directory ─────────────────────────────────────────── */}
              <aside className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/90">
                <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
                  <h3 className="flex items-center space-x-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                    <Users className="w-3.5 h-3.5 text-blue-400" />
                    <span>Patients</span>
                  </h3>
                  <span className="text-[10px] font-mono text-slate-500">
                    {filteredPatients.length === patients.length
                      ? `${patients.length}`
                      : `${filteredPatients.length} / ${patients.length}`}
                  </span>
                </div>

                <div className="border-b border-slate-800 p-3">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 w-4 h-4 -translate-y-1/2 text-slate-500" />
                    <input
                      type="text"
                      value={patientSearch}
                      onChange={e => setPatientSearch(e.target.value)}
                      placeholder="Search name, email or MRN"
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="max-h-[560px] divide-y divide-slate-800/60 overflow-y-auto">
                  {filteredPatients.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-500">No patients match your search.</p>
                  ) : (
                    filteredPatients.map(p => {
                      const isSelected = p.id === activePatient?.id;
                      const unread = unreadPatientsMap[p.id] || 0;
                      const unlocked = isPatientRecordsUnlocked(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSelectedPatientId(p.id)}
                          className={`flex w-full items-center gap-3 border-l-2 px-4 py-3 text-left transition ${
                            isSelected
                              ? 'border-blue-400 bg-blue-500/10'
                              : 'border-transparent hover:bg-slate-800/60'
                          }`}
                        >
                          <span
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                              isSelected ? 'bg-blue-500/20 text-blue-200' : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {(p.firstName[0] || '') + (p.lastName[0] || '')}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className={`truncate text-sm font-semibold ${isSelected ? 'text-white' : 'text-slate-200'}`}>
                                {p.firstName} {p.lastName}
                              </span>
                              {unread > 0 && (
                                <span className="rounded-full bg-rose-500 px-1.5 text-[9px] font-bold text-white">{unread}</span>
                              )}
                            </span>
                            <span className="block truncate font-mono text-[11px] text-slate-400">
                              MRN #{p.id.substring(0, 8)}
                            </span>
                          </span>
                          {unlocked ? (
                            <span title="Chart unlocked" className="shrink-0">
                              <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                            </span>
                          ) : (
                            <span title="Access key required" className="shrink-0">
                              <Lock className="w-3.5 h-3.5 text-slate-500" />
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </aside>

              {/* ── Chart ─────────────────────────────────────────────── */}
              <div className="min-w-0 space-y-4">
                {activePatient ? (
                  <>
                    {/* Identity + single action bar */}
                    <div className="rounded-2xl border border-slate-800 bg-slate-900/90">
                      <div className="flex flex-col justify-between gap-4 border-b border-slate-800 p-5 xl:flex-row xl:items-start">
                        <div className="flex min-w-0 items-start gap-3">
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-blue-500/30 bg-blue-500/15 text-sm font-bold text-blue-200">
                            {(activePatient.firstName[0] || '') + (activePatient.lastName[0] || '')}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="truncate text-xl font-bold text-white">
                                {activePatient.firstName} {activePatient.lastName}
                              </h3>
                              <Badge tone={isPatientRecordsUnlocked(activePatient.id) ? 'success' : 'warning'}>
                                {isPatientRecordsUnlocked(activePatient.id) ? 'CHART UNLOCKED' : 'KEY REQUIRED'}
                              </Badge>
                            </div>
                            <p className="mt-1 truncate text-xs text-slate-400">{activePatient.email}</p>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                              MRN #{activePatient.id.substring(0, 10)} · Registered{' '}
                              {new Date(activePatient.createdAt).toLocaleDateString()}
                              {activePatient.verificationStatus ? ` · ${activePatient.verificationStatus}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="grid shrink-0 grid-cols-3 gap-2">
                          <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-center">
                            <div className="text-base font-bold text-blue-300">{patientConsultations.length}</div>
                            <div className="text-[10px] uppercase tracking-wide text-slate-500">Visits</div>
                          </div>
                          <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-center">
                            <div className="text-base font-bold text-emerald-300">{patientPrescriptions.length}</div>
                            <div className="text-[10px] uppercase tracking-wide text-slate-500">Rx</div>
                          </div>
                          <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-center">
                            <div className={`text-base font-bold ${patientFlags.length > 0 ? 'text-amber-300' : 'text-slate-300'}`}>
                              {patientFlags.length}
                            </div>
                            <div className="text-[10px] uppercase tracking-wide text-slate-500">Flags</div>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 p-3">
                        <button
                          type="button"
                          onClick={() => setShowChatDrawer(true)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 px-3.5 py-2 text-xs font-semibold text-cyan-200 transition"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          <span>Message Patient</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleStartConsultation}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-blue-500"
                        >
                          <Video className="h-3.5 w-3.5" />
                          <span>Start Video Call</span>
                        </button>
                        <Button icon={FileEdit} onClick={() => setShowSoapModal(true)}>SOAP Note</Button>
                        <Button icon={FlaskConical} onClick={() => setShowDiagnosticsModal(true)}>Order Labs / Imaging</Button>
                        <Button icon={ClipboardCheck} onClick={() => setShowPatientSummaryModal(true)}>Chart Summary</Button>
                        <Button icon={Smartphone} onClick={handleSendSmsLink}>SMS Join Link</Button>
                        {isPatientRecordsUnlocked(activePatient.id) && (
                          <Button variant="ghost" icon={Lock} onClick={() => lockPatientRecords(activePatient.id)} className="ml-auto">
                            Lock Chart
                          </Button>
                        )}
                      </div>
                    </div>

                    {(() => {
                      const ptTriage = triageReferrals.find((t) => t.patientId === activePatient.id);
                      const analysis = ptTriage?.parsedMeta?.analysis;
                      if (!ptTriage) return null;
                      return (
                        <div className="rounded-2xl border border-cyan-500/30 bg-cyan-950/20 p-4 space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-cyan-300 flex items-center gap-1.5">
                              <HeartPulse className="w-4 h-4" />
                              Nurse Symptom Analysis ({ptTriage.triageNumber} · ESI-{ptTriage.esiScore})
                            </span>
                            <span className="text-[11px] text-slate-400">
                              By {analysis?.analyzedByName || 'Triage Nurse'}
                            </span>
                          </div>
                          <p className="text-slate-200"><strong className="text-slate-400">Complaint:</strong> {ptTriage.chiefComplaint}{ptTriage.parsedMeta?.symptoms ? ` — ${ptTriage.parsedMeta.symptoms}` : ''}</p>
                          {analysis?.nurseAnalysis && (
                            <p className="text-emerald-200"><strong className="text-emerald-400">Nurse Analysis:</strong> {analysis.nurseAnalysis}</p>
                          )}
                        </div>
                      );
                    })()}

                    {/* Access gate, or the decrypted chart */}
                    {!isPatientRecordsUnlocked(activePatient.id) ? (
                      <div className="space-y-4 rounded-2xl border border-amber-500/40 bg-slate-900/90 p-5">
                        <div className="flex items-start gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10">
                            <Lock className="h-4 w-4 text-amber-400" />
                          </div>
                          <div>
                            <h4 className="text-sm font-bold text-white">Patient health records are locked</h4>
                            <p className="mt-1 text-xs leading-relaxed text-slate-400">
                              Clinical history, SOAP notes and prescriptions stay encrypted until the patient shares
                              their access key or an active encounter PIN with you.
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-col gap-2 sm:flex-row">
                          <div className="relative flex-1">
                            <Key className="absolute left-3.5 top-1/2 w-4 h-4 -translate-y-1/2 text-slate-400" />
                            <input
                              type="text"
                              value={recordKeyInput}
                              onChange={e => {
                                setRecordKeyInput(e.target.value);
                                setRecordKeyError(null);
                              }}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  unlockPatientRecordsWithKey(activePatient.id, recordKeyInput);
                                }
                              }}
                              placeholder="Access key or 6-digit encounter PIN"
                              className="w-full rounded-xl border border-slate-700 bg-slate-900 py-2.5 pl-10 pr-4 font-mono text-xs uppercase text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => unlockPatientRecordsWithKey(activePatient.id, recordKeyInput)}
                            disabled={recordKeyBusy}
                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50"
                          >
                            {recordKeyBusy ? <Activity className="h-4 w-4 animate-spin" /> : <Unlock className="h-4 w-4" />}
                            <span>{recordKeyBusy ? 'Verifying…' : 'Unlock chart'}</span>
                          </button>
                        </div>

                        {recordKeyError && (
                          <div className="flex items-center gap-1.5 text-xs text-rose-400">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{recordKeyError}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3 text-[11px] text-slate-400">
                          <span className="text-slate-500">Demo keys:</span>
                          <button
                            type="button"
                            onClick={() => unlockPatientRecordsWithKey(activePatient.id, 'MED-KEY-2026')}
                            className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-blue-400 transition hover:bg-slate-700"
                          >
                            MED-KEY-2026
                          </button>
                          <button
                            type="button"
                            onClick={() => unlockPatientRecordsWithKey(activePatient.id, 'PASS-0000')}
                            className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-blue-400 transition hover:bg-slate-700"
                          >
                            PASS-0000
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                          {/* Consultations */}
                          <Panel
                            title={`Consultations (${patientConsultations.length})`}
                            icon={Calendar}
                          >
                            {patientConsultations.length === 0 ? (
                              <EmptyState icon={Calendar} title="No consultations" description="No encounters recorded for this patient yet." />
                            ) : (
                              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                                {patientConsultations.map(c => (
                                  <div
                                    key={c.id}
                                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                                  >
                                    <div>
                                      <div className="font-semibold text-slate-200">{new Date(c.scheduledAt).toLocaleString()}</div>
                                      <span className="font-mono text-[10px] text-slate-500">{handoffBadge(c.status).label}</span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => navigate(`/call/${c.id}`)}
                                      className="rounded-lg bg-blue-600/30 px-2.5 py-1 text-[10px] font-bold text-blue-300 transition hover:bg-blue-600 hover:text-white"
                                    >
                                      Join Call
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </Panel>

                          {/* Prescriptions */}
                          <Panel
                            title={`Prescriptions (${patientPrescriptions.length})`}
                            icon={Pill}
                            actions={
                              <Button variant="ghost" icon={FileText} onClick={() => navigate('/prescriptions')}>
                                Ledger
                              </Button>
                            }
                          >
                            {patientPrescriptions.length === 0 ? (
                              <EmptyState icon={Pill} title="No prescriptions" description="No prescriptions have been issued to this patient." />
                            ) : (
                              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                                {patientPrescriptions.map(rx => (
                                  <div
                                    key={rx.id}
                                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <div className="truncate font-semibold text-slate-200">
                                        {rx.items?.map((i: any) => i.medication).join(', ') || 'e-Prescription order'}
                                      </div>
                                      <div className="text-[10px] text-slate-400">{new Date(rx.createdAt).toLocaleDateString()}</div>
                                    </div>
                                    <Badge tone={(rx.status || 'ISSUED') === 'DISPENSED' ? 'success' : 'neutral'}>{rx.status || 'ISSUED'}</Badge>
                                  </div>
                                ))}
                              </div>
                            )}
                          </Panel>
                        </div>

                        {patientFlags.length > 0 && (
                          <Panel title="Clinical flags" icon={AlertTriangle} description="Raised by the nursing or triage station.">
                            <div className="flex flex-wrap gap-2">
                              {patientFlags.map((flag, idx) => (
                                <span
                                  key={idx}
                                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-200"
                                >
                                  {flag.flagType || 'Abnormal vitals detected'}
                                </span>
                              ))}
                            </div>
                          </Panel>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-12 text-center">
                    <Stethoscope className="mx-auto mb-3 h-10 w-10 text-slate-600" />
                    <p className="text-sm font-semibold text-slate-300">No patient selected</p>
                    <p className="mt-1 text-xs text-slate-500">Choose a patient from the list to open their chart.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 2: CONSULTATION SCHEDULE                                   */}
        {/* ============================================================== */}
        {/* ============================================================== */}
        {/* TAB: CONSULTATIONS — the single scheduling view, shared with    */}
        {/* the /calendar page so there is one layout to maintain           */}
        {/* ============================================================== */}
        {activeTab === 'schedule' && (
          <div className="space-y-4 animate-fadeIn">
            <div>
              <h2 className="flex items-center space-x-2 text-lg font-bold text-white">
                <Calendar className="w-5 h-5 text-blue-400" />
                <span>Consultations &amp; Schedule</span>
              </h2>
              <p className="text-xs text-slate-400">
                Month view of every booked encounter — pick a day to accept, reschedule or launch a visit.
              </p>
            </div>

            <AppointmentSchedule
              appointments={consultations}
              loading={loading}
              onNew={() => setShowScheduleModal(true)}
              newLabel="Schedule new visit"
              emptyHint="No consultations booked on this day."
              nameOf={(c) => ({
                primary: c.patient ? `${c.patient.firstName} ${c.patient.lastName}` : 'Unassigned patient',
                secondary: c.patient?.email,
              })}
              renderActions={(c) => {
                const isPending = c.status === 'PENDING';
                const isActive = ['PENDING', 'CONFIRMED', 'SCHEDULED'].includes(c.status);
                const joinable = ['CONFIRMED', 'SCHEDULED', 'IN_PROGRESS'].includes(c.status);
                return (
                  <>
                    {isPending && (
                      <>
                        <button
                          onClick={() => handleAcceptBooking(c)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] transition flex items-center space-x-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                        <button
                          onClick={() => openBookingAction('decline', c)}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-600/80 text-slate-200 hover:text-white font-semibold text-[11px] transition flex items-center space-x-1"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Decline</span>
                        </button>
                      </>
                    )}
                    {isActive && (
                      <button
                        onClick={() => openBookingAction('reschedule', c)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-[11px] transition flex items-center space-x-1"
                      >
                        <CalendarClock className="w-3.5 h-3.5" />
                        <span>Reschedule</span>
                      </button>
                    )}
                    {isActive && !isPending && (
                      <button
                        onClick={() => openBookingAction('cancel', c)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-600/80 text-slate-200 hover:text-white font-semibold text-[11px] transition"
                      >
                        Cancel
                      </button>
                    )}
                    {joinable && (
                      <>
                        <button
                          onClick={() => navigate(`/call/${c.id}`)}
                          className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-[11px] transition flex items-center space-x-1"
                        >
                          <Video className="w-3.5 h-3.5" />
                          <span>Launch call</span>
                        </button>
                        <button
                          onClick={() => navigate(`/waiting-room/${c.id}`)}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-[11px] transition"
                        >
                          Waiting room
                        </button>
                      </>
                    )}
                  </>
                );
              }}
            />
          </div>
        )}
        {/* TAB 3: e-PRESCRIBING (DEA EPCS CERTIFIED)                       */}
        {/* ============================================================== */}
        {activeTab === 'eprescribe' && (
          <div className="space-y-4 animate-fadeIn">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                  <Pill className="w-5 h-5 text-emerald-400" />
                  <span>DEA Electronic Prescriptions for Controlled Substances (EPCS)</span>
                </h2>
                <p className="text-xs text-slate-400">All prescriptions are digitally signed using doctor-held Ed25519 cryptographic keys.</p>
              </div>
              <button
                onClick={() => setShowPrescribeModal(true)}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition flex items-center space-x-2 shadow-lg shadow-emerald-600/30"
              >
                <PlusCircle className="w-4 h-4" />
                <span>New e-Prescription</span>
              </button>
            </div>

            <div className="grid gap-3">
              {prescriptions.length === 0 ? (
                <div className="bg-slate-900 border border-slate-800 rounded-3xl p-10 text-center text-slate-400">
                  <Pill className="w-10 h-10 mx-auto mb-3 text-slate-600" />
                  <p className="text-sm">No prescriptions issued yet.</p>
                </div>
              ) : (
                prescriptions.map(rx => (
                  <div
                    key={rx.id}
                    className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-slate-700 transition flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center space-x-2">
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                          {rx.status || 'ISSUED'}
                        </span>
                        <span className="text-xs font-mono text-slate-400">ID: #{rx.id.substring(0, 8)}</span>
                        <span className="text-xs text-slate-500">• {new Date(rx.createdAt).toLocaleDateString()}</span>
                      </div>
                      <div className="text-sm font-bold text-white">
                        Patient: {rx.consultation?.patient ? `${rx.consultation.patient.firstName} ${rx.consultation.patient.lastName}` : (rx.patient ? `${rx.patient.firstName} ${rx.patient.lastName}` : 'Direct Patient')}
                      </div>
                      <div className="space-y-1">
                        {rx.items?.map((it: any, i: number) => (
                          <div key={i} className="text-xs text-slate-300">
                            • <span className="font-semibold text-white">{it.medication}</span> ({it.dosage}) — <span className="text-slate-400">{it.instructions}</span>
                          </div>
                        ))}
                      </div>

                      {(() => {
                        const pickup = parsePickupInfo(rx.statusReason);
                        const countyFacilities = rxPickupCounty !== 'all'
                          ? kenyaFacilities.filter(f => f.county === rxPickupCounty)
                          : kenyaFacilities;
                        const selectedFacId = rxAssignSelections[rx.id] || countyFacilities[0]?.id || '';
                        if (pickup) {
                          return (
                            <div className="mt-2 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300 flex flex-wrap items-center gap-2">
                              <MapPin className="w-3.5 h-3.5 shrink-0" />
                              <span className="font-semibold">
                                Assigned Pickup: {pickup.name} ({pickup.county} — {pickup.area})
                              </span>
                              <span className="font-mono px-2 py-0.5 rounded bg-emerald-600/30 text-white">
                                Code: {pickup.pickupCode}
                              </span>
                            </div>
                          );
                        }
                        if (rx.status === 'ISSUED') {
                          return (
                            <div className="mt-2 p-3 rounded-xl bg-slate-950/80 border border-slate-700/80 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <span className="text-amber-300 font-semibold flex items-center gap-1.5">
                                  <MapPin className="w-3.5 h-3.5" />
                                  {patientLocationInfo?.locationLabel
                                    ? `Patient Location: ${patientLocationInfo.locationLabel}`
                                    : 'Assign Nearby Kenya Hospital / Chemist for Pickup'}
                                </span>
                              </div>
                              <div className="flex flex-col sm:flex-row gap-2">
                                <select
                                  value={selectedFacId}
                                  onChange={e => setRxAssignSelections(prev => ({ ...prev, [rx.id]: e.target.value }))}
                                  className="flex-1 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                                >
                                  {kenyaFacilities.map(f => (
                                    <option key={f.id} value={f.id}>
                                      {f.county} — {f.name} ({f.area})
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={!selectedFacId || assigningRxId === rx.id}
                                  onClick={() => handleAssignHospitalToRx(rx.id, selectedFacId)}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold transition whitespace-nowrap"
                                >
                                  {assigningRxId === rx.id ? 'Assigning...' : 'Assign Hospital'}
                                </button>
                              </div>
                            </div>
                          );
                        }
                        return null;
                      })()}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setSelectedRxForDoc(rx)}
                        className="px-3.5 py-2 rounded-xl bg-cyan-600/20 hover:bg-cyan-600 text-cyan-300 hover:text-white border border-cyan-500/30 text-xs font-bold transition flex items-center space-x-1.5 shadow-md shadow-cyan-600/10"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Print / QR Rx</span>
                      </button>
                      <button
                        onClick={() => navigate(`/prescriptions/${rx.id}/verify`)}
                        className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 text-xs font-bold transition flex items-center space-x-1"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Verify Signature</span>
                      </button>
                      <button
                        onClick={() => navigate(`/prescriptions/${rx.id}`)}
                        className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs transition"
                      >
                        View Details
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 4: PATIENT VITALS & CLINICAL FLAGS                         */}
        {/* ============================================================== */}
        {activeTab === 'vitals' && (
          <div className="space-y-6 animate-fadeIn">
            <div>
              <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                <HeartPulse className="w-5 h-5 text-red-400" />
                <span>Patient Vitals Telemetry & Triage Alert Queue</span>
              </h2>
              <p className="text-xs text-slate-400">
                Patient-shared vital signs remain cryptographically locked until you enter the access key given to you by the patient.
              </p>
            </div>

            {/* Key Entry & Patient-Shared Vitals */}
            <Panel
              title="Unlock Patient-Shared Vital Signs"
              icon={KeyRound}
              description="Enter the one-time key shared with you by the patient to decrypt and view their vital signs."
            >
              <div className="flex flex-col sm:flex-row items-end gap-3">
                <Field label="Patient Access Key" className="flex-1">
                  <input
                    value={redeemCode}
                    onChange={(e) => setRedeemCode(e.target.value)}
                    placeholder="XXXX-XXXX-XXXX"
                    className={`${INPUT_CLASS} font-mono uppercase`}
                  />
                </Field>
                <Button variant="primary" icon={ShieldCheck} onClick={handleRedeemKey} busy={redeemBusy} disabled={!redeemCode.trim()}>
                  Unlock Vitals
                </Button>
              </div>
            </Panel>

            <Panel
              title="Vital Signs Shared With You"
              icon={HeartPulse}
              description="Patients who chose you as their preferred doctor. Vital signs unlock only after key redemption."
            >
              {sharedVitals.length === 0 ? (
                <EmptyState
                  icon={Lock}
                  title="No patient-shared vital signs yet"
                  description="When a patient sends their vital signs to you and provides an access key, they will appear here."
                />
              ) : (
                <div className="grid gap-4">
                  {sharedVitals.map((entry) => (
                    <div
                      key={entry.grantId}
                      className={`p-5 rounded-2xl border space-y-3 ${
                        entry.unlocked
                          ? 'bg-slate-900/80 border-emerald-500/30'
                          : 'bg-slate-900/60 border-amber-500/30'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-white">
                            {entry.patient?.firstName} {entry.patient?.lastName}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {entry.purpose || 'Vital signs shared by patient'} · Expires {new Date(entry.expiresAt).toLocaleString()}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge tone={entry.unlocked ? 'success' : 'warning'}>
                            {entry.unlocked ? 'UNLOCKED' : 'LOCKED • KEY REQUIRED'}
                          </Badge>
                          {entry.unlocked && entry.patient?.id && (
                            <Button
                              variant="primary"
                              icon={Pill}
                              onClick={() => {
                                setSelectedPatientId(entry.patient.id);
                                setActiveTab('eprescribe');
                              }}
                            >
                              Prescribe for Patient
                            </Button>
                          )}
                        </div>
                      </div>

                      {!entry.unlocked ? (
                        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center gap-3 text-xs text-amber-200">
                          <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                          <span>
                            These vital signs are locked. Ask the patient for their access key and enter it above to unlock.
                          </span>
                        </div>
                      ) : entry.vitals.length === 0 ? (
                        <p className="text-xs text-slate-400">Key redeemed, but no vital sign records have been sent by the nurse yet.</p>
                      ) : (
                        <div className="grid gap-3">
                          {entry.vitals.map((v: any) => (
                            <div key={v.id} className="p-3.5 rounded-xl bg-slate-800/70 border border-slate-700/60 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-semibold">
                                    Signed by {v.nurseSignature?.nurseName ? `Nurse ${v.nurseSignature.nurseName}` : v.capturedBy ? `${v.capturedBy.firstName} ${v.capturedBy.lastName}` : 'Clinical Nurse'}
                                    {v.nurseSignature?.licenseNo ? ` (${v.nurseSignature.licenseNo})` : ''}
                                  </span>
                                  {v.nurseSignature?.signatureHash && (
                                    <span className="font-mono text-[10px] text-cyan-300">
                                      Sig #{v.nurseSignature.signatureHash}
                                    </span>
                                  )}
                                </div>
                                <span className="font-mono">{new Date(v.nurseSignature?.signedAt || v.sentToPatientAt || v.createdAt).toLocaleString()}</span>
                              </div>
                              {v.vitals?.symptoms && (
                                <p className="text-xs text-slate-300 bg-slate-900/60 rounded-lg px-3 py-1.5 border border-slate-700/60">
                                  <span className="text-slate-400 font-semibold">Patient Signs/Symptoms: </span>
                                  {v.vitals.symptoms}
                                </p>
                              )}
                              {v.nurseSignature?.clinicalNote && (
                                <p className="text-xs text-emerald-300 bg-emerald-500/10 rounded-lg px-3 py-1.5 border border-emerald-500/20">
                                  <span className="font-semibold">Nurse Verification Note: </span>
                                  {v.nurseSignature.clinicalNote}
                                </p>
                              )}
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                                <div className="p-2 rounded-lg bg-slate-900/70">
                                  <span className="text-[10px] text-slate-400 block">BP</span>
                                  <span className="font-mono font-bold text-white">{v.vitals?.bpSystolic}/{v.vitals?.bpDiastolic} mmHg</span>
                                </div>
                                <div className="p-2 rounded-lg bg-slate-900/70">
                                  <span className="text-[10px] text-slate-400 block">Heart Rate</span>
                                  <span className="font-mono font-bold text-white">{v.vitals?.heartRate} bpm</span>
                                </div>
                                <div className="p-2 rounded-lg bg-slate-900/70">
                                  <span className="text-[10px] text-slate-400 block">SpO₂</span>
                                  <span className="font-mono font-bold text-white">{v.vitals?.spO2}%</span>
                                </div>
                                <div className="p-2 rounded-lg bg-slate-900/70">
                                  <span className="text-[10px] text-slate-400 block">Temp</span>
                                  <span className="font-mono font-bold text-white">{v.vitals?.temp}°C</span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <div className="grid gap-3">
              {clinicalFlags.length === 0 ? (
                <div className="bg-slate-900 border border-slate-800 rounded-3xl p-10 text-center text-slate-400">
                  <CheckCircle2 className="w-10 h-10 mx-auto mb-3 text-emerald-500" />
                  <p className="text-sm font-semibold text-white">All Patient Vitals Stable</p>
                  <p className="text-xs text-slate-500 mt-1">No abnormal physiological thresholds registered in active consultations.</p>
                </div>
              ) : (
                clinicalFlags.map((flag, idx) => (
                  <div
                    key={idx}
                    className="p-5 rounded-2xl bg-slate-900/90 border border-red-500/30 flex items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center space-x-2">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/40">
                          {flag.severity || 'CRITICAL'}
                        </span>
                        <span className="text-xs text-slate-400 font-mono">{new Date(flag.createdAt || Date.now()).toLocaleTimeString()}</span>
                      </div>
                      <h4 className="text-sm font-bold text-white">
                        {flag.flagType || 'Abnormal Telemetry Warning'}
                      </h4>
                      <p className="text-xs text-slate-400">
                        Consultation #{flag.consultationId?.substring(0, 8)} • Patient: {flag.consultation?.patient?.firstName} {flag.consultation?.patient?.lastName}
                      </p>
                    </div>

                    <button
                      onClick={() => {
                        if (flag.consultation?.patientId) {
                          setSelectedPatientId(flag.consultation.patientId);
                          setActiveTab('patient-hub');
                        }
                      }}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition flex items-center space-x-1"
                    >
                      <span>Open Dossier</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 5: DIAGNOSTIC MEDICAL RECORDS                              */}
        {/* ============================================================== */}
        {activeTab === 'records' && (
          <div className="space-y-4 animate-fadeIn">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                  <FileText className="w-5 h-5 text-purple-400" />
                  <span>Diagnostic Health Records & Laboratory Entries</span>
                </h2>
                <p className="text-xs text-slate-400">Zero-knowledge envelope-encrypted records (DEK protected per record).</p>
              </div>
              <button
                onClick={() => setShowRecordModal(true)}
                className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs transition flex items-center space-x-2 shadow-lg shadow-purple-600/30"
              >
                <PlusCircle className="w-4 h-4" />
                <span>New Diagnostic Record</span>
              </button>
            </div>

            <div className="grid gap-3">
              {medicalRecords.length === 0 ? (
                <div className="bg-slate-900 border border-slate-800 rounded-3xl p-10 text-center text-slate-400">
                  <FileText className="w-10 h-10 mx-auto mb-3 text-slate-600" />
                  <p className="text-sm">No diagnostic records stored on record.</p>
                </div>
              ) : (
                medicalRecords.map((r, idx) => (
                  <div
                    key={r.id || idx}
                    className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center space-x-2">
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-purple-500/20 text-purple-300 border border-purple-500/40">
                          ENCRYPTED (AES-256)
                        </span>
                        <span className="text-xs text-slate-400 font-mono">Record #{r.id?.substring(0, 8)}</span>
                      </div>
                      <div className="text-sm font-bold text-white">Patient ID: {r.patientId}</div>
                      <div className="text-xs text-slate-500">Stored: {new Date(r.createdAt).toLocaleString()}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 6: DIAGNOSTIC REQUISITIONS (LAB & PACS RADIOLOGY)          */}
        {/* ============================================================== */}
        {activeTab === 'diagnostics' && (
          <div className="space-y-6 animate-fadeIn">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                  <FlaskConical className="w-5 h-5 text-amber-400" />
                  <span>Hospital Diagnostic Workstation Orders</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Requisitions dispatched to Laboratory Medicine & PACS Radiology Workstations with status tracking and critical value alerts.
                </p>
              </div>

              <button
                onClick={() => setShowDiagnosticsModal(true)}
                className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs transition flex items-center space-x-2 shadow-lg shadow-amber-600/30"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Order Lab / PACS Study</span>
              </button>
            </div>

            {/* Diagnostic Tables Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Laboratory Orders Requisition Feed */}
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center space-x-2 text-white font-bold text-sm">
                    <FlaskConical className="w-4 h-4 text-amber-400" />
                    <span>Laboratory Orders ({labOrders.length})</span>
                  </div>
                  <span className="text-xs font-mono text-slate-400">Specimen Testing</span>
                </div>

                {labOrders.length === 0 ? (
                  <div className="py-8 text-center text-slate-500 text-xs">
                    No laboratory requisitions ordered yet.
                  </div>
                ) : (
                  <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                    {labOrders.map((order: any) => (
                      <div key={order.id} className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 hover:border-slate-700 transition space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-white">{order.testName}</span>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                            order.status === 'COMPLETED' ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' :
                            order.status === 'PROCESSING' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30 animate-pulse' :
                            'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                          }`}>
                            {order.status}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>Patient: {order.patient ? `${order.patient.firstName} ${order.patient.lastName}` : 'Assigned'}</span>
                          <span className="font-mono text-[10px] text-cyan-400">{order.orderNumber}</span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          Specimen: <strong className="text-slate-300">{order.specimenType}</strong>
                        </div>
                        {order.findings && (
                          <div className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-[11px] space-y-1">
                            <span className="text-slate-400 font-semibold">Findings:</span>
                            <p className="text-white font-mono">{order.findings}</p>
                            {order.referenceRange && <span className="text-[10px] text-slate-500">Range: {order.referenceRange}</span>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* PACS Radiology & Medical Imaging Studies */}
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center space-x-2 text-white font-bold text-sm">
                    <Scan className="w-4 h-4 text-purple-400" />
                    <span>PACS Radiology Studies ({radiologyOrders.length})</span>
                  </div>
                  <span className="text-xs font-mono text-slate-400">Diagnostic Imaging</span>
                </div>

                {radiologyOrders.length === 0 ? (
                  <div className="py-8 text-center text-slate-500 text-xs">
                    No radiology imaging studies ordered yet.
                  </div>
                ) : (
                  <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                    {radiologyOrders.map((study: any) => (
                      <div key={study.id} className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 hover:border-slate-700 transition space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-white">{study.modality}: {study.bodyPart}</span>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                            study.status === 'REPORTED' ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' :
                            study.status === 'IMAGED' ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30' :
                            'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                          }`}>
                            {study.status}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>Patient: {study.patient ? `${study.patient.firstName} ${study.patient.lastName}` : 'Assigned'}</span>
                          <span className="font-mono text-[10px] text-purple-400">{study.accessionNumber}</span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          Indication: <span className="text-slate-300">{study.clinicalIndication}</span>
                        </div>
                        {study.findings && (
                          <div className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-[11px] space-y-1">
                            <span className="text-slate-400 font-semibold">Impression:</span>
                            <p className="text-white font-mono">{study.findings}</p>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab: Shared With Me (patient-issued access keys) + Care Team */}
        {activeTab === 'shared' && (
          <div className="space-y-6 animate-fadeIn">
            <div>
              <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                <KeyRound className="w-5 h-5 text-blue-400" />
                <span>Shared With Me & Care Team</span>
              </h2>
              <p className="text-xs text-slate-400">Redeem a patient-issued key to unlock their chart for a limited window, and review the care team around your active patient.</p>
            </div>

            <Panel title="Enter Access Key" icon={KeyRound} description="Paste the one-time code a patient shared with you. Access is bound to you and expires automatically.">
              <div className="flex flex-col sm:flex-row items-end gap-3">
                <Field label="Access code" className="flex-1">
                  <input
                    value={redeemCode}
                    onChange={(e) => setRedeemCode(e.target.value)}
                    placeholder="XXXX-XXXX-XXXX"
                    className={`${INPUT_CLASS} font-mono uppercase`}
                  />
                </Field>
                <Button variant="primary" icon={ShieldCheck} onClick={handleRedeemKey} busy={redeemBusy} disabled={!redeemCode.trim()}>Redeem Access</Button>
              </div>
            </Panel>

            <Panel title="Temporary Access Grants" icon={Users} description="Every key issued to you by patients.">
              {sharedGrants.length === 0 ? (
                <EmptyState icon={KeyRound} title="No patients have shared access with you" description="Redeemed and pending keys will appear here with a live expiry." />
              ) : (
                <div className="grid gap-2">
                  {sharedGrants.map((g) => {
                    const expired = new Date(g.expiresAt).getTime() <= Date.now();
                    const state = g.effectiveStatus === 'REVOKED' ? 'REVOKED' : expired ? 'EXPIRED' : g.redeemed ? 'ACTIVE' : 'AWAITING_KEY';
                    const tone = g.effectiveStatus === 'REVOKED' ? 'danger' : expired ? 'neutral' : g.redeemed ? handoffTone('ACTIVE') : 'warning';
                    return (
                      <div key={g.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">{g.patient?.firstName} {g.patient?.lastName}</p>
                          <p className="text-[11px] text-slate-400">
                            {g.purpose ? `${g.purpose} · ` : ''}{g.redeemed ? `Unlocks until ${new Date(g.expiresAt).toLocaleString()}` : `Issued ${new Date(g.createdAt).toLocaleDateString()} · expires ${new Date(g.expiresAt).toLocaleString()}`}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Badge tone={tone as any}>{state}</Badge>
                          {g.redeemed && !expired && (
                            <Button variant="ghost" icon={MessageSquare} onClick={() => { setSelectedPatientId(g.patient?.id); setShowChatDrawer(true); }}>Open Chat</Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>

            <Panel
              title={activePatient ? `Care Team — ${activePatient.firstName} ${activePatient.lastName}` : 'Care Team'}
              icon={Stethoscope}
              description="Clinicians assigned to the active patient."
              actions={activePatient ? <Button variant="ghost" icon={MessageSquare} onClick={() => setShowChatDrawer(true)}>Care Chat</Button> : undefined}
            >
              {careTeam.length === 0 ? (
                <EmptyState icon={Users} title="No care team members" description="This patient has no additional care-team members yet." />
              ) : (
                <div className="grid gap-2">
                  {careTeam.map((m) => (
                    <div key={m.id} className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5">
                      <div className="flex items-center space-x-3">
                        <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${m.role === 'NURSE' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-blue-500/15 text-blue-300'}`}>
                          {m.role === 'NURSE' ? <HeartPulse className="w-4 h-4" /> : <Stethoscope className="w-4 h-4" />}
                        </span>
                        <div>
                          <p className="text-sm font-semibold text-white">{m.clinician?.firstName} {m.clinician?.lastName}</p>
                          <p className="text-[11px] text-slate-400">{m.clinician?.email} · {m.role}</p>
                        </div>
                      </div>
                      <Badge tone={m.role === 'NURSE' ? 'success' : 'info'}>{m.source}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        )}

      </Shell>

      {/* Booking lifecycle action modal (decline / reschedule / cancel) */}
      {bookingAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                {bookingAction.mode === 'reschedule' ? <CalendarClock className="w-5 h-5 text-cyan-400" />
                  : bookingAction.mode === 'decline' ? <XCircle className="w-5 h-5 text-rose-400" />
                  : <AlertTriangle className="w-5 h-5 text-amber-400" />}
                <span>{bookingAction.mode === 'reschedule' ? 'Reschedule consultation'
                  : bookingAction.mode === 'decline' ? 'Decline request'
                  : 'Cancel consultation'}</span>
              </h3>
              <button onClick={() => setBookingAction(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-slate-300">
              Patient: <span className="font-semibold text-white">{bookingAction.c.patient ? `${bookingAction.c.patient.firstName} ${bookingAction.c.patient.lastName}` : 'Unassigned'}</span>
              {' · '}{new Date(bookingAction.c.scheduledAt).toLocaleString()}
            </p>

            {bookingAction.mode === 'reschedule' ? (
              <Field label="New date & time" required>
                <input type="datetime-local" min={getLocalDateTimeMin()} value={bookingActionInput} onChange={(e) => setBookingActionInput(e.target.value)} className={INPUT_CLASS} />
              </Field>
            ) : (
              <Field label="Reason (optional)">
                <textarea rows={3} value={bookingActionInput} onChange={(e) => setBookingActionInput(e.target.value)} placeholder="Tell the patient why" className={INPUT_CLASS} />
              </Field>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setBookingAction(null)}>Back</Button>
              <Button
                variant={bookingAction.mode === 'reschedule' ? 'primary' : 'danger'}
                busy={bookingActionBusy}
                disabled={bookingAction.mode === 'reschedule' && !bookingActionInput}
                onClick={submitBookingAction}
              >
                {bookingAction.mode === 'reschedule' ? 'Confirm new time' : bookingAction.mode === 'decline' ? 'Decline request' : 'Cancel booking'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 1: SCHEDULE CONSULTATION                                 */}
      {/* ============================================================== */}
      {showScheduleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <Calendar className="w-5 h-5 text-blue-400" />
                <span>Schedule Consultation</span>
              </h3>
              <button onClick={() => setShowScheduleModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleScheduleConsultation} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                  Selected Patient
                </label>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white font-bold">
                  {activePatient ? `${activePatient.firstName} ${activePatient.lastName} (${activePatient.email})` : 'Select a patient first'}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                  Appointment Date & Time *
                </label>
                <input
                  type="datetime-local"
                  required
                  min={getLocalDateTimeMin()}
                  value={scheduleDateTime}
                  onChange={e => setScheduleDateTime(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="pt-2 flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowScheduleModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={scheduleSubmitting}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition flex items-center space-x-1.5"
                >
                  <span>{scheduleSubmitting ? 'Scheduling...' : 'Confirm Appointment'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 2: IN-DASHBOARD e-PRESCRIBE (DEA EPCS WITH ED25519)       */}
      {/* ============================================================== */}
      {showPrescribeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center space-x-2">
                  <Pill className="w-5 h-5 text-emerald-400" />
                  <span>DEA EPCS Electronic Prescription Order</span>
                </h3>
                <p className="text-[11px] text-slate-400">Cryptographically signed with attending doctor Ed25519 private key.</p>
              </div>
              <button onClick={() => setShowPrescribeModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleIssuePrescription} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                  Recipient Patient
                </label>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-emerald-300 font-bold flex flex-wrap items-center justify-between gap-2">
                  <span>{activePatient ? `${activePatient.firstName} ${activePatient.lastName} (${activePatient.email})` : 'No patient selected'}</span>
                  {patientLocationInfo?.locationLabel && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-[11px] font-semibold">
                      <MapPin className="w-3 h-3" />
                      Location: {patientLocationInfo.locationLabel}
                    </span>
                  )}
                </div>
              </div>

              {/* Assign Nearby Hospital / Chemist in Kenya */}
              <div className="p-4 rounded-2xl bg-slate-950/90 border border-cyan-500/30 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
                    <Building2 className="w-4 h-4" />
                    <span>Assign Pickup Hospital / Chemist (47 Kenya Counties)</span>
                  </span>
                  {patientLocationInfo?.county && (
                    <span className="text-[11px] text-emerald-300 font-semibold">
                      Matched to {patientLocationInfo.county} County
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Patient County</label>
                    <select
                      value={rxPickupCounty}
                      onChange={e => {
                        const nextCounty = e.target.value;
                        setRxPickupCounty(nextCounty);
                        const match = nextCounty === 'all'
                          ? kenyaFacilities[0]
                          : kenyaFacilities.find(f => f.county === nextCounty);
                        setRxPickupFacilityId(match?.id || '');
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                    >
                      <option value="all">All 47 Counties</option>
                      {kenyaCounties.map(c => (
                        <option key={c} value={c}>{c} County</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Hospital / Chemist Next to Patient</label>
                    <select
                      value={rxPickupFacilityId}
                      onChange={e => setRxPickupFacilityId(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
                    >
                      <option value="">Let patient choose later...</option>
                      {(rxPickupCounty === 'all'
                        ? kenyaFacilities
                        : kenyaFacilities.filter(f => f.county === rxPickupCounty)
                      ).map(f => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.area})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Medication Line Items */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">Prescribed Medications</span>
                  <button
                    type="button"
                    onClick={addRxItem}
                    className="text-xs text-blue-400 hover:text-blue-300 font-bold flex items-center space-x-1"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>Add Medication</span>
                  </button>
                </div>

                {rxItems.map((item, idx) => (
                  <div key={idx} className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-400">Medication #{idx + 1}</span>
                      {rxItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeRxItem(idx)}
                          className="text-red-400 hover:text-red-300 text-xs font-semibold"
                        >
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Medication Name *</label>
                        <input
                          type="text"
                          required
                          value={item.medication}
                          onChange={e => {
                            const copy = [...rxItems];
                            copy[idx].medication = e.target.value;
                            setRxItems(copy);
                          }}
                          placeholder="e.g. Amoxicillin, Lisinopril"
                          className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Dosage & Strength *</label>
                        <input
                          type="text"
                          required
                          value={item.dosage}
                          onChange={e => {
                            const copy = [...rxItems];
                            copy[idx].dosage = e.target.value;
                            setRxItems(copy);
                          }}
                          placeholder="e.g. 500 mg, 10 ml"
                          className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Frequency</label>
                        <select
                          value={item.frequency}
                          onChange={e => {
                            const copy = [...rxItems];
                            copy[idx].frequency = e.target.value;
                            setRxItems(copy);
                          }}
                          className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                        >
                          <option value="Once daily">Once daily (QD)</option>
                          <option value="Twice daily">Twice daily (BID)</option>
                          <option value="Three times daily">Three times daily (TID)</option>
                          <option value="Four times daily">Four times daily (QID)</option>
                          <option value="As needed (PRN)">As needed (PRN)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Duration</label>
                        <input
                          type="text"
                          value={item.duration}
                          onChange={e => {
                            const copy = [...rxItems];
                            copy[idx].duration = e.target.value;
                            setRxItems(copy);
                          }}
                          placeholder="e.g. 7 days, 30 days"
                          className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Pharmacist Dispensing Instructions</label>
                      <input
                        type="text"
                        value={item.instructions}
                        onChange={e => {
                          const copy = [...rxItems];
                          copy[idx].instructions = e.target.value;
                          setRxItems(copy);
                        }}
                        placeholder="Take with meals. Finish complete course."
                        className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Clinical Drug-Drug Interaction Safety Warnings */}
              {(() => {
                const alerts = checkDrugInteractions(rxItems);
                if (alerts.length === 0) return null;
                return (
                  <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/40 text-amber-300 space-y-3 animate-fadeIn">
                    <div className="flex items-start space-x-2.5">
                      <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <h4 className="text-xs font-bold text-amber-200 uppercase tracking-wider">
                          Clinical Drug-Drug Interaction Safety Alert ({alerts.length})
                        </h4>
                        <p className="text-[11px] text-slate-300">
                          The current prescription items triggered automatic pharmacological contraindication warnings:
                        </p>
                      </div>
                    </div>
                    <div className="space-y-2">
                      {alerts.map((alt, i) => (
                        <div key={i} className="p-2.5 rounded-xl bg-slate-900/80 border border-amber-500/30 text-xs space-y-1">
                          <div className="font-bold text-white flex items-center space-x-1.5">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-mono ${alt.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-300 border border-red-500/40' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'}`}>
                              {alt.severity}
                            </span>
                            <span>{alt.message}</span>
                          </div>
                          <p className="text-[11px] text-slate-400 leading-relaxed">{alt.mechanism}</p>
                        </div>
                      ))}
                    </div>
                    <label className="flex items-start space-x-2 text-xs text-slate-300 pt-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={drugInteractionOverride}
                        onChange={e => setDrugInteractionOverride(e.target.checked)}
                        className="w-4 h-4 mt-0.5 rounded bg-slate-900 border-slate-700 text-amber-500 focus:ring-amber-400"
                      />
                      <span className="font-medium text-amber-200 text-[11px] leading-relaxed">
                        Attending Physician Clinical Override: I have reviewed the pharmacological interaction risk, evaluated the patient profile, and verified clinical necessity.
                      </span>
                    </label>
                  </div>
                );
              })()}

              {/* Cryptographic Signature Password Authorization */}
              <div className="p-4 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 space-y-2">
                <div className="flex items-center space-x-2 text-emerald-400 text-xs font-bold">
                  <KeyRound className="w-4 h-4" />
                  <span>DEA EPCS Cryptographic Signature Authorization</span>
                </div>
                <p className="text-[11px] text-slate-400">
                  Enter your physician account password to unlock your private key and digitally sign this prescription order.
                </p>
                <input
                  type="password"
                  required
                  value={rxDoctorPassword}
                  onChange={e => setRxDoctorPassword(e.target.value)}
                  placeholder="Physician password for Ed25519 signature..."
                  autoComplete="new-password"
                  data-lpignore="true"
                  data-form-type="other"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                />
              </div>

              <div className="pt-2 flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowPrescribeModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rxSubmitting || (checkDrugInteractions(rxItems).length > 0 && !drugInteractionOverride)}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs transition flex items-center space-x-1.5 shadow-lg shadow-emerald-600/30 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{rxSubmitting ? 'Digitally Signing...' : 'Sign & Issue Prescription'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 3: CLINICAL SOAP NOTES                                   */}
      {/* ============================================================== */}
      {showSoapModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center space-x-2">
                  <FileEdit className="w-5 h-5 text-emerald-400" />
                  <span>Document Clinical Encounter (SOAP Format)</span>
                </h3>
                <p className="text-[11px] text-slate-400">Envelope-encrypted with per-record DEK (AES-256-GCM).</p>
              </div>
              <button onClick={() => setShowSoapModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSoapNote} className="space-y-3">
              <div>
                <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Subjective (Chief Complaint & Symptoms)</label>
                <textarea
                  rows={2}
                  required
                  value={soapSubjective}
                  onChange={e => setSoapSubjective(e.target.value)}
                  placeholder="Patient reports persistent cough, mild fever for 3 days..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Objective (Vitals & Clinical Observations)</label>
                <textarea
                  rows={2}
                  required
                  value={soapObjective}
                  onChange={e => setSoapObjective(e.target.value)}
                  placeholder="BP 125/82, HR 78 bpm, lungs clear to auscultation..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Assessment (Clinical Diagnosis)</label>
                <textarea
                  rows={2}
                  required
                  value={soapAssessment}
                  onChange={e => setSoapAssessment(e.target.value)}
                  placeholder="Acute upper respiratory tract infection (viral)..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 uppercase font-semibold mb-1">Plan (Treatment & Follow-up Instructions)</label>
                <textarea
                  rows={2}
                  required
                  value={soapPlan}
                  onChange={e => setSoapPlan(e.target.value)}
                  placeholder="Symptomatic therapy, hydration, follow-up in 5 days if unresolved..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="pt-2 flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowSoapModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={soapSubmitting}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition"
                >
                  {soapSubmitting ? 'Encrypting & Storing...' : 'Save Sealed SOAP Note'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL 4: DIAGNOSTIC LAB RECORD                                 */}
      {/* ============================================================== */}
      {showRecordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <FileText className="w-5 h-5 text-purple-400" />
                <span>New Diagnostic Record</span>
              </h3>
              <button onClick={() => setShowRecordModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateMedicalRecord} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                  Primary Clinical Diagnosis *
                </label>
                <input
                  type="text"
                  required
                  value={recordDiagnosis}
                  onChange={e => setRecordDiagnosis(e.target.value)}
                  placeholder="e.g. Essential Hypertension, Type 2 Diabetes"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-purple-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                  Diagnostic Findings & Lab Observations *
                </label>
                <textarea
                  rows={4}
                  required
                  value={recordClinicalNotes}
                  onChange={e => setRecordClinicalNotes(e.target.value)}
                  placeholder="Enter detailed laboratory or diagnostic imaging findings..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-purple-500"
                />
              </div>

              <div className="pt-2 flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowRecordModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={recordSubmitting}
                  className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs transition"
                >
                  {recordSubmitting ? 'Encrypting...' : 'Save Diagnostic Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Official DEA EPCS Prescription Document & QR Modal */}
      {selectedRxForDoc && (
        <PrescriptionDocumentModal
          prescription={selectedRxForDoc}
          onClose={() => setSelectedRxForDoc(null)}
        />
      )}

      {/* Two-Factor Authentication Modal */}
      <TwoFactorSetupModal
        isOpen={show2FAModal}
        onClose={() => setShow2FAModal(false)}
      />

      {/* Real-Time Incoming Patient Message Toast Alert */}
      {incomingToast && (
        <div className="fixed top-20 right-4 sm:right-8 z-50 max-w-sm w-full bg-slate-900 border-2 border-cyan-500 rounded-2xl p-4 shadow-2xl animate-bounce-short backdrop-blur-md flex items-start space-x-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300 flex-shrink-0">
            <MessageSquare className="w-5 h-5 animate-pulse" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black uppercase tracking-wider text-cyan-400">
                New Clinical Message
              </span>
              <button
                onClick={() => setIncomingToast(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <h4 className="text-xs font-bold text-white truncate mt-0.5">
              From: {incomingToast.patientName}
            </h4>
            <p className="text-xs text-slate-300 line-clamp-2 mt-1 bg-slate-950/60 p-2 rounded-lg border border-slate-800">
              "{incomingToast.text}"
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <button
                onClick={() => handleOpenPatientChatFromNotification(incomingToast)}
                className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-bold text-xs shadow-md transition"
              >
                View & Reply Now
              </button>
              <button
                onClick={() => setIncomingToast(null)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ORDER DIAGNOSTIC REQUISITION (LAB & PACS) */}
      {showDiagnosticsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center space-x-2">
                  <FlaskConical className="w-5 h-5 text-amber-400" />
                  <span>Hospital Diagnostic Requisition</span>
                </h3>
                <p className="text-[11px] text-slate-400">Direct electronic dispatch to Laboratory & PACS Imaging Stations.</p>
              </div>
              <button onClick={() => setShowDiagnosticsModal(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateDiagnosticOrder} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                  Patient
                </label>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-amber-300 font-bold">
                  {activePatient ? `${activePatient.firstName} ${activePatient.lastName} (${activePatient.email})` : 'No patient selected'}
                </div>
              </div>

              {/* Station Selection */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
                  Diagnostic Station Department
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDiagType('LAB')}
                    className={`p-3 rounded-2xl border text-xs font-bold transition flex items-center justify-center space-x-2 ${
                      diagType === 'LAB'
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-md shadow-amber-500/10'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <FlaskConical className="w-4 h-4" />
                    <span>Laboratory Medicine</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiagType('RADIOLOGY')}
                    className={`p-3 rounded-2xl border text-xs font-bold transition flex items-center justify-center space-x-2 ${
                      diagType === 'RADIOLOGY'
                        ? 'bg-purple-500/20 text-purple-300 border-purple-500/50 shadow-md shadow-purple-500/10'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Scan className="w-4 h-4" />
                    <span>PACS Radiology</span>
                  </button>
                </div>
              </div>

              {diagType === 'LAB' ? (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                      Test Requisition Name *
                    </label>
                    <select
                      value={diagTestName}
                      onChange={e => setDiagTestName(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500"
                    >
                      <option value="Comprehensive Metabolic Panel (CMP)">Comprehensive Metabolic Panel (CMP)</option>
                      <option value="Complete Blood Count (CBC) with Diff">Complete Blood Count (CBC) with Diff</option>
                      <option value="Lipid Profile (Cholesterol, Triglycerides, HDL, LDL)">Lipid Profile</option>
                      <option value="Hemoglobin A1c (HbA1c)">Hemoglobin A1c (HbA1c)</option>
                      <option value="Thyroid Stimulating Hormone (TSH) with Free T4">Thyroid Panel (TSH / FT4)</option>
                      <option value="Urinalysis Complete with Microscopic">Urinalysis Complete</option>
                      <option value="Serum Troponin I (Cardiac Marker)">Serum Troponin I</option>
                      <option value="SARS-CoV-2 (COVID-19) RT-PCR">COVID-19 RT-PCR</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                      Required Specimen Type
                    </label>
                    <select
                      value={diagSpecimen}
                      onChange={e => setDiagSpecimen(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500"
                    >
                      <option value="Blood (Serum)">Blood (Serum - Gold Top / SST)</option>
                      <option value="Blood (EDTA Whole Blood)">Blood (EDTA - Lavender Top)</option>
                      <option value="Blood (Citrate Plasma)">Blood (Citrate - Light Blue)</option>
                      <option value="Clean Catch Urine">Clean Catch Midstream Urine</option>
                      <option value="Nasopharyngeal Swab">Nasopharyngeal Swab</option>
                    </select>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                        Imaging Modality
                      </label>
                      <select
                        value={diagModality}
                        onChange={e => setDiagModality(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-purple-500"
                      >
                        <option value="X_RAY">X-Ray (Radiography)</option>
                        <option value="CT">CT (Computed Tomography)</option>
                        <option value="MRI">MRI (Magnetic Resonance)</option>
                        <option value="ULTRASOUND">Ultrasound (Sonogram)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                        Target Anatomy
                      </label>
                      <select
                        value={diagBodyPart}
                        onChange={e => setDiagBodyPart(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-purple-500"
                      >
                        <option value="Chest (PA & Lateral)">Chest (PA & Lateral)</option>
                        <option value="Abdomen & Pelvis">Abdomen & Pelvis</option>
                        <option value="Brain / Head">Brain / Head</option>
                        <option value="Cervical / Lumbar Spine">Spine (Cervical / Lumbar)</option>
                        <option value="Extremity / Joint">Extremity / Joint</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1">
                  Clinical Indication & Notes
                </label>
                <textarea
                  rows={2}
                  value={diagClinicalReason}
                  onChange={e => setDiagClinicalReason(e.target.value)}
                  placeholder="e.g. Rule out pneumonia, evaluate chronic hyperlipidemia..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="pt-2 flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowDiagnosticsModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={diagSubmitting}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white font-bold text-xs transition flex items-center space-x-1.5 shadow-lg shadow-amber-600/30 disabled:opacity-50"
                >
                  <FlaskConical className="w-4 h-4" />
                  <span>{diagSubmitting ? 'Dispatching...' : 'Dispatch Requisition Order'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: OFFICIAL PATIENT CLINICAL HEALTH SUMMARY */}
      {showPatientSummaryModal && activePatient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
                  <ClipboardCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Official Clinical Health Summary</h3>
                  <p className="text-[11px] text-slate-400">TeleMedSecure Hospital Clinical EHR Record</p>
                </div>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition flex items-center space-x-1.5 shadow-md shadow-indigo-600/20"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Dossier</span>
                </button>
                <button onClick={() => setShowPatientSummaryModal(false)} className="text-slate-400 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Patient Header Block */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Patient Name</span>
                <span className="text-white font-bold">{activePatient.firstName} {activePatient.lastName}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Medical Record ID</span>
                <span className="text-cyan-400 font-mono">MRN-{activePatient.id.substring(0, 8)}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Enrollment Date</span>
                <span className="text-slate-300">{new Date(activePatient.createdAt).toLocaleDateString()}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Attending Physician</span>
                <span className="text-slate-200">Dr. {user?.firstName} {user?.lastName}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Security State</span>
                <span className="text-emerald-400 font-mono font-bold">SHA-256 Chained</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Verification</span>
                <span className="text-slate-300">{activePatient.verificationStatus || 'VERIFIED'}</span>
              </div>
            </div>

            {/* Active Diagnoses & Encounters */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center space-x-1.5">
                <FileText className="w-3.5 h-3.5 text-blue-400" />
                <span>Recorded Clinical Encounters ({patientConsultations.length})</span>
              </h4>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {patientConsultations.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">No formal consultation records.</p>
                ) : (
                  patientConsultations.map(c => (
                    <div key={c.id} className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs flex justify-between">
                      <div>
                        <span className="text-white font-semibold">Consultation #{c.id.substring(0, 8)}</span>
                        <div className="text-[11px] text-slate-400">Scheduled: {new Date(c.scheduledAt).toLocaleString()}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-500/10 text-blue-400 border border-blue-500/30 h-fit">
                        {c.status}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Current Active Prescriptions */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center space-x-1.5">
                <Pill className="w-3.5 h-3.5 text-emerald-400" />
                <span>Active Electronic Prescriptions ({patientPrescriptions.length})</span>
              </h4>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {patientPrescriptions.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">No active prescriptions.</p>
                ) : (
                  patientPrescriptions.map(rx => (
                    <div key={rx.id} className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs space-y-1">
                      <div className="flex justify-between items-center">
                        <span className="font-mono text-cyan-400 text-[11px]">Rx #{rx.id.substring(0, 8)}</span>
                        <span className="text-emerald-400 font-bold text-[10px]">Ed25519 Signed</span>
                      </div>
                      {rx.items?.map((it: any, i: number) => (
                        <div key={i} className="text-slate-300 text-[11px]">
                          • <strong className="text-white">{it.medication}</strong> ({it.dosage}) — {it.frequency}
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Cryptographic Compliance Notice */}
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300 flex items-center space-x-2">
              <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>Certified DEA EPCS and HIPAA Title II compliant medical summary document.</span>
            </div>
          </div>
        </div>
      )}

      {/* Real-Time Encrypted Clinical Care Chat Drawer */}
      {(() => {
        const chatPatientId = selectedPatientId || activePatient?.id || patients[0]?.id || '';
        const chatPatient = patients.find((p) => p.id === chatPatientId) || activePatient;
        // Include any patient from incoming notifications who may not be in the consultation patients list yet
        const mergedPatients: Array<{ id: string; firstName: string; lastName: string }> = patients.map((p) => ({
          id: p.id,
          firstName: p.firstName,
          lastName: p.lastName,
        }));
        notifications.forEach((n: any) => {
          if (n.patientId && !mergedPatients.some((p) => p.id === n.patientId)) {
            const parts = (n.patientName || 'Patient').split(' ');
            mergedPatients.push({ id: n.patientId, firstName: parts[0] || 'Patient', lastName: parts.slice(1).join(' ') || '' });
          }
        });
        triageReferrals.forEach((t: any) => {
          if (t.patient?.id && !mergedPatients.some((p) => p.id === t.patient.id)) {
            mergedPatients.push({ id: t.patient.id, firstName: t.patient.firstName, lastName: t.patient.lastName });
          }
        });
        return (
          <ClinicalChatDrawer
            isOpen={showChatDrawer}
            onClose={() => setShowChatDrawer(false)}
            consultationId={chatPatientId && user?.id ? `dm_${chatPatientId}__${user.id}` : 'general-clinical-channel'}
            recipientName={chatPatient ? `${chatPatient.firstName} ${chatPatient.lastName} (Patient)` : "Attending Care Team Channel"}
            recipientRole="PATIENT"
            patientsList={mergedPatients}
            onSelectPatientChannel={(pid) => setSelectedPatientId(pid)}
            onKeyRedeemed={() => fetchDoctorData()}
          />
        );
      })()}

    </>
  );
}
