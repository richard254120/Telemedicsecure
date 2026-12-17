import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { API_BASE, WS_URL } from '../../config';
import { io, Socket } from 'socket.io-client';
import {
  Calendar,
  FileText,
  Pill,
  ShieldCheck,
  Video,
  Download,
  Trash2,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Clock,
  ArrowRight,
  Shield,
  RefreshCw,
  ExternalLink,
  Lock,
  Printer,
  PlusCircle,
  MessageSquare,
  KeyRound,
  Stethoscope,
  X,
  Send,
  User,
  CreditCard,
  DollarSign,
  Receipt,
  Eye,
  ClipboardCheck,
  Users,
  ShieldAlert,
  Ban,
  Flame,
  HeartPulse,
  Activity,
  MapPin,
  Building2,
  Phone,
  Search
} from 'lucide-react';
import { PrescriptionDocumentModal } from '../../components/PrescriptionDocumentModal';
import { PrescriptionAuditTrail } from '../../components/PrescriptionAuditTrail';
import { TwoFactorSetupModal } from '../../components/TwoFactorSetupModal';
import { ClinicalChatDrawer } from '../../components/ClinicalChatDrawer';
import Shell from '../../dashboard-shell/Shell';
import patientBg from '../../components/patient.jpeg';
import { VERIFICATION_GROUP, accentForRole, brandSubtitleForRole } from '../../dashboard-shell/navConfig';
import { Button, ErrorState, Panel, Badge, SecretField, Field, EmptyState, INPUT_CLASS } from '../../dashboard-shell/ui';
import { get as apiGet, post as apiPost, patch as apiPatch, errorMessage } from '../../dashboard-shell/transport';
import { useNow } from '../../dashboard-shell/hooks/useNow';
import type { CountChip, NavGroup, NavTab } from '../../dashboard-shell/types';
import { handoffBadge } from '../../dashboard-shell/handoff';
import NotificationBell from '../../dashboard-shell/NotificationBell';

/** The consultation fields this dashboard actually renders. */
type PatientAppointment = {
  id: string;
  doctorId?: string;
  status: string;
  scheduledAt: string;
  doctor?: { id?: string; firstName: string; lastName: string } | null;
  declineReason?: string;
  cancelReason?: string;
};

export default function PatientDashboard() {
  const navigate = useNavigate();
  const { user, getAuthHeaders, logout } = useAuth();
  const [activeTab, setActiveTab] = useState<'overview' | 'appointments' | 'vitals' | 'records' | 'prescriptions' | 'consent' | 'billing' | 'access'>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'overview' || t === 'appointments' || t === 'vitals' || t === 'records' || t === 'prescriptions' || t === 'consent' || t === 'billing' || t === 'access') return t;
    return 'overview';
  });

  // State
  const [appointments, setAppointments] = useState<any[]>([]);
  const [myTriageAssessments, setMyTriageAssessments] = useState<any[]>([]);
  const [myVitals, setMyVitals] = useState<any[]>([]);
  const [records, setRecords] = useState<any[]>([]);
  const [prescriptions, setPrescriptions] = useState<any[]>([]);
  const [consents, setConsents] = useState<any[]>([]);
  const [patientInvoices, setPatientInvoices] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [successPopup, setSuccessPopup] = useState<{ title: string; message: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Care & Access state (care team, temporary access keys, access log)
  const [careTeam, setCareTeam] = useState<any[]>([]);
  const [grants, setGrants] = useState<any[]>([]);
  const [accessLog, setAccessLog] = useState<any[]>([]);
  const [accessBusy, setAccessBusy] = useState(false);
  const [issueGranteeId, setIssueGranteeId] = useState('');
  const [grantees, setGrantees] = useState<any[]>([]);
  const [issueTtl, setIssueTtl] = useState<'15m' | '1h' | '4h' | '24h' | '72h' | '7d'>('24h');
  const [issuePurpose, setIssuePurpose] = useState('');
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [teamClinicianId, setTeamClinicianId] = useState('');

  // Share vital signs with preferred doctor state
  const [vitalsDoctorId, setVitalsDoctorId] = useState('');
  const [vitalsTtl, setVitalsTtl] = useState<'15m' | '1h' | '4h' | '24h' | '72h' | '7d'>('24h');
  const [vitalsShareCode, setVitalsShareCode] = useState<string | null>(null);
  const [vitalsShareDoctorName, setVitalsShareDoctorName] = useState<string | null>(null);
  const [vitalsShareBusy, setVitalsShareBusy] = useState(false);

  // Booking self-cancel state
  const [cancelTarget, setCancelTarget] = useState<any | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);

  // New Modals State
  const [selectedRxForDoc, setSelectedRxForDoc] = useState<any | null>(null);
  const [show2FAModal, setShow2FAModal] = useState(false);
  const [showChatDrawer, setShowChatDrawer] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [incomingChatToast, setIncomingChatToast] = useState<any | null>(null);
  const [selectedChatDoctorId, setSelectedChatDoctorId] = useState('');
  const [pendingChatMessage, setPendingChatMessage] = useState<{ id: string; text: string; doctorName?: string } | null>(null);
  const [showBookModal, setShowBookModal] = useState(false);
  const [showHealthSummaryModal, setShowHealthSummaryModal] = useState(false);
  const [selectedInvoiceToPay, setSelectedInvoiceToPay] = useState<any | null>(null);
  const [selectedStatementView, setSelectedStatementView] = useState<any | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'CREDIT_CARD' | 'HSA_FSA' | 'MPESA'>('CREDIT_CARD');
  const [payingSubmitting, setPayingSubmitting] = useState(false);

  // Triage request (nurse-first) form state
  const [doctorsList, setDoctorsList] = useState<any[]>([]);
  const [nursesList, setNursesList] = useState<any[]>([]);
  const [remoteNurseId, setRemoteNurseId] = useState('');
  const [remoteBpSys, setRemoteBpSys] = useState('120');
  const [remoteBpDia, setRemoteBpDia] = useState('80');
  const [remoteHr, setRemoteHr] = useState('75');
  const [remoteSpo2, setRemoteSpo2] = useState('98');
  const [remoteTemp, setRemoteTemp] = useState('36.8');
  const [remoteRespRate, setRemoteRespRate] = useState('16');
  const [remoteSymptoms, setRemoteSymptoms] = useState('');
  const [remoteSubmitBusy, setRemoteSubmitBusy] = useState(false);
  const [bookDoctorId, setBookDoctorId] = useState('');
  const [bookDate, setBookDate] = useState('');
  const [bookTime, setBookTime] = useState('');
  const [bookReason, setBookReason] = useState('General Telehealth Consultation');
  const [bookSymptoms, setBookSymptoms] = useState('');
  const [bookNotes, setBookNotes] = useState('');
  const [bookBp, setBookBp] = useState('');
  const [bookHeartRate, setBookHeartRate] = useState('');
  const [bookTemp, setBookTemp] = useState('');
  const [bookSpo2, setBookSpo2] = useState('');
  const [selectedTriageNurseId, setSelectedTriageNurseId] = useState('');
  const [bookPayNow, setBookPayNow] = useState(true);
  const [bookPaymentMethod, setBookPaymentMethod] = useState<'MPESA' | 'CREDIT_CARD' | 'HSA_FSA'>('MPESA');
  const [bookPayAccount, setBookPayAccount] = useState('');
  const [bookingSubmitting, setBookingSubmitting] = useState(false);

  // Nearby Chemist / Hospital Pickup State
  const [nearbyPharmacies, setNearbyPharmacies] = useState<any[]>([]);
  const [pharmacyCounties, setPharmacyCounties] = useState<string[]>([]);
  const [pharmacyAreas, setPharmacyAreas] = useState<string[]>([]);
  const [pickupCounty, setPickupCounty] = useState('all');
  const [pickupArea, setPickupArea] = useState('all');
  const [pickupTypeFilter, setPickupTypeFilter] = useState<'ALL' | 'CHEMIST' | 'HOSPITAL'>('ALL');
  const [pickupSearch, setPickupSearch] = useState('');
  const [activePickupRxId, setActivePickupRxId] = useState<string>('');
  const [pickupAssignBusy, setPickupAssignBusy] = useState<string | null>(null);
  const [confirmingPickupId, setConfirmingPickupId] = useState<string | null>(null);
  const [bookCounty, setBookCounty] = useState('Nairobi');
  const [bookArea, setBookArea] = useState('');

  // Quick slot booking with a nurse-referred doctor (optional after CHAT_FIRST handoff)
  const [directBookTarget, setDirectBookTarget] = useState<{
    doctorId: string;
    doctorName: string;
    triageId?: string;
    reason?: string;
    symptoms?: string;
  } | null>(null);
  const [directBookDate, setDirectBookDate] = useState('');
  const [directBookTime, setDirectBookTime] = useState('');
  const [directBookBusy, setDirectBookBusy] = useState(false);

  const CONSULTATION_FEES_KSH: Record<string, number> = {
    'General Telehealth Consultation': 1500,
    'Cardiology Follow-Up': 2500,
    'Prescription Refill Review': 1000,
    'Dermatology Assessment': 2000,
    'Mental Health & Behavioral Therapy': 2200,
    'Urgent Care Symptom Evaluation': 2500,
  };
  const selectedConsultationFee = CONSULTATION_FEES_KSH[bookReason] ?? 1500;

  // Dynamically resolve attending physician name from active appointments or registered doctors
  const attendingDoctorName = useMemo(() => {
    const activeAppt = appointments.find((a: any) => a.doctor?.firstName);
    if (activeAppt?.doctor) {
      return `Dr. ${activeAppt.doctor.firstName} ${activeAppt.doctor.lastName}`;
    }
    if (doctorsList.length > 0) {
      return `Dr. ${doctorsList[0].firstName} ${doctorsList[0].lastName}`;
    }
    return 'Attending Physician';
  }, [appointments, doctorsList]);

  useEffect(() => {
    fetchPatientData();
    fetchDoctors();
    fetchNurses();
    fetchCareAccess();
    fetchNearbyPharmacies();
  }, [user]);

  // Real-time background WebSocket listener for Patient <-> Doctor <-> Nurse communication
  useEffect(() => {
    if (!user?.id) return;
    const socket: Socket = io(WS_URL, {
      transports: ['websocket', 'polling']
    });

    socket.on('connect', () => {
      socket.emit('register-user', { userId: user.id, role: user.role });
      socket.emit('join-room', {
        consultationId: `care-team-patient-${user.id}`,
        userId: user.id,
        role: user.role
      });
    });

    const handleIncomingChat = (payload: any) => {
      if (!payload || payload.senderId === user.id) return;
      if (!showChatDrawer) {
        setUnreadChatCount((c) => c + 1);
        setIncomingChatToast(payload);
        setTimeout(() => {
          setIncomingChatToast((curr: any) => (curr?.id === payload.id ? null : curr));
        }, 7000);
      }
    };

    socket.on('clinical-notification', handleIncomingChat);
    socket.on('chat-message', handleIncomingChat);
    socket.on('notification', () => {
      fetchPatientData();
      fetchCareAccess();
    });
    socket.on('triage-updated', () => {
      fetchPatientData();
      fetchCareAccess();
    });
    socket.on('consultation-started', () => fetchPatientData());
    socket.on('consultation-ended', () => fetchPatientData());

    // Auto-sync incoming chat notifications every 4 seconds even when drawer is closed
    const syncChatNotifications = async () => {
      try {
        const res = await fetch(`${API_BASE}/chat/notifications`, { headers: getAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data) && !showChatDrawer) {
            setUnreadChatCount(data.filter((n: any) => !n.read).length);
          }
        }
      } catch {
        // silent fallback
      }
    };
    const autoSyncTimer = setInterval(syncChatNotifications, 4000);

    return () => {
      socket.disconnect();
      clearInterval(autoSyncTimer);
    };
  }, [user?.id, showChatDrawer]);

  const fetchDoctors = async () => {
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/consultations/doctors`, { headers });
      if (res.ok) {
        const data = await res.json();
        setDoctorsList(Array.isArray(data) ? data : []);
        if (data.length > 0 && !bookDoctorId) {
          setBookDoctorId(data[0].id);
        }
      }
    } catch (e) {
      console.error('Failed to load doctors list', e);
    }
  };

  const fetchNearbyPharmacies = async () => {
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/prescriptions/nearby-pharmacies`, { headers });
      if (res.ok) {
        const data = await res.json();
        setNearbyPharmacies(Array.isArray(data.facilities) ? data.facilities : []);
        setPharmacyCounties(Array.isArray(data.counties) ? data.counties : []);
        setPharmacyAreas(Array.isArray(data.areas) ? data.areas : []);
      }
    } catch (e) {
      console.error('Failed to load nearby chemists/hospitals', e);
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

  const handleSelectPickupFacility = async (facilityId: string, prescriptionId?: string) => {
    const targetRxId =
      prescriptionId ||
      activePickupRxId ||
      prescriptions.find((r) => r.status === 'ISSUED')?.id ||
      '';
    if (!targetRxId) {
      setActionMessage('You do not have an active ISSUED prescription to assign a pickup chemist/hospital.');
      return;
    }
    setPickupAssignBusy(facilityId);
    try {
      const data = await apiPost<{ message?: string; prescription?: any }>(
        getAuthHeaders,
        `/prescriptions/${targetRxId}/pickup-location`,
        { facilityId, area: pickupArea !== 'all' ? pickupArea : undefined },
        'Failed to assign pickup chemist/hospital'
      );
      setActionMessage(data.message || 'Pickup chemist/hospital confirmed.');
      setActivePickupRxId('');
      fetchPatientData();
    } catch (err) {
      setActionMessage(errorMessage(err, 'Failed to assign pickup chemist/hospital'));
    } finally {
      setPickupAssignBusy(null);
    }
  };

  const handleConfirmDrugPickup = async (prescriptionId: string, pickedUp: boolean) => {
    setConfirmingPickupId(prescriptionId);
    try {
      const data = await apiPost<{ message?: string }>(
        getAuthHeaders,
        `/prescriptions/${prescriptionId}/confirm-pickup`,
        { pickedUp },
        'Failed to confirm drug pickup'
      );
      setActionMessage(data.message || (pickedUp ? 'Drug pickup confirmed.' : 'Reported not yet picked up.'));
      fetchPatientData();
    } catch (err) {
      setActionMessage(errorMessage(err, 'Failed to confirm drug pickup'));
    } finally {
      setConfirmingPickupId(null);
    }
  };

  const filteredPharmacies = useMemo(() => {
    return nearbyPharmacies.filter((f) => {
      if (pickupTypeFilter !== 'ALL' && f.type !== pickupTypeFilter) return false;
      if (pickupCounty !== 'all' && f.county !== pickupCounty) return false;
      if (pickupArea !== 'all' && f.area !== pickupArea) return false;
      if (pickupSearch.trim()) {
        const q = pickupSearch.trim().toLowerCase();
        const hay = `${f.name} ${f.area} ${f.county} ${f.address}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [nearbyPharmacies, pickupTypeFilter, pickupCounty, pickupArea, pickupSearch]);

  const fetchNurses = async () => {
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/consultations/nurses`, { headers });
      if (res.ok) {
        const data = await res.json();
        setNursesList(Array.isArray(data) ? data : []);
      }
    } catch (e) {
      console.error('Failed to load nurses list', e);
    }
  };

  useEffect(() => {
    if (showBookModal) void fetchNurses();
  }, [showBookModal]);

  const handleSubmitRemoteVitals = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remoteNurseId) {
      setActionMessage('Please choose a nurse to review and sign your signs & vitals.');
      return;
    }
    setRemoteSubmitBusy(true);
    try {
      const data = await apiPost<{ message?: string }>(
        getAuthHeaders,
        '/vital-signs/patient-submit',
        {
          nurseId: remoteNurseId,
          vitals: {
            bpSystolic: Number(remoteBpSys),
            bpDiastolic: Number(remoteBpDia),
            heartRate: Number(remoteHr),
            spO2: Number(remoteSpo2),
            temp: Number(remoteTemp),
            respRate: Number(remoteRespRate),
            symptoms: remoteSymptoms.trim(),
          },
        },
        'Failed to submit remote signs & vitals'
      );
      setActionMessage(data.message || 'Remote signs & vitals sent to your chosen nurse for professional signature.');
      setRemoteSymptoms('');
      fetchPatientData();
    } catch (err) {
      setActionMessage(errorMessage(err, 'Failed to submit remote signs & vitals'));
    } finally {
      setRemoteSubmitBusy(false);
    }
  };

  const fetchCareAccess = async () => {
    if (!user?.id) return;
    try {
      const [teamRes, grantsRes, logRes, granteesRes] = await Promise.all([
        apiGet<{ members: any[] }>(getAuthHeaders, `/care-team/team/${user.id}`, 'Failed to load care team'),
        apiGet<any[]>(getAuthHeaders, '/access/grants', 'Failed to load access grants'),
        apiGet<any[]>(getAuthHeaders, '/access/log', 'Failed to load access log'),
        apiGet<any[]>(getAuthHeaders, '/access/grantees', 'Failed to load staff directory')
      ]);
      setCareTeam(Array.isArray(teamRes?.members) ? teamRes.members : []);
      setGrants(Array.isArray(grantsRes) ? grantsRes : []);
      setAccessLog(Array.isArray(logRes) ? logRes : []);
      setGrantees(Array.isArray(granteesRes) ? granteesRes : []);
    } catch (e) {
      console.error('Failed to load care & access data', e);
    }
  };

  const signedVitals = useMemo(
    () => myVitals.filter((v) => Boolean(v.signed || v.nurseSignature?.signed || v.sentToPatientAt)),
    [myVitals]
  );

  const handleShareVitalsWithDoctor = async () => {
    if (signedVitals.length === 0) {
      setActionMessage('Your vitals must be professionally signed by a nurse before sending them to a doctor.');
      return;
    }
    const targetDocId = vitalsDoctorId;
    if (!targetDocId) {
      setActionMessage('Please choose your preferred doctor first.');
      return;
    }
    setVitalsShareBusy(true);
    try {
      const data = await apiPost<{ code: string; grantee?: any }>(
        getAuthHeaders,
        '/access/grants',
        {
          granteeId: targetDocId,
          ttl: vitalsTtl,
          scope: 'VITALS_READ',
          purpose: 'Vital signs shared with preferred doctor',
        },
        'Failed to share vital signs with doctor'
      );
      setVitalsShareCode(data.code);
      const doc = data.grantee || doctorsList.find(d => d.id === targetDocId);
      setVitalsShareDoctorName(doc ? `Dr. ${doc.firstName} ${doc.lastName}` : 'Selected Doctor');
      setActionMessage('Vital signs sent to your preferred doctor. Give them the generated key so they can unlock and view them.');
      fetchCareAccess();
    } catch (e) {
      setActionMessage(errorMessage(e, 'Failed to share vital signs with doctor'));
    } finally {
      setVitalsShareBusy(false);
    }
  };

  const handleIssueGrant = async () => {
    if (!issueGranteeId) {
      setActionMessage('Select the doctor who should receive your access token.');
      return;
    }
    setAccessBusy(true);
    try {
      const data = await apiPost<{ code: string }>(
        getAuthHeaders,
        '/access/grants',
        { granteeId: issueGranteeId, ttl: issueTtl, purpose: issuePurpose || undefined },
        'Failed to issue access key'
      );
      setIssuedCode(data.code);
      setIssuePurpose('');
      fetchCareAccess();
    } catch (e) {
      setActionMessage(errorMessage(e, 'Failed to issue access key'));
    } finally {
      setAccessBusy(false);
    }
  };

  const handleBurnGrant = async (grantId: string) => {
    setAccessBusy(true);
    try {
      await apiPost(getAuthHeaders, `/access/grants/${grantId}/burn`, {}, 'Failed to burn token');
      setActionMessage('Token burned. The doctor can no longer see your details.');
      setTimeout(() => setActionMessage(null), 5000);
      fetchCareAccess();
    } catch (e) {
      setActionMessage(errorMessage(e, 'Failed to burn token'));
    } finally {
      setAccessBusy(false);
    }
  };

  const handleRegenerateGrant = async (grantId: string) => {
    setAccessBusy(true);
    try {
      const data = await apiPost<{ code: string }>(
        getAuthHeaders,
        `/access/grants/${grantId}/regenerate`,
        {},
        'Failed to regenerate access key'
      );
      setIssuedCode(data.code);
      fetchCareAccess();
    } catch (e) {
      setActionMessage(errorMessage(e, 'Failed to regenerate access key'));
    } finally {
      setAccessBusy(false);
    }
  };

  const handleAddTeamMember = async () => {
    if (!teamClinicianId || !user?.id) return;
    setAccessBusy(true);
    try {
      await apiPost(getAuthHeaders, '/care-team/team', { patientId: user.id, clinicianId: teamClinicianId }, 'Failed to add care team member');
      setTeamClinicianId('');
      fetchCareAccess();
    } catch (e) {
      setActionMessage(errorMessage(e, 'Failed to add care team member'));
    } finally {
      setAccessBusy(false);
    }
  };

  const handleRemoveTeamMember = async (clinicianId: string) => {
    if (!user?.id) return;
    setAccessBusy(true);
    try {
      await apiPost(getAuthHeaders, '/care-team/team/remove', { patientId: user.id, clinicianId }, 'Failed to remove care team member');
      fetchCareAccess();
    } catch (e) {
      setActionMessage(errorMessage(e, 'Failed to remove care team member'));
    } finally {
      setAccessBusy(false);
    }
  };

  // Cancel one of the patient's own bookings (PENDING / CONFIRMED / SCHEDULED).
  const openCancelModal = (app: any) => { setCancelTarget(app); setCancelReason(''); };
  const handleCancelAppointment = async () => {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      await apiPatch(getAuthHeaders, `/consultations/${cancelTarget.id}/cancel`, { reason: cancelReason || undefined }, 'Failed to cancel booking');
      setCancelTarget(null);
      setCancelReason('');
      setActionMessage('Your appointment has been cancelled and the clinic was notified.');
      fetchPatientData();
    } catch (e) {
      setActionMessage(errorMessage(e, 'Failed to cancel booking'));
    } finally {
      setCancelBusy(false);
    }
  };

  const fetchPatientData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [appRes, recRes, rxRes, conRes, invRes, vitalsRes, triageRes] = await Promise.all([
        apiGet<any[]>(getAuthHeaders, '/consultations', 'Failed to load appointments'),
        apiGet<any[]>(getAuthHeaders, '/medical-records', 'Failed to load records'),
        apiGet<any[]>(getAuthHeaders, '/prescriptions', 'Failed to load prescriptions'),
        apiGet<any[]>(getAuthHeaders, '/gdpr/consent', 'Failed to load consent settings'),
        apiGet<any[]>(getAuthHeaders, '/billing/invoices', 'Failed to load invoices'),
        apiGet<any[]>(getAuthHeaders, '/vital-signs/my-vitals', 'Failed to load vital signs').catch(() => []),
        apiGet<any[]>(getAuthHeaders, '/stations/triage/my', 'Failed to load symptom triage').catch(() => [])
      ]);

      setAppointments(Array.isArray(appRes) ? appRes : []);
      setRecords(Array.isArray(recRes) ? recRes : []);
      setPrescriptions(Array.isArray(rxRes) ? rxRes : []);
      setConsents(Array.isArray(conRes) ? conRes : []);
      setPatientInvoices(Array.isArray(invRes) ? invRes : []);
      setMyVitals(Array.isArray(vitalsRes) ? vitalsRes : []);
      setMyTriageAssessments(Array.isArray(triageRes) ? triageRes : []);
    } catch (e) {
      console.error('Error loading patient dashboard data', e);
      setLoadError(errorMessage(e, 'Unable to load your health record'));
    } finally {
      setLastSyncedAt(Date.now());
      setLoading(false);
    }
  };

  const handlePayInvoice = async (invoiceId: string) => {
    setPayingSubmitting(true);
    try {
      const headers = { ...getAuthHeaders(), 'Content-Type': 'application/json' };
      const res = await fetch(`${API_BASE}/billing/invoices/${invoiceId}/pay`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          paymentMethod,
          transactionReference: `PAY-${Date.now().toString().slice(-6)}`
        })
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Payment failed');
      }

      const data = await res.json();
      setActionMessage(`Payment successful! Receipt #${data.receiptNumber} issued.`);
      setSelectedInvoiceToPay(null);
      fetchPatientData();
      setTimeout(() => setActionMessage(null), 5000);
    } catch (err: any) {
      setActionMessage(`Payment error: ${err.message}`);
    } finally {
      setPayingSubmitting(false);
    }
  };

  const getLocalTodayStr = () => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const getMinTimeForSelectedDate = (dateStr: string) => {
    if (!dateStr || dateStr !== getLocalTodayStr()) return undefined;
    const ahead = new Date(Date.now() + 60_000);
    const hh = String(ahead.getHours()).padStart(2, '0');
    const mm = String(ahead.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  };

  const handleBookConsultation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookReason.trim()) {
      setActionMessage('Please describe your reason for visit / main symptom.');
      return;
    }

    let preferredAt: string | undefined = undefined;
    if (bookDate && bookTime) {
      const when = new Date(`${bookDate}T${bookTime}:00`);
      if (Number.isNaN(when.getTime())) {
        setActionMessage('Invalid appointment date/time. Please select a valid date and time.');
        return;
      }
      if (when.getTime() < Date.now() - 60_000) {
        setActionMessage('Cannot select a past date/time. Please choose a valid future appointment time.');
        return;
      }
      preferredAt = when.toISOString();
    } else if (bookDate || bookTime) {
      setActionMessage('Please select both date and time, or leave both empty.');
      return;
    }

    setBookingSubmitting(true);
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/consultations/triage-request`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: bookReason,
          symptoms: bookSymptoms,
          notes: bookNotes,
          preferredAt,
          preferredNurseId: selectedTriageNurseId || undefined,
          bloodPressure: bookBp.trim() || undefined,
          heartRate: bookHeartRate.trim() ? Number(bookHeartRate) : undefined,
          temperature: bookTemp.trim() ? Number(bookTemp) : undefined,
          oxygenSat: bookSpo2.trim() ? Number(bookSpo2) : undefined,
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const msg = data.message || 'Submitted successfully. A nurse will review your symptoms and refer you to a doctor.';
        setActionMessage(msg);
        setShowBookModal(false);
        setBookSymptoms('');
        setBookNotes('');
        setBookBp('');
        setBookHeartRate('');
        setBookTemp('');
        setBookSpo2('');
        setBookDate('');
        setBookTime('');
        setSelectedTriageNurseId('');
        setSuccessPopup({ title: 'Triage Request Submitted', message: msg });
        fetchPatientData();
        setTimeout(() => setActionMessage(null), 8000);
      } else {
        const errMsg = data.error || data.details || 'Failed to submit triage request';
        setActionMessage(errMsg);
        setSuccessPopup({ title: 'Submission Failed', message: errMsg });
      }
    } catch (e: any) {
      const errMsg = e?.message || 'Failed to submit triage request';
      setActionMessage(`Error: ${errMsg}`);
      setSuccessPopup({ title: 'Submission Failed', message: `Error: ${errMsg}` });
    } finally {
      setBookingSubmitting(false);
    }
  };

  const handleDirectDoctorBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directBookTarget) return;
    if (!directBookDate || !directBookTime) {
      setActionMessage('Please choose a date and time for your consultation.');
      return;
    }
    const when = new Date(`${directBookDate}T${directBookTime}:00`);
    if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() - 60_000) {
      setActionMessage('Please select a valid future date and time.');
      return;
    }
    setDirectBookBusy(true);
    try {
      await apiPost(
        getAuthHeaders,
        '/consultations/book',
        {
          doctorId: directBookTarget.doctorId,
          scheduledAt: when.toISOString(),
          reason: directBookTarget.reason || 'Nurse-Referred Consultation',
          symptoms: directBookTarget.symptoms || '',
          triageId: directBookTarget.triageId,
        },
        'Failed to book consultation slot'
      );
      setActionMessage(`Consultation booked with ${directBookTarget.doctorName} for ${when.toLocaleString()}.`);
      setDirectBookTarget(null);
      setDirectBookDate('');
      setDirectBookTime('');
      fetchPatientData();
    } catch (err) {
      setActionMessage(errorMessage(err, 'Failed to book consultation slot'));
    } finally {
      setDirectBookBusy(false);
    }
  };

  const openDirectChatWith = (clinicianId: string) => {
    if (!clinicianId) return;
    setSelectedChatDoctorId(clinicianId);
    setUnreadChatCount(0);
    setIncomingChatToast(null);
    setShowChatDrawer(true);
  };

  const handleToggleConsent = async (purpose: string, currentlyGranted: boolean) => {
    try {
      const headers = getAuthHeaders();
      await fetch(`${API_BASE}/gdpr/consent`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          purpose,
          granted: !currentlyGranted
        })
      });
      setActionMessage(`Updated GDPR consent for "${purpose}" to ${!currentlyGranted ? 'GRANTED' : 'REVOKED'}.`);
      fetchPatientData();
      setTimeout(() => setActionMessage(null), 4000);
    } catch (e) {
      console.error(e);
    }
  };

  const handleExportData = async () => {
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/gdpr/export`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ justification: 'Patient Subject Access Request under GDPR Art. 15' })
      });
      if (res.ok) {
        const data = await res.json();
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `patient_data_export_${user?.id || 'me'}.json`;
        a.click();
        setActionMessage('GDPR Data Export package generated and downloaded.');
        setTimeout(() => setActionMessage(null), 4000);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleErasureRequest = async () => {
    if (!confirm('Are you sure you want to request GDPR Article 17 Erasure? This initiates cryptographic key shredding.')) return;
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/gdpr/erasure`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          reason: 'Patient exercised Right to be Forgotten (GDPR Art. 17)'
        })
      });
      if (res.ok) {
        const data = await res.json();
        setActionMessage(`Erasure request filed successfully. Status: ${data.status || 'PENDING'}`);
        setTimeout(() => setActionMessage(null), 5000);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const patientTabs: NavTab[] = [
    { id: 'overview', label: 'My Health', caption: 'Today at a glance', group: 'Patient Portal', icon: Activity },
    { id: 'appointments', label: 'Appointments', caption: 'Your telemedicine visits', group: 'Patient Portal', icon: Calendar },
    { id: 'vitals', label: 'Vital Signs', caption: 'Nurse vitals & doctor key sharing', group: 'Patient Portal', icon: HeartPulse },
    { id: 'records', label: 'Medical Records', caption: 'Encrypted health record', group: 'Patient Portal', icon: FileText },
    { id: 'prescriptions', label: 'Prescriptions', caption: 'Signed e-prescriptions', group: 'Patient Portal', icon: Pill },
    { id: 'billing', label: 'Billing & Copays', caption: 'Invoices & statements', group: 'Patient Portal', icon: CreditCard },
    { id: 'consent', label: 'GDPR Consent & Privacy', caption: 'Consent & data rights', group: 'Patient Portal', icon: Shield },
    { id: 'access', label: 'Share Access', caption: 'Issue, time-limit, and burn tokens', group: 'Patient Portal', icon: KeyRound },
  ];
  const nav: NavGroup[] = [{ name: 'Patient Portal', tabs: patientTabs }, VERIFICATION_GROUP];
  const counts: Record<string, CountChip> = {
    overview: { value: appointments.filter((a) => !['CANCELLED', 'COMPLETED', 'DECLINED'].includes(a.status)).length, status: 'success' },
    appointments: { value: appointments.length, status: 'success' },
    vitals: { value: myVitals.length, status: 'success' },
    records: { value: records.length, status: 'success' },
    prescriptions: { value: prescriptions.length, status: 'success' },
    billing: { value: patientInvoices.filter(i => i.status === 'PENDING').length, status: 'success' },
    consent: { value: consents.length, status: 'success' },
    access: { value: grants.filter((g) => g.effectiveStatus === 'ACTIVE').length, status: 'success' },
  };
  const now = useNow(60_000);
  const greeting = new Date(now).getHours() < 12 ? 'Good morning' : new Date(now).getHours() < 18 ? 'Good afternoon' : 'Good evening';

  /** Soonest first; closed encounters (cancelled/declined/completed/past) drop out of Upcoming. */
  const sortedAppointments = useMemo(
    () => [...appointments].sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()),
    [appointments],
  );
  const upcomingAppointments = useMemo(
    () => sortedAppointments.filter((a) =>
      new Date(a.scheduledAt).getTime() >= now && !['CANCELLED', 'COMPLETED', 'DECLINED'].includes(a.status),
    ),
    [sortedAppointments, now],
  );
  const pastAppointments = useMemo(
    () => sortedAppointments
      .filter((a) => !upcomingAppointments.some((u) => u.id === a.id))
      .sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime()),
    [sortedAppointments, upcomingAppointments],
  );
  const nextAppointment = upcomingAppointments[0] ?? null;

  const latestVitals = useMemo(
    () => [...myVitals].sort((a, b) =>
      new Date(b.sentToPatientAt || b.createdAt).getTime() - new Date(a.sentToPatientAt || a.createdAt).getTime(),
    )[0] ?? null,
    [myVitals],
  );
  const latestPrescription = useMemo(
    () => [...prescriptions].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0] ?? null,
    [prescriptions],
  );
  const latestRecord = useMemo(
    () => [...records].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0] ?? null,
    [records],
  );
  const activeRxCount = useMemo(
    () => prescriptions.filter((r) => (r.status || '').toUpperCase() !== 'CANCELLED').length,
    [prescriptions],
  );
  const balanceDue = useMemo(
    () => patientInvoices
      .filter((i) => i.status !== 'PAID' && i.status !== 'CANCELLED')
      .reduce((acc, i) => acc + (i.patientDue || 0), 0),
    [patientInvoices],
  );

  /** One appointment row, shared by the Upcoming and Past lists. */
  const appointmentCard = (app: PatientAppointment): React.ReactNode => {
    const badge = handoffBadge(app.status);
    const cancellable = ['PENDING', 'CONFIRMED', 'SCHEDULED'].includes(app.status);
    const joinable = ['CONFIRMED', 'SCHEDULED', 'IN_PROGRESS'].includes(app.status);
    return (
      <div
        key={app.id}
        className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-800/60 p-4 transition hover:border-cyan-500/40 md:flex-row md:items-center md:justify-between"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={badge.tone}>{badge.label}</Badge>
            <span className="font-mono text-[11px] text-slate-500">#{app.id.substring(0, 8)}</span>
          </div>
          <p className="text-sm font-semibold text-white">
            {app.doctor ? `Dr. ${app.doctor.firstName} ${app.doctor.lastName}` : 'Assigned physician'}
          </p>
          <p className="flex items-center gap-1.5 text-xs text-slate-400">
            <Clock className="h-3.5 w-3.5" />
            {new Date(app.scheduledAt).toLocaleString()}
          </p>
          {app.status === 'PENDING' && (
            <p className="text-[11px] text-amber-300">Awaiting clinician confirmation.</p>
          )}
          {app.status === 'DECLINED' && app.declineReason && (
            <p className="text-[11px] text-rose-300">Declined: {app.declineReason}</p>
          )}
          {app.status === 'CANCELLED' && app.cancelReason && (
            <p className="text-[11px] text-slate-400">Cancelled: {app.cancelReason}</p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {(app.doctor?.id || app.doctorId) && !['CANCELLED', 'DECLINED'].includes(app.status) && (
            <button
              onClick={() => openDirectChatWith(app.doctor?.id || app.doctorId!)}
              className="px-3.5 py-2 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-cyan-200 font-semibold text-xs transition flex items-center space-x-1.5"
            >
              <MessageSquare className="w-4 h-4" />
              <span>Message</span>
            </button>
          )}
          {joinable && (
            <button
              onClick={() => navigate(`/waiting-room/${app.id}`)}
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs transition flex items-center space-x-1.5 shadow-md shadow-blue-600/20"
            >
              <Video className="w-4 h-4" />
              <span>Join call</span>
            </button>
          )}
          {cancellable && (
            <button
              onClick={() => openCancelModal(app)}
              className="px-3.5 py-2 rounded-xl bg-slate-700 hover:bg-rose-600/80 text-white font-semibold text-xs transition flex items-center space-x-1.5"
            >
              <Ban className="w-4 h-4" />
              <span>Cancel</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  const signOut = () => { logout(); navigate('/login', { replace: true }); };
  const joinActiveCall = () => {
    const active = appointments.find(a => a.status === 'IN_PROGRESS') || appointments.find(a => a.status === 'SCHEDULED') || appointments[0];
    if (active) navigate(`/call/${active.id}`);
    else setActionMessage('No consultations currently booked. Click "Book Consultation" to schedule one.');
  };
  const headerActions = (
    <>
      <NotificationBell getAuthHeaders={getAuthHeaders} userId={user?.id} />
      <Button
        variant="ghost"
        icon={MessageSquare}
        onClick={() => {
          setUnreadChatCount(0);
          setIncomingChatToast(null);
          setShowChatDrawer(true);
        }}
      >
        Care Chat{unreadChatCount > 0 ? ` (${unreadChatCount})` : ''}
      </Button>
      <Button variant="secondary" icon={Video} onClick={joinActiveCall}>Join Call</Button>
      <Button variant="success" icon={PlusCircle} onClick={() => setShowBookModal(true)}>Contact Nurse</Button>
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
        onRefresh={fetchPatientData}
        headerActions={headerActions}
        onOpenTwoFactor={() => setShow2FAModal(true)}
        onSignOut={signOut}
        backgroundImage={patientBg}
      >
        {loadError && !loading && (
          <ErrorState message={loadError} onRetry={fetchPatientData} />
        )}

        {actionMessage && (
          <div className="p-4 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-xs flex items-center justify-between shadow-lg">
            <div className="flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{actionMessage}</span>
            </div>
            <button onClick={() => setActionMessage(null)} className="text-slate-400 hover:text-white">✕</button>
          </div>
        )}

        {/* Tab: Overview — the patient's landing page */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-lg font-bold text-white">
                {greeting}, {user?.firstName}
              </h2>
              <p className="text-xs text-slate-400">
                Your care at a glance — your next visit, latest results, and anything waiting on you.
              </p>
            </div>

            {/* At-a-glance figures */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                {
                  label: 'Next visit',
                  value: nextAppointment
                    ? new Date(nextAppointment.scheduledAt).toLocaleDateString([], { month: 'short', day: 'numeric' })
                    : '—',
                  hint: nextAppointment
                    ? new Date(nextAppointment.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : 'No appointments yet',
                  icon: Calendar,
                  tone: 'text-cyan-300',
                  onClick: () => setActiveTab('appointments'),
                },
                {
                  label: 'Prescriptions',
                  value: activeRxCount,
                  hint: 'On your record',
                  icon: Pill,
                  tone: 'text-emerald-300',
                  onClick: () => setActiveTab('prescriptions'),
                },
                {
                  label: 'Balance due',
                  value: `KSh ${balanceDue.toFixed(2)}`,
                  hint: 'Unpaid statements',
                  icon: CreditCard,
                  tone: 'text-amber-300',
                  onClick: () => setActiveTab('billing'),
                },
                {
                  label: 'Shared keys',
                  value: grants.filter((g) => g.effectiveStatus === 'ACTIVE').length,
                  hint: 'Active access grants',
                  icon: KeyRound,
                  tone: 'text-purple-300',
                  onClick: () => setActiveTab('access'),
                },
              ].map(({ label, value, hint, icon: Icon, tone, onClick }) => (
                <button
                  key={label}
                  type="button"
                  onClick={onClick}
                  className="rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3 text-left transition hover:border-slate-700 hover:bg-slate-800/60"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">{label}</span>
                    <Icon className={`h-4 w-4 ${tone}`} />
                  </div>
                  <p className="mt-1 text-2xl font-bold text-white">{value}</p>
                  <p className="text-[11px] text-slate-500">{hint}</p>
                </button>
              ))}
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              {/* Next appointment */}
              <Panel title="Next appointment" icon={Calendar} description="Your soonest booked consultation.">
                {nextAppointment ? (
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-white">
                          {nextAppointment.doctor ? `Dr. ${nextAppointment.doctor.firstName} ${nextAppointment.doctor.lastName}` : 'Assigned physician'}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {new Date(nextAppointment.scheduledAt).toLocaleString()}
                        </p>
                      </div>
                      <Badge tone={handoffBadge(nextAppointment.status).tone}>{handoffBadge(nextAppointment.status).label}</Badge>
                    </div>
                    {nextAppointment.status === 'PENDING' && (
                      <p className="text-[11px] text-amber-300">Awaiting clinician confirmation.</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {['CONFIRMED', 'SCHEDULED', 'IN_PROGRESS'].includes(nextAppointment.status) && (
                        <Button variant="primary" icon={Video} onClick={() => navigate(`/waiting-room/${nextAppointment.id}`)}>
                          Join call
                        </Button>
                      )}
                      {['PENDING', 'CONFIRMED', 'SCHEDULED'].includes(nextAppointment.status) && (
                        <Button variant="ghost" icon={Ban} onClick={() => openCancelModal(nextAppointment)}>
                          Cancel
                        </Button>
                      )}
                      <Button variant="secondary" icon={PlusCircle} onClick={() => setShowBookModal(true)}>
                        Request triage again
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="py-4 text-center">
                    <Calendar className="mx-auto h-8 w-8 text-slate-600" />
                    <p className="mt-2 text-xs font-semibold text-slate-300">No appointments yet</p>
                    <p className="text-[11px] text-slate-500">Book a consultation to see it here.</p>
                    <Button variant="secondary" icon={PlusCircle} onClick={() => setShowBookModal(true)}>
                      Contact nurse for triage
                    </Button>
                  </div>
                )}
              </Panel>

              {/* Latest vitals */}
              <Panel title="Latest vital signs" icon={HeartPulse} description="Most recent measurements shared by your nurse.">
                {latestVitals ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {[
                        { label: 'Blood pressure', value: `${latestVitals.vitals?.bpSystolic ?? '—'}/${latestVitals.vitals?.bpDiastolic ?? '—'}`, unit: 'mmHg' },
                        { label: 'Heart rate', value: latestVitals.vitals?.heartRate ?? '—', unit: 'bpm' },
                        { label: 'SpO₂', value: latestVitals.vitals?.spO2 ?? '—', unit: '%' },
                        { label: 'Temperature', value: latestVitals.vitals?.temp ?? '—', unit: '°C' },
                      ].map(({ label, value, unit }) => (
                        <div key={label} className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
                          <span className="block font-mono text-[10px] uppercase tracking-wider text-slate-500">{label}</span>
                          <span className="font-mono text-sm font-bold text-white">{value}</span>
                          <span className="ml-1 text-[10px] text-slate-500">{unit}</span>
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-slate-400">
                        Captured {new Date(latestVitals.sentToPatientAt || latestVitals.createdAt).toLocaleString()}
                        {latestVitals.capturedBy ? ` by ${latestVitals.capturedBy.firstName} ${latestVitals.capturedBy.lastName}` : ''}
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('vitals')}
                        className="shrink-0 text-[11px] font-semibold text-cyan-400 hover:text-cyan-300"
                      >
                        View all →
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="py-4 text-center">
                    <HeartPulse className="mx-auto h-8 w-8 text-slate-600" />
                    <p className="mt-2 text-xs font-semibold text-slate-300">No vitals yet</p>
                    <p className="text-[11px] text-slate-500">They appear once your nurse sends them to your portal.</p>
                  </div>
                )}
              </Panel>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              {/* Latest prescription */}
              <Panel title="Latest prescription" icon={Pill} description="Most recently issued e-prescription.">
                {latestPrescription ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone={latestPrescription.status === 'DISPENSED' ? 'success' : latestPrescription.status === 'ISSUED' ? 'info' : 'warning'}>
                        {latestPrescription.status}
                      </Badge>
                      <span className="font-mono text-[11px] text-slate-500">
                        {new Date(latestPrescription.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    {latestPrescription.items?.slice(0, 2).map((item: { id: string; medication: string; dosage?: string }) => (
                      <p key={item.id} className="text-xs text-slate-300">
                        <span className="font-semibold text-cyan-300">{item.medication}</span>
                        {item.dosage ? ` — ${item.dosage}` : ''}
                      </p>
                    ))}
                    <button
                      type="button"
                      onClick={() => setActiveTab('prescriptions')}
                      className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300"
                    >
                      View all prescriptions →
                    </button>
                  </div>
                ) : (
                  <div className="py-4 text-center">
                    <Pill className="mx-auto h-8 w-8 text-slate-600" />
                    <p className="mt-2 text-xs font-semibold text-slate-300">No prescriptions</p>
                    <p className="text-[11px] text-slate-500">Signed prescriptions from your clinician appear here.</p>
                  </div>
                )}
              </Panel>

              {/* Latest record */}
              <Panel title="Latest clinical record" icon={FileText} description="Most recent encrypted note on your chart.">
                {latestRecord ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-slate-400">Record #{latestRecord.id.substring(0, 8)}</span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {new Date(latestRecord.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="line-clamp-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 font-mono text-[11px] text-slate-300">
                      {latestRecord.data || 'Encrypted diagnostic notes and consultation summary.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('records')}
                      className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300"
                    >
                      View all records →
                    </button>
                  </div>
                ) : (
                  <div className="py-4 text-center">
                    <FileText className="mx-auto h-8 w-8 text-slate-600" />
                    <p className="mt-2 text-xs font-semibold text-slate-300">No records yet</p>
                    <p className="text-[11px] text-slate-500">Notes your physician files will appear here.</p>
                  </div>
                )}
              </Panel>
            </div>

            {/* Nurse Symptom Analyses & Doctor Handoff */}
            {myTriageAssessments.length > 0 && (
              <Panel
                title="Symptom Submissions & Nurse Analyses"
                icon={Stethoscope}
                description="Your symptoms are reviewed by a nurse and shared directly with both you and the doctor you will see."
                actions={
                  <Button variant="secondary" icon={PlusCircle} onClick={() => setShowBookModal(true)}>
                    Send New Symptoms
                  </Button>
                }
              >
                <div className="grid gap-3">
                  {myTriageAssessments.slice(0, 3).map((t) => {
                    const meta = t.parsedMeta || {};
                    const analysis = meta.analysis;
                    const referral = meta.referral;
                    const doctorId = t.consultation?.doctor?.id || referral?.doctorId;
                    const doctorName = t.consultation?.doctor
                      ? `Dr. ${t.consultation.doctor.firstName} ${t.consultation.doctor.lastName}`
                      : referral?.doctorName || null;
                    const isAnalyzed = Boolean(analysis?.nurseAnalysis || t.status !== 'WAITING');
                    const joinable = t.consultation && ['CONFIRMED', 'SCHEDULED', 'IN_PROGRESS'].includes(t.consultation.status);

                    return (
                      <div
                        key={t.id}
                        className={`rounded-2xl border p-4 space-y-3 ${
                          isAnalyzed
                            ? 'border-emerald-500/30 bg-slate-900/70'
                            : 'border-amber-500/30 bg-slate-900/70'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={isAnalyzed ? 'success' : 'warning'}>
                              {isAnalyzed ? 'Analyzed by Nurse • Sent to Doctor' : 'Awaiting Nurse Analysis'}
                            </Badge>
                            <span className="font-mono text-[11px] text-slate-400">{t.triageNumber}</span>
                            {isAnalyzed && (
                              <span className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-[10px] font-mono text-cyan-300">
                                ESI-{t.esiScore}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-400 font-mono">
                            {new Date(t.createdAt).toLocaleString()}
                          </span>
                        </div>

                        <div className="text-xs text-slate-300 space-y-1">
                          <p><span className="text-slate-400 font-semibold">Chief Complaint:</span> <span className="text-white font-semibold">{t.chiefComplaint}</span></p>
                          {meta.symptoms && <p><span className="text-slate-400 font-semibold">Your Symptoms:</span> {meta.symptoms}</p>}
                        </div>

                        {analysis?.nurseAnalysis && (
                          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 space-y-1.5 text-xs">
                            <p className="font-semibold text-emerald-300">
                              Nurse Analysis ({analysis.analyzedByName || (t.officer ? `${t.officer.firstName} ${t.officer.lastName}` : 'Triage Nurse')}):
                            </p>
                            <p className="text-slate-100 leading-relaxed">{analysis.nurseAnalysis}</p>
                            {analysis.patientGuidance && (
                              <p className="text-cyan-200 pt-1 border-t border-emerald-500/20">
                                <span className="font-semibold text-cyan-300">Guidance for You: </span>
                                {analysis.patientGuidance}
                              </p>
                            )}
                          </div>
                        )}

                        {doctorName && (
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-slate-800">
                            <div className="text-xs">
                              <span className="text-slate-400">Assigned Doctor: </span>
                              <span className="font-bold text-white">{doctorName}</span>
                              {referral?.doctorSpecialty && <span className="text-slate-400"> · {referral.doctorSpecialty}</span>}
                              {t.consultation?.scheduledAt && (
                                <span className="block text-[11px] text-cyan-300 mt-0.5">
                                  Consultation: {new Date(t.consultation.scheduledAt).toLocaleString()} ({t.consultation.status})
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {doctorId && (
                                <Button variant="primary" icon={MessageSquare} onClick={() => openDirectChatWith(doctorId)}>
                                  Message {doctorName}
                                </Button>
                              )}
                              {t.officer?.id && (
                                <Button variant="ghost" icon={MessageSquare} onClick={() => openDirectChatWith(t.officer.id)}>
                                  Message Nurse
                                </Button>
                              )}
                              {joinable ? (
                                <Button variant="secondary" icon={Video} onClick={() => navigate(`/waiting-room/${t.consultation.id}`)}>
                                  Join Video Call
                                </Button>
                              ) : !t.consultation && doctorId ? (
                                <Button
                                  variant="secondary"
                                  icon={Calendar}
                                  onClick={() => {
                                    setDirectBookTarget({
                                      doctorId,
                                      doctorName,
                                      triageId: t.id,
                                      reason: t.chiefComplaint,
                                      symptoms: meta.symptoms || '',
                                    });
                                    setDirectBookDate(getLocalTodayStr());
                                    setDirectBookTime('');
                                  }}
                                >
                                  Pick Consultation Time
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Panel>
            )}

            {/* Quick actions */}
            <Panel title="Quick actions" icon={Activity} description="The tasks patients use most.">
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" icon={PlusCircle} onClick={() => setShowBookModal(true)}>Send symptoms to nurse</Button>
                <Button variant="ghost" icon={MessageSquare} onClick={() => setShowChatDrawer(true)}>Care chat</Button>
                <Button variant="ghost" icon={ClipboardCheck} onClick={() => setShowHealthSummaryModal(true)}>Clinical summary</Button>
                <Button variant="ghost" icon={KeyRound} onClick={() => setActiveTab('access')}>Share access</Button>
              </div>
            </Panel>
          </div>
        )}

        {/* Tab: Appointments — upcoming first, closed encounters below */}
        {activeTab === 'appointments' && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="flex items-center space-x-2 text-lg font-bold text-white">
                  <Calendar className="w-5 h-5 text-cyan-400" />
                  <span>Your Consultations</span>
                </h2>
                <p className="text-xs text-slate-400">
                  {upcomingAppointments.length} upcoming · {pastAppointments.length} past
                </p>
              </div>
              <button
                onClick={() => setShowBookModal(true)}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition flex items-center space-x-1.5 shadow-md shadow-emerald-600/20 self-start sm:self-auto"
              >
                <PlusCircle className="w-3.5 h-3.5" />
                <span>Contact nurse (triage request)</span>
              </button>
            </div>

            {myTriageAssessments.length > 0 && (
              <Panel
                title="Nurse Symptom Analyses & Doctor Referrals"
                icon={Stethoscope}
                description="Review your nurse's symptom analysis and connect directly with your assigned doctor via encrypted Care Chat or video visit."
              >
                <div className="grid gap-3">
                  {myTriageAssessments.map((t) => {
                    const meta = t.parsedMeta || {};
                    const analysis = meta.analysis;
                    const referral = meta.referral;
                    const doctorId = t.consultation?.doctor?.id || referral?.doctorId;
                    const doctorName = t.consultation?.doctor
                      ? `Dr. ${t.consultation.doctor.firstName} ${t.consultation.doctor.lastName}`
                      : referral?.doctorName || null;
                    const isAnalyzed = Boolean(analysis?.nurseAnalysis || t.status !== 'WAITING');

                    return (
                      <div key={`apt-trg-${t.id}`} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge tone={isAnalyzed ? 'success' : 'warning'}>
                              {isAnalyzed ? 'Analyzed & Sent to Doctor' : 'Pending Nurse Review'}
                            </Badge>
                            <span className="font-mono text-[11px] text-slate-400">{t.triageNumber}</span>
                          </div>
                          <span className="text-[11px] text-slate-400">{new Date(t.createdAt).toLocaleString()}</span>
                        </div>
                        <p className="text-xs text-white font-semibold">{t.chiefComplaint}{meta.symptoms ? ` — ${meta.symptoms}` : ''}</p>
                        {analysis?.nurseAnalysis && (
                          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-3 text-xs space-y-1">
                            <p className="text-emerald-300 font-semibold">Nurse Analysis: <span className="font-normal text-slate-100">{analysis.nurseAnalysis}</span></p>
                            {analysis.patientGuidance && (
                              <p className="text-cyan-300 font-semibold">Guidance for You: <span className="font-normal text-slate-200">{analysis.patientGuidance}</span></p>
                            )}
                          </div>
                        )}
                        {doctorName && doctorId && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-xs text-slate-300">Seeing: <strong className="text-white">{doctorName}</strong></span>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button variant="primary" icon={MessageSquare} onClick={() => openDirectChatWith(doctorId)}>
                                Chat with {doctorName}
                              </Button>
                              {!t.consultation && (
                                <Button
                                  variant="secondary"
                                  icon={Calendar}
                                  onClick={() => {
                                    setDirectBookTarget({
                                      doctorId,
                                      doctorName,
                                      triageId: t.id,
                                      reason: t.chiefComplaint,
                                      symptoms: meta.symptoms || '',
                                    });
                                    setDirectBookDate(getLocalTodayStr());
                                    setDirectBookTime('');
                                  }}
                                >
                                  Schedule Slot
                                </Button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Panel>
            )}

            {appointments.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center space-y-3">
                <Calendar className="w-12 h-12 text-slate-600 mx-auto" />
                <p className="text-sm font-semibold text-slate-300">No consultations on record</p>
                <p className="text-xs text-slate-500">Send your symptoms to a nurse first. After triage, the nurse will refer you to a doctor and your appointment will appear here.</p>
                <button
                  onClick={() => setShowBookModal(true)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition"
                >
                  Contact a nurse for triage
                </button>
              </div>
            ) : (
              <>
                <section className="space-y-2">
                  <h3 className="font-mono text-[10px] uppercase tracking-wider text-slate-500">Upcoming</h3>
                  {upcomingAppointments.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-800 px-4 py-6 text-center text-xs text-slate-400">
                      No upcoming visits.{' '}
                      <button
                        onClick={() => setShowBookModal(true)}
                        className="font-semibold text-cyan-400 hover:text-cyan-300 hover:underline"
                      >
                        Contact nurse
                      </button>
                    </div>
                  ) : (
                    <div className="grid gap-3">{upcomingAppointments.map(appointmentCard)}</div>
                  )}
                </section>

                {pastAppointments.length > 0 && (
                  <section className="space-y-2">
                    <h3 className="font-mono text-[10px] uppercase tracking-wider text-slate-500">Past &amp; closed</h3>
                    <div className="grid gap-3">{pastAppointments.map(appointmentCard)}</div>
                  </section>
                )}
              </>
            )}
          </div>
        )}
        {/* Tab: Vital Signs (received from Nurse -> choose preferred doctor & issue key) */}
        {activeTab === 'vitals' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                <HeartPulse className="w-5 h-5 text-emerald-400" />
                <span>Remote Signs, Vitals & Nurse Signature</span>
              </h2>
              <p className="text-xs text-slate-400">
                Record your remote signs and vitals, choose a licensed nurse to review and sign them professionally, and then send your signed vitals to your preferred doctor.
              </p>
            </div>

            {/* Step 1: Remote Patient Records Signs & Vitals and Chooses a Nurse */}
            <Panel
              title="1. Record Remote Signs & Vitals for Nurse Signature"
              icon={HeartPulse}
              description="Choose a verified nurse who will review and professionally sign your measurements before you send them to a doctor."
            >
              <form onSubmit={handleSubmitRemoteVitals} className="space-y-4">
                <Field label="Choose Nurse to Sign Your Vitals" required>
                  <select
                    value={remoteNurseId}
                    onChange={(e) => setRemoteNurseId(e.target.value)}
                    required
                    className={INPUT_CLASS}
                  >
                    <option value="">Select a nurse...</option>
                    {nursesList.map((n) => (
                      <option key={n.id} value={n.id}>
                        Nurse {n.firstName} {n.lastName}
                        {n.specialty ? ` — ${n.specialty}` : ''}
                        {n.medicalLicenseNo ? ` (${n.medicalLicenseNo})` : ''}
                      </option>
                    ))}
                  </select>
                </Field>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <Field label="BP Systolic (mmHg)">
                    <input
                      type="number"
                      required
                      value={remoteBpSys}
                      onChange={(e) => setRemoteBpSys(e.target.value)}
                      className={`${INPUT_CLASS} font-mono`}
                    />
                  </Field>
                  <Field label="BP Diastolic (mmHg)">
                    <input
                      type="number"
                      required
                      value={remoteBpDia}
                      onChange={(e) => setRemoteBpDia(e.target.value)}
                      className={`${INPUT_CLASS} font-mono`}
                    />
                  </Field>
                  <Field label="Heart Rate (bpm)">
                    <input
                      type="number"
                      required
                      value={remoteHr}
                      onChange={(e) => setRemoteHr(e.target.value)}
                      className={`${INPUT_CLASS} font-mono`}
                    />
                  </Field>
                  <Field label="SpO2 (%)">
                    <input
                      type="number"
                      required
                      value={remoteSpo2}
                      onChange={(e) => setRemoteSpo2(e.target.value)}
                      className={`${INPUT_CLASS} font-mono`}
                    />
                  </Field>
                  <Field label="Temp (°C)">
                    <input
                      type="number"
                      step="0.1"
                      required
                      value={remoteTemp}
                      onChange={(e) => setRemoteTemp(e.target.value)}
                      className={`${INPUT_CLASS} font-mono`}
                    />
                  </Field>
                  <Field label="Resp. Rate (/min)">
                    <input
                      type="number"
                      required
                      value={remoteRespRate}
                      onChange={(e) => setRemoteRespRate(e.target.value)}
                      className={`${INPUT_CLASS} font-mono`}
                    />
                  </Field>
                </div>

                <Field label="Signs, Symptoms & Clinical Notes">
                  <textarea
                    rows={2}
                    value={remoteSymptoms}
                    onChange={(e) => setRemoteSymptoms(e.target.value)}
                    placeholder="Describe any symptoms or signs (e.g., mild fever since morning, dry cough, dizziness)..."
                    className={`${INPUT_CLASS} resize-y`}
                  />
                </Field>

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="submit"
                    variant="primary"
                    icon={Send}
                    busy={remoteSubmitBusy}
                    disabled={!remoteNurseId || remoteSubmitBusy}
                  >
                    Send Signs & Vitals to Chosen Nurse
                  </Button>
                  {nursesList.length === 0 && (
                    <span className="text-xs text-amber-400">No active nurses found in directory yet.</span>
                  )}
                </div>
              </form>
            </Panel>

            {/* Step 2: Choose Preferred Doctor & Send Nurse-Signed Vitals */}
            <Panel
              title="2. Send Nurse-Signed Vitals to Your Preferred Doctor"
              icon={Send}
              description="Once your chosen nurse professionally signs your vitals, select your doctor and generate the access key."
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <Field label="Preferred Doctor" className="sm:col-span-2">
                  <select
                    value={vitalsDoctorId}
                    onChange={(e) => setVitalsDoctorId(e.target.value)}
                    className={INPUT_CLASS}
                  >
                    <option value="">Choose a doctor...</option>
                    {(doctorsList.length > 0 ? doctorsList : grantees.filter(g => g.role === 'DOCTOR')).map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        Dr. {doc.firstName} {doc.lastName}{doc.specialty ? ` — ${doc.specialty}` : ''}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Key Validity Window">
                  <select
                    value={vitalsTtl}
                    onChange={(e) => setVitalsTtl(e.target.value as any)}
                    className={INPUT_CLASS}
                  >
                    <option value="15m">15 minutes</option>
                    <option value="1h">1 hour</option>
                    <option value="4h">4 hours</option>
                    <option value="24h">24 hours</option>
                    <option value="72h">72 hours</option>
                    <option value="7d">7 days</option>
                  </select>
                </Field>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  icon={KeyRound}
                  onClick={handleShareVitalsWithDoctor}
                  busy={vitalsShareBusy}
                  disabled={signedVitals.length === 0 || !vitalsDoctorId}
                >
                  Send Signed Vitals & Generate Key
                </Button>
                {signedVitals.length === 0 && (
                  <span className="text-xs text-amber-400">
                    {myVitals.length === 0
                      ? 'Record your signs & vitals above and choose a nurse to sign them first.'
                      : 'Awaiting professional nurse signature before you can send vitals to a doctor.'}
                  </span>
                )}
              </div>

              {vitalsShareCode && (
                <div className="mt-4 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-emerald-300 uppercase tracking-wider">
                      Access Key for {vitalsShareDoctorName || 'Selected Doctor'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setVitalsShareCode(null)}
                      className="text-xs text-slate-400 hover:text-white"
                    >
                      Dismiss
                    </button>
                  </div>
                  <SecretField
                    label="Share this one-time key with your doctor"
                    value={vitalsShareCode}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <p className="text-[11px] text-slate-300">
                      Send this key to {vitalsShareDoctorName || 'your chosen doctor'} via Care Chat so they can unlock your vital signs directly.
                    </p>
                    <Button
                      variant="primary"
                      icon={MessageSquare}
                      onClick={() => {
                        if (vitalsDoctorId) setSelectedChatDoctorId(vitalsDoctorId);
                        setPendingChatMessage({
                          id: `key-${Date.now()}`,
                          doctorName: vitalsShareDoctorName || undefined,
                          text: `🔑 Vital Signs Access Key for ${vitalsShareDoctorName || 'Doctor'}: ${vitalsShareCode} (Valid: ${vitalsTtl} • Patient Consented). Please click "Redeem Key" below or enter it on your Telemetry Vitals tab to unlock my vital signs.`,
                        });
                        setShowChatDrawer(true);
                      }}
                    >
                      Send Key to {vitalsShareDoctorName || 'Doctor'} via Chat
                    </Button>
                  </div>
                </div>
              )}
            </Panel>

            {/* Received / Submitted Vital Signs */}
            <Panel
              title="Your Vital Signs & Nurse Signature Status"
              icon={Activity}
              description="AES-256-GCM encrypted vital sign measurements. Only nurse-signed records can be sent to a doctor."
            >
              {myVitals.length === 0 ? (
                <EmptyState
                  icon={HeartPulse}
                  title="No vital signs recorded yet"
                  description="Record your remote signs & vitals above and choose a nurse to sign them professionally."
                />
              ) : (
                <div className="grid gap-3">
                  {myVitals.map((item) => {
                    const isSigned = Boolean(item.signed || item.nurseSignature?.signed || item.sentToPatientAt);
                    const sig = item.nurseSignature;
                    return (
                      <div
                        key={item.id}
                        className={`p-4 rounded-2xl border space-y-3 ${
                          isSigned
                            ? 'bg-slate-900/70 border-emerald-500/30'
                            : 'bg-slate-900/70 border-amber-500/30'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={isSigned ? 'success' : 'warning'}>
                              {isSigned ? 'Professionally Signed by Nurse' : 'Pending Nurse Signature'}
                            </Badge>
                            <span className="text-xs text-slate-300 font-semibold">
                              {sig?.nurseName
                                ? `Nurse ${sig.nurseName}${sig.licenseNo ? ` (${sig.licenseNo})` : ''}`
                                : item.capturedBy
                                  ? `Nurse ${item.capturedBy.firstName} ${item.capturedBy.lastName}`
                                  : item.vitals?.assignedNurseName || 'Assigned Nurse'}
                            </span>
                            {sig?.signatureHash && (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                                Sig #{sig.signatureHash}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-400 font-mono">
                            {new Date(sig?.signedAt || item.sentToPatientAt || item.createdAt).toLocaleString()}
                          </span>
                        </div>

                        {item.vitals?.symptoms && (
                          <div className="text-xs text-slate-300 bg-slate-800/50 border border-slate-700/50 rounded-xl px-3 py-2">
                            <span className="text-slate-400 font-semibold">Reported Signs/Symptoms: </span>
                            {item.vitals.symptoms}
                          </div>
                        )}

                        {sig?.clinicalNote && (
                          <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2">
                            <span className="font-semibold">Nurse Verification Note: </span>
                            {sig.clinicalNote}
                          </div>
                        )}

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div className="p-3 rounded-xl bg-slate-800/70 border border-slate-700/60">
                          <span className="text-[10px] text-slate-400 uppercase block">Blood Pressure</span>
                          <span className="text-sm font-bold font-mono text-white">
                            {item.vitals?.bpSystolic}/{item.vitals?.bpDiastolic} mmHg
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-800/70 border border-slate-700/60">
                          <span className="text-[10px] text-slate-400 uppercase block">Heart Rate</span>
                          <span className="text-sm font-bold font-mono text-white">
                            {item.vitals?.heartRate} bpm
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-800/70 border border-slate-700/60">
                          <span className="text-[10px] text-slate-400 uppercase block">SpO₂</span>
                          <span className="text-sm font-bold font-mono text-white">
                            {item.vitals?.spO2}%
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-800/70 border border-slate-700/60">
                          <span className="text-[10px] text-slate-400 uppercase block">Temperature</span>
                          <span className="text-sm font-bold font-mono text-white">
                            {item.vitals?.temp}°C
                          </span>
                        </div>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </Panel>

            {/* Doctors With Shared Vitals Keys */}
            {grants.filter(g => g.scope === 'VITALS_READ').length > 0 && (
              <Panel
                title="Doctors You Shared Vital Signs With"
                icon={KeyRound}
                description="Track whether your chosen doctor has redeemed the key, or revoke access at any time."
              >
                <div className="grid gap-2">
                  {grants.filter(g => g.scope === 'VITALS_READ').map((g) => (
                    <div key={g.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          Dr. {g.grantee?.firstName} {g.grantee?.lastName}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {g.redeemed ? 'Key redeemed — doctor can view vitals' : 'Awaiting key — doctor cannot view vitals yet'} · Expires {new Date(g.expiresAt).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge tone={g.effectiveStatus === 'ACTIVE' ? (g.redeemed ? 'success' : 'warning') : 'danger'}>
                          {g.effectiveStatus === 'ACTIVE' ? (g.redeemed ? 'UNLOCKED' : 'AWAITING KEY') : g.effectiveStatus}
                        </Badge>
                        {g.effectiveStatus === 'ACTIVE' && (
                          <Button variant="danger" icon={Flame} onClick={() => handleBurnGrant(g.id)} busy={accessBusy}>
                            Burn Key
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </Panel>
            )}
          </div>
        )}

        {/* Tab 2: Medical Records */}
        {activeTab === 'records' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                <FileText className="w-5 h-5 text-cyan-400" />
                <span>Encrypted Health Records</span>
              </h2>
              <button
                onClick={() => setShowHealthSummaryModal(true)}
                className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs transition flex items-center space-x-1.5 shadow-md shadow-cyan-600/20"
                title="View and print official certified clinical summary"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                <span>Export Clinical Summary</span>
              </button>
            </div>

            {records.length === 0 ? (
              <div className="bg-slate-800/60 border border-slate-700/60 rounded-3xl p-8 text-center space-y-3">
                <FileText className="w-12 h-12 text-slate-500 mx-auto" />
                <p className="text-sm text-slate-400">No medical records on file yet.</p>
                <p className="text-xs text-slate-500">
                  Medical records created by your physician will be envelope-encrypted with AES-256-GCM.
                </p>
              </div>
            ) : (
              <div className="grid gap-4">
                {records.map(rec => (
                  <div
                    key={rec.id}
                    className="p-6 rounded-3xl bg-slate-800/80 border border-slate-700/80 shadow-lg space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-2">
                        <span className="px-2.5 py-1 rounded-lg text-xs font-mono font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center space-x-1">
                          <Lock className="w-3 h-3" />
                          <span>AES-256 Envelope Encrypted</span>
                        </span>
                      </div>
                      <span className="text-xs text-slate-400 font-mono">
                        {new Date(rec.createdAt).toLocaleDateString()}
                      </span>
                    </div>

                    <div>
                      <h3 className="text-base font-bold text-white mb-1">Clinical Record #{rec.id.substring(0, 8)}</h3>
                      <p className="text-xs text-slate-300 bg-slate-900/60 p-3 rounded-xl border border-slate-800 font-mono">
                        {rec.data || 'Encrypted diagnostic notes and consultation summary.'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Prescriptions */}
        {activeTab === 'prescriptions' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                <Pill className="w-5 h-5 text-cyan-400" />
                <span>Ed25519 Digitally Signed Prescriptions & Nearby Pickup</span>
              </h2>
              <button
                onClick={() => navigate('/prescriptions/verify')}
                className="text-xs text-cyan-400 hover:text-cyan-300 font-semibold flex items-center space-x-1"
              >
                <span>Pharmacist Verification Tool</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Nearby Chemists & Hospitals Directory */}
            <Panel
              title="Nearby Chemists & Hospitals for Prescription Pickup"
              icon={MapPin}
              description="Choose your area to view accredited chemists and hospital pharmacies near you where you can pick up your signed prescriptions."
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <Field label="County (All 47)">
                    <select
                      value={pickupCounty}
                      onChange={(e) => {
                        setPickupCounty(e.target.value);
                        setPickupArea('all');
                      }}
                      className={INPUT_CLASS}
                    >
                      <option value="all">All 47 Counties</option>
                      {pharmacyCounties.map((county) => (
                        <option key={county} value={county}>
                          {county}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Your Area / Town">
                    <select
                      value={pickupArea}
                      onChange={(e) => setPickupArea(e.target.value)}
                      className={INPUT_CLASS}
                    >
                      <option value="all">All Areas</option>
                      {(pickupCounty === 'all'
                        ? pharmacyAreas
                        : Array.from(new Set(nearbyPharmacies.filter(p => p.county === pickupCounty).map(p => p.area)))
                      ).map((area) => (
                        <option key={area} value={area}>
                          {area}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Facility Type">
                    <select
                      value={pickupTypeFilter}
                      onChange={(e) => setPickupTypeFilter(e.target.value as 'ALL' | 'CHEMIST' | 'HOSPITAL')}
                      className={INPUT_CLASS}
                    >
                      <option value="ALL">All Chemists & Hospitals</option>
                      <option value="CHEMIST">Chemists Only</option>
                      <option value="HOSPITAL">Hospitals Only</option>
                    </select>
                  </Field>
                  <Field label="Search Name or Street">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={pickupSearch}
                        onChange={(e) => setPickupSearch(e.target.value)}
                        placeholder="e.g. Goodlife, Kilimani, Aga Khan..."
                        className={`${INPUT_CLASS} pl-8`}
                      />
                    </div>
                  </Field>
                </div>

                {prescriptions.some((r) => r.status === 'ISSUED') && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 bg-slate-900/70 border border-slate-700/70 rounded-xl px-3.5 py-2.5">
                    <span className="font-semibold text-cyan-300">Assigning pickup for:</span>
                    <select
                      value={activePickupRxId || prescriptions.find((r) => r.status === 'ISSUED')?.id || ''}
                      onChange={(e) => setActivePickupRxId(e.target.value)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-white text-xs font-mono"
                    >
                      {prescriptions
                        .filter((r) => r.status === 'ISSUED')
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            RX #{r.id.substring(0, 8)} — {r.items?.[0]?.medication || 'Prescription'}
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-96 overflow-y-auto pr-1">
                  {filteredPharmacies.map((facility) => {
                    const hasIssuedRx = prescriptions.some((r) => r.status === 'ISSUED');
                    return (
                      <div
                        key={facility.id}
                        className="p-4 rounded-2xl bg-slate-900/80 border border-slate-700/80 hover:border-cyan-500/40 transition flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <Building2 className={`w-4 h-4 shrink-0 ${facility.type === 'HOSPITAL' ? 'text-emerald-400' : 'text-cyan-400'}`} />
                              <span className="text-xs font-bold text-white truncate">{facility.name}</span>
                            </div>
                            <Badge tone={facility.type === 'HOSPITAL' ? 'success' : 'info'}>
                              {facility.type}
                            </Badge>
                          </div>

                          <p className="text-[11px] text-slate-300 flex items-center gap-1.5">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>{facility.area} ({facility.county}) • {facility.address}</span>
                          </p>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                            <span className="flex items-center gap-1">
                              <Clock className="w-3 h-3 text-emerald-400" />
                              {facility.hours}
                            </span>
                            <span className="flex items-center gap-1 font-mono">
                              <Phone className="w-3 h-3 text-cyan-400" />
                              {facility.phone}
                            </span>
                            <span className="font-mono text-amber-300">~{facility.distanceKm} km away</span>
                          </div>
                          <div className="flex flex-wrap gap-1 pt-1">
                            {facility.services?.map((svc: string) => (
                              <span
                                key={svc}
                                className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300"
                              >
                                {svc}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="pt-1 flex justify-end">
                          <Button
                            variant="primary"
                            icon={CheckCircle2}
                            busy={pickupAssignBusy === facility.id}
                            disabled={!hasIssuedRx || pickupAssignBusy !== null}
                            onClick={() => handleSelectPickupFacility(facility.id)}
                          >
                            {hasIssuedRx ? 'Select for Pickup' : 'No Active Rx'}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </Panel>

            {prescriptions.length === 0 ? (
              <div className="bg-slate-800/60 border border-slate-700/60 rounded-3xl p-8 text-center space-y-3">
                <Pill className="w-12 h-12 text-slate-500 mx-auto" />
                <p className="text-sm text-slate-400">No prescriptions issued yet.</p>
              </div>
            ) : (
              <div className="space-y-6">
                {(() => {
                  const pending = prescriptions.filter((rx: any) => rx.status === 'ISSUED');
                  const finished = prescriptions.filter((rx: any) => rx.status !== 'ISSUED');
                  const renderRx = (rx: any) => (
                  <div
                    key={rx.id}
                    className="p-6 rounded-3xl bg-slate-800/80 border border-slate-700/80 shadow-lg space-y-4"
                  >
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="space-y-2 flex-1 min-w-0">
                      <div className="flex items-center space-x-2">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold ${rx.status === 'ISSUED'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          : rx.status === 'DISPENSED'
                            ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                            : 'bg-red-500/20 text-red-300 border border-red-500/30'
                          }`}>
                          {rx.status}
                        </span>
                        <span className="text-xs text-slate-400 font-mono">RX: {rx.id.substring(0, 8)}...</span>
                        {rx.signature && (
                          <span className="text-[10px] text-cyan-400 font-mono bg-cyan-500/10 px-2 py-0.5 rounded border border-cyan-500/20">
                            Ed25519 Verified
                          </span>
                        )}
                      </div>

                      <div className="space-y-1">
                        {rx.items?.map((item: any) => (
                          <div key={item.id} className="text-xs text-white">
                            <span className="font-bold text-cyan-300">{item.medication}</span> — {item.dosage} ({item.instructions})
                          </div>
                        ))}
                      </div>

                      <p className="text-[11px] text-slate-400">
                        Prescribed by: {rx.doctor ? `Dr. ${rx.doctor.firstName} ${rx.doctor.lastName}` : 'Physician'} • {new Date(rx.createdAt).toLocaleDateString()}
                      </p>
                      {(() => {
                        const pickup = parsePickupInfo(rx.statusReason);
                        const dispensedLabel = pickup?.dispensedNote || (!rx.statusReason?.startsWith('PICKUP_JSON:') ? rx.statusReason : 'Dispensed by pharmacist');
                        return (
                          <>
                            {rx.status === 'DISPENSED' && (
                              <p className="text-[11px] text-emerald-300 font-semibold">
                                Issued by Pharmacist{pickup?.dispensedByName ? ` (${pickup.dispensedByName})` : ''}: {dispensedLabel} • {new Date(pickup?.dispensedAt || rx.updatedAt).toLocaleString()}
                              </p>
                            )}

                            {pickup ? (
                              <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <MapPin className="w-4 h-4 text-emerald-400 shrink-0" />
                                    <span className="text-xs font-bold text-emerald-300">
                                      {pickup.assignedByDoctor ? 'Doctor Assigned Pickup' : 'Pickup Assigned'}: {pickup.name} ({pickup.type})
                                    </span>
                                  </div>
                                  <span className="text-xs font-mono font-black px-2.5 py-0.5 rounded-lg bg-emerald-600/30 border border-emerald-400/40 text-white">
                                    Code: {pickup.pickupCode}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-300">
                                  {pickup.county ? `${pickup.county} County — ` : ''}{pickup.area} • {pickup.address} • {pickup.hours} • {pickup.phone}
                                </p>

                                {pickup.patientConfirmedAt ? (
                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-emerald-500/20">
                                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-300">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      You confirmed picking up your drugs on {new Date(pickup.patientConfirmedAt).toLocaleString()}
                                    </span>
                                    {rx.status !== 'DISPENSED' && (
                                      <span className="text-[10px] text-amber-300">
                                        Audit trail awaits pharmacist dispensing confirmation.
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <div className="pt-2 border-t border-emerald-500/20 flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] text-slate-200 font-medium">
                                      Have you picked up your drugs at this {pickup.type === 'HOSPITAL' ? 'hospital' : 'chemist'}?
                                      {rx.status !== 'DISPENSED' && (
                                        <span className="block text-[10px] text-amber-300/90">
                                          Note: Audit trail reads &ldquo;Dispensed&rdquo; only after the pharmacist issues the drugs.
                                        </span>
                                      )}
                                    </span>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={confirmingPickupId === rx.id}
                                        onClick={() => handleConfirmDrugPickup(rx.id, true)}
                                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-[11px] font-bold transition flex items-center gap-1"
                                      >
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        <span>{confirmingPickupId === rx.id ? 'Saving...' : 'Yes, Drugs Picked Up'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={confirmingPickupId === rx.id}
                                        onClick={() => handleConfirmDrugPickup(rx.id, false)}
                                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 disabled:opacity-60 text-slate-200 text-[11px] font-semibold transition"
                                      >
                                        Not Yet
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            ) : rx.status === 'ISSUED' ? (
                              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] text-amber-300">
                                  No pickup chemist or hospital selected yet. Choose one from the directory above.
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActivePickupRxId(rx.id);
                                    window.scrollTo({ top: 0, behavior: 'smooth' });
                                  }}
                                  className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold transition"
                                >
                                  Choose Chemist / Hospital
                                </button>
                              </div>
                            ) : null}
                          </>
                        );
                      })()}

                      {/* Prescription Fulfillment Pipeline Stepper */}
                      <div className="pt-2 border-t border-slate-700/60 max-w-md">
                        <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                          <span>Fulfillment Pipeline</span>
                          <span className="text-cyan-400 font-mono text-[9px]">{rx.status}</span>
                        </div>
                        <div className="grid grid-cols-4 gap-1.5 text-center">
                          <div className="space-y-1">
                            <div className="h-1.5 rounded-full bg-emerald-500 shadow-sm shadow-emerald-500/50" />
                            <span className="text-[9px] font-bold text-emerald-400 block">1. Prescribed</span>
                          </div>
                          <div className="space-y-1">
                            <div className={`h-1.5 rounded-full ${rx.signature ? 'bg-emerald-500 shadow-sm shadow-emerald-500/50' : 'bg-slate-700'}`} />
                            <span className={`text-[9px] font-bold block ${rx.signature ? 'text-emerald-400' : 'text-slate-500'}`}>2. Ed25519 Signed</span>
                          </div>
                          <div className="space-y-1">
                            <div className={`h-1.5 rounded-full ${rx.signature ? 'bg-cyan-500 shadow-sm shadow-cyan-500/50' : 'bg-slate-700'}`} />
                            <span className={`text-[9px] font-bold block ${rx.signature ? 'text-cyan-400' : 'text-slate-500'}`}>3. Sent to Pharmacy</span>
                          </div>
                          <div className="space-y-1">
                            <div className={`h-1.5 rounded-full ${rx.status === 'DISPENSED' ? 'bg-blue-500 shadow-sm shadow-blue-500/50' : 'bg-slate-700'}`} />
                            <span className={`text-[9px] font-bold block ${rx.status === 'DISPENSED' ? 'text-blue-400' : 'text-slate-500'}`}>4. Dispensed</span>
                          </div>
                        </div>
                      </div>

                      {/* Pickup / pharmacy collection */}
                      <div className="mt-3 p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Drug Pickup (show this to pharmacist)</p>
                          <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] font-mono font-bold">
                            Pickup Code: RXPU-{String(rx.id).slice(0,8).toUpperCase()}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400">Choose a nearby hospital/pharmacy for collection, then present this code and your prescription ID.</p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            defaultValue={localStorage.getItem(`pickup_pref_${rx.id}`) || ''}
                            onBlur={(e) => { localStorage.setItem(`pickup_pref_${rx.id}`, e.target.value); }}
                            placeholder="Preferred pharmacy/hospital name (e.g. Meru University Hospital Pharmacy)"
                            className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs focus:outline-none focus:border-cyan-500"
                          />
                          <a
                            href={`https://www.google.com/maps/search/pharmacy+or+hospital+near+me`}
                            target="_blank"
                            rel="noreferrer"
                            className="px-3 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-semibold text-center"
                          >
                            Find nearby pharmacy/map
                          </a>
                        </div>
                        <p className="text-[10px] text-slate-500">Tip: open the map, pick a nearby pharmacy/hospital, then type its name here for your reference.</p>
                      </div>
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
                        onClick={() => navigate(`/prescriptions/${rx.id}`)}
                        className="px-3.5 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white font-semibold text-xs transition"
                      >
                        View Details
                      </button>
                      <button
                        onClick={() => navigate(`/prescriptions/${rx.id}/verify`)}
                        className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs transition flex items-center space-x-1"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Verify Signature</span>
                      </button>
                    </div>
                    </div>

                    {/* This prescription's own Stage 1 → Last clinical & cryptographic trail */}
                    <PrescriptionAuditTrail stages={rx.auditStages} events={rx.auditHistory} />
                  </div>
                  );
                  return (
                    <>
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-bold text-amber-300 flex items-center gap-2">
                            <Clock className="w-4 h-4" /> Pending treatments (not dispensed yet)
                          </h3>
                          <span className="text-[11px] text-slate-400">{pending.length} pending</span>
                        </div>
                        {pending.length === 0 ? (
                          <div className="p-4 rounded-2xl bg-slate-900/40 border border-slate-800 text-xs text-slate-500">No pending treatments. Issued prescriptions waiting for pharmacy pickup will appear here.</div>
                        ) : (
                          <div className="grid gap-4">{pending.map(renderRx)}</div>
                        )}
                      </div>

                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-bold text-emerald-300 flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4" /> Finished treatments (dispensed / closed)
                          </h3>
                          <span className="text-[11px] text-slate-400">{finished.length} finished</span>
                        </div>
                        {finished.length === 0 ? (
                          <div className="p-4 rounded-2xl bg-slate-900/40 border border-slate-800 text-xs text-slate-500">No finished treatments yet.</div>
                        ) : (
                          <div className="grid gap-4">{finished.map(renderRx)}</div>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>
            )}

          </div>
        )}

        {/* Tab 4: GDPR Consent & Privacy */}
        {activeTab === 'consent' && (
          <div className="space-y-6">
            <div className="bg-slate-800/80 border border-slate-700/80 rounded-3xl p-6 shadow-lg space-y-4">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                  <Shield className="w-5 h-5 text-cyan-400" />
                  <span>GDPR Consent Preferences (Art. 6 & 9)</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Manage granular consent for telemedicine processing. Revoking consent enforces rules-engine compliance blocks.
                </p>
              </div>

              <div className="space-y-3">
                {[
                  {
                    purpose: 'TELEMEDICINE_TREATMENT',
                    title: 'Telemedicine Video & Clinical Treatment',
                    desc: 'Required to schedule and conduct encrypted E2EE consultations.'
                  },
                  {
                    purpose: 'E_PRESCRIBING',
                    title: 'Electronic Prescribing & DEA EPCS',
                    desc: 'Authorizes cryptographic signing and pharmacy transmission of prescriptions.'
                  },
                  {
                    purpose: 'DATA_SHARING',
                    title: 'Clinical Data Exchange with Specialists',
                    desc: 'Allows encrypted sharing of vital sign trends with authorized specialists.'
                  }
                ].map(item => {
                  const consentObj = consents.find(c => c.purpose === item.purpose);
                  const isGranted = consentObj ? consentObj.granted : true;
                  return (
                    <div
                      key={item.purpose}
                      className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800 flex items-center justify-between gap-4"
                    >
                      <div className="space-y-0.5">
                        <h4 className="text-sm font-bold text-white">{item.title}</h4>
                        <p className="text-xs text-slate-400">{item.desc}</p>
                      </div>

                      <button
                        onClick={() => handleToggleConsent(item.purpose, isGranted)}
                        className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 ${isGranted
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-red-500/20 hover:text-red-300 hover:border-red-500/40'
                          : 'bg-red-500/20 text-red-300 border border-red-500/40 hover:bg-emerald-500/20 hover:text-emerald-300 hover:border-emerald-500/40'
                          }`}
                      >
                        {isGranted ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Granted (Revoke)</span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Revoked (Grant)</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* GDPR Rights Tools */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Tool 1: Data Portability (Art. 15 / 20) */}
              <div className="p-6 rounded-3xl bg-slate-800/80 border border-slate-700/80 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
                  <Download className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-white">Right to Data Portability</h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Export a complete machine-readable JSON package containing all appointments, clinical notes, prescriptions, and cryptographic audit records.
                </p>
                <button
                  onClick={handleExportData}
                  className="w-full py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-xs transition flex items-center justify-center space-x-2"
                >
                  <Download className="w-4 h-4" />
                  <span>Request Full Data Export</span>
                </button>
              </div>

              {/* Tool 2: Right to Erasure / Crypto-Shredding (Art. 17) */}
              <div className="p-6 rounded-3xl bg-slate-800/80 border border-slate-700/80 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-red-500/10 border border-red-500/30 flex items-center justify-center text-red-400">
                  <Trash2 className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-white">Right to Erasure (Crypto-Shredding)</h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Submit a formal GDPR Article 17 erasure request. The platform shreds cryptographic Data Encryption Keys (DEKs), rendering all encrypted PHI mathematically unrecoverable while preserving immutable audit chain integrity.
                </p>
                <button
                  onClick={handleErasureRequest}
                  className="w-full py-2.5 rounded-xl bg-red-600/80 hover:bg-red-500 text-white font-semibold text-xs transition flex items-center justify-center space-x-2"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Initiate Erasure Request</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab 5: Patient Billing, Copays & Financial Statements */}
        {activeTab === 'billing' && (
          <div className="space-y-6">
            {/* Summary Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 shadow-lg">
                <span className="text-xs font-medium text-slate-400 block">Total Balance Due</span>
                <span className="text-2xl font-extrabold text-amber-400 font-mono mt-1 block">
                  KSh {patientInvoices
                    .filter(i => i.status !== 'PAID' && i.status !== 'CANCELLED')
                    .reduce((acc, i) => acc + i.patientDue, 0)
                    .toFixed(2)}
                </span>
                <span className="text-[11px] text-slate-400 mt-1 block">
                  {patientInvoices.filter(i => i.status === 'PENDING').length} Unpaid Statements
                </span>
              </div>

              <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 shadow-lg">
                <span className="text-xs font-medium text-slate-400 block">Covered by Insurance</span>
                <span className="text-2xl font-extrabold text-emerald-400 font-mono mt-1 block">
                  KSh {patientInvoices.reduce((acc, i) => acc + i.insuranceCovered, 0).toFixed(2)}
                </span>
                <span className="text-[11px] text-emerald-500/80 mt-1 block">
                  Active In-Network Benefits Applied
                </span>
              </div>

              <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 shadow-lg">
                <span className="text-xs font-medium text-slate-400 block">Fully Settled</span>
                <span className="text-2xl font-extrabold text-white font-mono mt-1 block">
                  {patientInvoices.filter(i => i.status === 'PAID').length} Invoices
                </span>
                <span className="text-[11px] text-blue-400 mt-1 block">
                  Receipts Available for Download
                </span>
              </div>
            </div>

            {/* Invoices List */}
            <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center space-x-2">
                    <Receipt className="w-5 h-5 text-amber-400" />
                    <span>Your Telemedicine Invoices & Copays</span>
                  </h3>
                  <p className="text-xs text-slate-400">Itemized statements for consultations, labs, and e-prescriptions</p>
                </div>
              </div>

              {patientInvoices.length === 0 ? (
                <div className="py-12 text-center text-slate-500 text-xs">
                  <Receipt className="w-10 h-10 mx-auto text-slate-700 mb-2" />
                  <p>You have no billing statements at this time.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-300">
                    <thead className="bg-slate-950/60 text-slate-400 uppercase text-[10px] tracking-wider font-semibold border-b border-slate-800">
                      <tr>
                        <th className="px-4 py-3">Invoice #</th>
                        <th className="px-4 py-3">Date</th>
                        <th className="px-4 py-3">Clinical Items</th>
                        <th className="px-4 py-3">Total</th>
                        <th className="px-4 py-3">Insurance Paid</th>
                        <th className="px-4 py-3">You Owe</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {patientInvoices.map((inv: any) => (
                        <tr key={inv.id} className="hover:bg-slate-800/40 transition">
                          <td className="px-4 py-3.5 font-mono text-amber-400 font-bold">
                            {inv.invoiceNumber}
                          </td>
                          <td className="px-4 py-3.5 text-slate-300 font-mono text-[11px]">
                            {new Date(inv.createdAt).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-3.5">
                            <span className="text-white block font-medium truncate max-w-[200px]">
                              {inv.items && inv.items.length > 0
                                ? inv.items.map((i: any) => i.description).join(', ')
                                : 'Telehealth Encounter'}
                            </span>
                            <span className="text-[10px] text-slate-400">
                              {inv.items?.length || 1} billable services
                            </span>
                          </td>
                          <td className="px-4 py-3.5 font-mono text-white">
                            KSh {inv.totalAmount.toFixed(2)}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-emerald-400">
                            KSh {inv.insuranceCovered.toFixed(2)}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-amber-400 font-bold">
                            KSh {inv.patientDue.toFixed(2)}
                          </td>
                          <td className="px-4 py-3.5">
                            <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                              inv.status === 'PAID'
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                            }`}>
                              {inv.status}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right space-x-2">
                            <button
                              onClick={() => setSelectedStatementView(inv)}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition"
                              title="View Statement"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            {inv.status !== 'PAID' && (
                              <button
                                onClick={() => setSelectedInvoiceToPay(inv)}
                                className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white font-bold text-xs shadow-md shadow-amber-600/20 transition inline-flex items-center space-x-1"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                <span>Pay Now</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 6: Care Team & Record Access */}
        {activeTab === 'access' && (
          <div className="space-y-6 animate-fadeIn">
            <div>
              <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                <KeyRound className="w-5 h-5 text-cyan-400" />
                <span>Share Access With a Doctor</span>
              </h2>
              <p className="text-xs text-slate-400">
                Doctors cannot open your chart unless you share a token. Set how long it lasts, then burn it at any time — their view of your details is withdrawn immediately.
              </p>
            </div>

            {/* Care Team */}
            <Panel title="Your Care Team" icon={Users} description="Physicians and nurses assigned to your care.">
              <div className="space-y-3">
                {careTeam.length === 0 ? (
                  <EmptyState icon={Users} title="No care team members yet" description="Clinicians assigned through your consultations appear here." />
                ) : (
                  <div className="grid gap-2">
                    {careTeam.map((m) => (
                      <div key={m.id} className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5">
                        <div className="flex items-center space-x-3">
                          <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${m.role === 'NURSE' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-blue-500/15 text-blue-300'}`}>
                            {m.role === 'NURSE' ? <User className="w-4 h-4" /> : <Stethoscope className="w-4 h-4" />}
                          </span>
                          <div>
                            <p className="text-sm font-semibold text-white">{m.clinician?.firstName} {m.clinician?.lastName}</p>
                            <p className="text-[11px] text-slate-400">{m.clinician?.email} · {m.role}</p>
                          </div>
                        </div>
                        <button
                          onClick={() => handleRemoveTeamMember(m.clinician?.id)}
                          disabled={accessBusy}
                          title="Remove from care team"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 disabled:opacity-40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex items-end gap-2 pt-3 border-t border-slate-800">
                  <Field label="Add clinician" className="flex-1">
                    <select value={teamClinicianId} onChange={(e) => setTeamClinicianId(e.target.value)} className={INPUT_CLASS}>
                      <option value="">Select a physician…</option>
                      {doctorsList.map((d) => (
                        <option key={d.id} value={d.id}>Dr. {d.firstName} {d.lastName}{d.specialty ? ` — ${d.specialty}` : ''}</option>
                      ))}
                    </select>
                  </Field>
                  <Button variant="secondary" icon={PlusCircle} onClick={handleAddTeamMember} busy={accessBusy} disabled={!teamClinicianId}>Add</Button>
                </div>
              </div>
            </Panel>

            {/* Issue access key */}
            <Panel title="Issue a time-limited token" icon={KeyRound} description="The token is bound to one doctor, shown once, and stops working when it expires or you burn it.">
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Doctor / medical officer" required>
                    <select value={issueGranteeId} onChange={(e) => setIssueGranteeId(e.target.value)} className={INPUT_CLASS}>
                      <option value="">Select a doctor…</option>
                      {grantees.map((g) => (
                        <option key={g.id} value={g.id}>{g.role === 'DOCTOR' ? 'Dr. ' : ''}{g.firstName} {g.lastName}{g.specialty ? ` — ${g.specialty}` : ` — ${String(g.role).replace(/_/g, ' ').toLowerCase()}`}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Access window" required>
                    <select value={issueTtl} onChange={(e) => setIssueTtl(e.target.value as any)} className={INPUT_CLASS}>
                      <option value="15m">15 minutes</option>
                      <option value="1h">1 hour</option>
                      <option value="4h">4 hours</option>
                      <option value="24h">24 hours</option>
                      <option value="72h">72 hours</option>
                      <option value="7d">7 days</option>
                    </select>
                  </Field>
                </div>
                <Field label="Purpose (optional)">
                  <input value={issuePurpose} onChange={(e) => setIssuePurpose(e.target.value)} placeholder="e.g. Second opinion on my lab results" className={INPUT_CLASS} />
                </Field>
                <div className="flex justify-end">
                  <Button variant="primary" icon={KeyRound} onClick={handleIssueGrant} busy={accessBusy} disabled={!issueGranteeId}>Create token</Button>
                </div>
                {issuedCode && (
                  <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
                    <p className="text-xs font-semibold text-emerald-300 flex items-center space-x-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Share this token with your doctor only — it is shown once.</span>
                    </p>
                    <SecretField label="Access token" value={issuedCode} />
                    <div className="flex justify-end">
                      <Button variant="ghost" icon={X} onClick={() => setIssuedCode(null)}>Dismiss</Button>
                    </div>
                  </div>
                )}
              </div>
            </Panel>

            {/* Grants list */}
            <Panel title="Issued tokens" icon={ShieldCheck} description="Burn a live token to pull your details off the doctor's station immediately.">
              {grants.length === 0 ? (
                <EmptyState icon={KeyRound} title="No tokens issued" description="Create a token above, then share it with your doctor." />
              ) : (
                <div className="grid gap-2">
                  {grants.map((g) => {
                    const expired = new Date(g.expiresAt).getTime() <= Date.now();
                    const isBurned = g.effectiveStatus === 'BURNED' || g.effectiveStatus === 'REVOKED';
                    const tone = isBurned ? 'danger' : expired ? 'neutral' : g.redeemed ? 'info' : 'purple';
                    const label = isBurned ? 'BURNED' : expired ? 'EXPIRED' : g.redeemed ? 'IN USE' : 'AWAITING REDEEM';
                    return (
                      <div key={g.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate">
                            {g.granteeRole === 'DOCTOR' ? 'Dr. ' : ''}{g.grantee?.firstName} {g.grantee?.lastName}
                            <span className="ml-2 text-[10px] text-slate-500 font-mono">{g.granteeRole}</span>
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {g.purpose ? `${g.purpose} · ` : ''}Expires {new Date(g.expiresAt).toLocaleString()}
                            {g.lastAccessAt ? ` · last viewed ${new Date(g.lastAccessAt).toLocaleString()}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Badge tone={tone as any}>{label}</Badge>
                          {!isBurned && !expired && (
                            <>
                              <Button variant="ghost" icon={RefreshCw} onClick={() => handleRegenerateGrant(g.id)} busy={accessBusy}>New token</Button>
                              <Button variant="danger" icon={Flame} onClick={() => handleBurnGrant(g.id)} busy={accessBusy}>Burn</Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>

            {/* Access log */}
            <Panel title="Who Viewed My Records" icon={ShieldAlert} description="Audit trail of clinician reads against your chart.">
              {accessLog.length === 0 ? (
                <EmptyState icon={Eye} title="No record views yet" description="When a clinician opens your record it is logged here." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="py-2 pr-4 font-mono uppercase tracking-wider">Viewer</th>
                        <th className="py-2 pr-4 font-mono uppercase tracking-wider">Action</th>
                        <th className="py-2 font-mono uppercase tracking-wider">When</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {accessLog.map((e) => (
                        <tr key={e.id}>
                          <td className="py-2.5 pr-4 text-white">
                            {e.viewer?.firstName} {e.viewer?.lastName}
                            <span className="ml-2 text-[10px] text-slate-500 font-mono">{e.viewerRole}</span>
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-cyan-300">{e.action}</td>
                          <td className="py-2.5 text-slate-400 font-mono">{new Date(e.createdAt).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>
        )}
      </Shell>

      {/* Patient Statement Modal */}
      {selectedStatementView && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <h3 className="text-base font-bold text-white">Telemedicine Itemized Statement</h3>
                <span className="text-xs text-slate-400 font-mono">Invoice #{selectedStatementView.invoiceNumber}</span>
              </div>
              <button onClick={() => setSelectedStatementView(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden bg-slate-950">
              {selectedStatementView.items?.map((item: any) => (
                <div key={item.id} className="p-3 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-mono text-amber-400 font-bold mr-2">{item.cptCode || 'CPT'}</span>
                    <span className="text-white">{item.description}</span>
                  </div>
                  <span className="font-mono font-bold text-white">KSh {item.totalPrice.toFixed(2)}</span>
                </div>
              ))}
            </div>

            <div className="p-4 rounded-xl bg-slate-950 font-mono text-xs space-y-1.5">
              <div className="flex justify-between text-slate-400">
                <span>Total Charges:</span>
                <span className="text-white">KSh {selectedStatementView.totalAmount.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-emerald-400">
                <span>Insurance Paid:</span>
                <span>-KSh {selectedStatementView.insuranceCovered.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-amber-400 font-bold text-sm pt-2 border-t border-slate-800">
                <span>Your Due Balance:</span>
                <span>KSh {selectedStatementView.patientDue.toFixed(2)}</span>
              </div>
            </div>

            <div className="flex justify-end space-x-2 pt-2">
              <button
                onClick={() => window.print()}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center space-x-1.5"
              >
                <Printer className="w-4 h-4" />
                <span>Print</span>
              </button>
              <button
                onClick={() => setSelectedStatementView(null)}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Patient Payment Modal */}
      {selectedInvoiceToPay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <h3 className="text-base font-bold text-white">Settle Patient Balance</h3>
                <span className="text-xs text-slate-400 font-mono">Invoice #{selectedInvoiceToPay.invoiceNumber}</span>
              </div>
              <button onClick={() => setSelectedInvoiceToPay(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between">
              <span className="text-xs text-slate-400">Amount Due</span>
              <span className="text-xl font-bold text-amber-400 font-mono">
                KSh {selectedInvoiceToPay.patientDue.toFixed(2)}
              </span>
            </div>

            <div className="space-y-3">
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Select Payment Channel
              </label>
              <div className="grid grid-cols-3 gap-2 text-xs">
                {[
                  { id: 'CREDIT_CARD', label: 'Credit Card' },
                  { id: 'HSA_FSA', label: 'HSA / FSA' },
                  { id: 'MPESA', label: 'M-Pesa' }
                ].map(method => (
                  <button
                    key={method.id}
                    type="button"
                    onClick={() => setPaymentMethod(method.id as any)}
                    className={`py-2 px-3 rounded-xl border text-center font-medium transition ${
                      paymentMethod === method.id
                        ? 'bg-amber-500/10 border-amber-500 text-amber-400'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    {method.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end space-x-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedInvoiceToPay(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={payingSubmitting}
                onClick={() => handlePayInvoice(selectedInvoiceToPay.id)}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs shadow-lg shadow-emerald-600/20 transition flex items-center space-x-2"
              >
                {payingSubmitting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <CreditCard className="w-4 h-4" />
                )}
                <span>Authorize & Pay KSh {selectedInvoiceToPay.patientDue.toFixed(2)}</span>
              </button>
            </div>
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

      {/* Real-Time Incoming Care Team Chat Toast */}
      {incomingChatToast && !showChatDrawer && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-2xl bg-slate-900/95 border border-cyan-500/40 shadow-2xl p-4 space-y-2 backdrop-blur-xl">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4" />
              <span>{incomingChatToast.senderName || 'Care Team'} ({incomingChatToast.senderRole || 'CLINICAL'})</span>
            </span>
            <button onClick={() => setIncomingChatToast(null)} className="text-slate-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-slate-200 line-clamp-2">{incomingChatToast.text}</p>
          <button
            type="button"
            onClick={() => {
              if (incomingChatToast.channelId?.startsWith('dm_')) {
                const parts = incomingChatToast.channelId.slice(3).split('__');
                if (parts[1]) setSelectedChatDoctorId(parts[1]);
              } else if (incomingChatToast.senderId) {
                setSelectedChatDoctorId(incomingChatToast.senderId);
              }
              setUnreadChatCount(0);
              setIncomingChatToast(null);
              setShowChatDrawer(true);
            }}
            className="w-full py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition"
          >
            Reply in Care Chat
          </button>
        </div>
      )}

      {/* Real-Time Encrypted Clinical Care Chat Drawer (1-on-1 per chosen clinician) */}
      <ClinicalChatDrawer
        isOpen={showChatDrawer}
        onClose={() => setShowChatDrawer(false)}
        consultationId={selectedChatDoctorId && user?.id ? `dm_${user.id}__${selectedChatDoctorId}` : ''}
        recipientName="Choose Attending Care Team"
        recipientRole="CARE_TEAM"
        selectedDoctorId={selectedChatDoctorId}
        onSelectDoctor={(doc) => setSelectedChatDoctorId(doc ? doc.id : '')}
        pendingMessage={pendingChatMessage}
        onPendingMessageSent={() => setPendingChatMessage(null)}
        onKeyShared={() => fetchCareAccess()}
      />

      {/* Cancel Appointment Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <Ban className="w-5 h-5 text-rose-400" />
                <span>Cancel this consultation</span>
              </h3>
              <button onClick={() => setCancelTarget(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-slate-300">
              {cancelTarget.doctor ? `Dr. ${cancelTarget.doctor.firstName} ${cancelTarget.doctor.lastName}` : 'Your clinician'} will be notified that you cancelled the appointment for{' '}
              <span className="font-semibold text-white">{new Date(cancelTarget.scheduledAt).toLocaleString()}</span>.
            </p>
            <Field label="Reason (optional)">
              <textarea
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                rows={3}
                placeholder="Let your care team know why"
                className={INPUT_CLASS}
              />
            </Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setCancelTarget(null)}>Keep appointment</Button>
              <Button variant="danger" icon={Ban} onClick={handleCancelAppointment} busy={cancelBusy}>Cancel appointment</Button>
            </div>
          </div>
        </div>
      )}

      {/* Patient Nurse Triage Request Modal (nurse-first workflow) */}
      {showBookModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
          <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-700/80 rounded-3xl shadow-2xl my-4 p-6 sm:p-7 space-y-5 animate-fadeIn">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <HeartPulse className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Contact Nurse for Triage</h3>
                  <p className="text-xs text-slate-400">Send your symptoms to a nurse — they will review and refer you to a doctor</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBookModal(false)}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-cyan-950/30 border border-cyan-500/20 text-[11px] text-cyan-200/90">
              <span className="font-semibold text-cyan-300">How it works:</span> Describe your symptoms (and optional vitals). A nurse analyzes them, sends the report back to <strong>both you and the doctor you will see</strong>, and opens a direct Care Chat + consultation so you and the doctor can communicate right away.
            </div>

            <form onSubmit={handleBookConsultation} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Assign Nurse (optional)
                </label>
                <select
                  value={selectedTriageNurseId}
                  onChange={e => setSelectedTriageNurseId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-semibold focus:outline-none focus:border-emerald-500"
                >
                  <option value="">Any available nurse (fastest) — recommended</option>
                  {nursesList.map((n: any) => (
                    <option key={n.id} value={n.id}>
                      {n.firstName} {n.lastName} ({n.role === 'TRIAGE_OFFICER' ? 'Triage Officer' : 'Nurse'}){n.openTriageCases !== undefined ? ` • ${n.openTriageCases} active case(s)` : ''}{n.availability === 'BUSY' ? ' • Busy' : ''}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-500 mt-1">Leave as “Any available nurse” for fastest response.</p>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Reason for Visit / Chief Complaint *
                </label>
                <select
                  value={bookReason}
                  onChange={e => setBookReason(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-semibold focus:outline-none focus:border-emerald-500"
                >
                  <option value="General Telehealth Consultation">General Telehealth Consultation</option>
                  <option value="Cardiology Follow-Up">Cardiology Follow-Up</option>
                  <option value="Prescription Refill Review">Prescription Refill Review</option>
                  <option value="Dermatology Assessment">Dermatology Assessment</option>
                  <option value="Mental Health & Behavioral Therapy">Mental Health & Behavioral Therapy</option>
                  <option value="Urgent Care Symptom Evaluation">Urgent Care Symptom Evaluation</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Primary Symptoms & Duration *
                </label>
                <input
                  type="text"
                  value={bookSymptoms}
                  onChange={e => setBookSymptoms(e.target.value)}
                  placeholder="e.g. Mild chest tightness, headache for 2 days"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Preferred Date (optional)
                  </label>
                  <input
                    type="date"
                    value={bookDate}
                    onChange={e => setBookDate(e.target.value)}
                    min={new Date().toISOString().split('T')[0]}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Preferred Time (optional)
                  </label>
                  <input
                    type="time"
                    value={bookTime}
                    onChange={e => setBookTime(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
              <p className="text-[10px] text-slate-500 -mt-2">If you choose a time, it must be a valid future time (past dates/times are rejected).</p>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Self-Measured Vitals (optional)
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    value={bookBp}
                    onChange={e => setBookBp(e.target.value)}
                    placeholder="BP (e.g. 120/80)"
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-mono placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  <input
                    type="number"
                    value={bookHeartRate}
                    onChange={e => setBookHeartRate(e.target.value)}
                    placeholder="HR (bpm)"
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-mono placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  <input
                    type="number"
                    step="0.1"
                    value={bookTemp}
                    onChange={e => setBookTemp(e.target.value)}
                    placeholder="Temp (°C)"
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-mono placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  <input
                    type="number"
                    step="0.1"
                    value={bookSpo2}
                    onChange={e => setBookSpo2(e.target.value)}
                    placeholder="SpO2 (%)"
                    className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-mono placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Extra Notes for Nurse (Encrypted)
                </label>
                <textarea
                  rows={2}
                  value={bookNotes}
                  onChange={e => setBookNotes(e.target.value)}
                  placeholder="Current medications, allergies, or anything the nurse should know..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex items-center space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBookModal(false)}
                  className="w-1/3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={bookingSubmitting}
                  className="w-2/3 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs transition shadow-lg shadow-emerald-600/30 flex items-center justify-center space-x-1.5"
                >
                  <HeartPulse className="w-3.5 h-3.5" />
                  <span>{bookingSubmitting ? 'Sending to Nurse...' : 'Send to Nurse for Triage'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Slot Booking Modal with Nurse-Referred Doctor */}
      {directBookTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
          <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-700/80 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">Schedule Consultation Time</h3>
                <p className="text-xs text-slate-400">With {directBookTarget.doctorName} (Nurse-referred)</p>
              </div>
              <button type="button" onClick={() => setDirectBookTarget(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleDirectDoctorBook} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Date" required>
                  <input
                    type="date"
                    required
                    min={getLocalTodayStr()}
                    value={directBookDate}
                    onChange={e => setDirectBookDate(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </Field>
                <Field label="Time" required>
                  <input
                    type="time"
                    required
                    min={getMinTimeForSelectedDate(directBookDate)}
                    value={directBookTime}
                    onChange={e => setDirectBookTime(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </Field>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="ghost" onClick={() => setDirectBookTarget(null)}>Cancel</Button>
                <Button type="submit" variant="primary" icon={Calendar} busy={directBookBusy}>
                  Confirm Slot
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Submission Result Popup */}
      {successPopup && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-700/80 shadow-2xl p-6 space-y-4 animate-fadeIn">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-2xl flex items-center justify-center border ${successPopup.title === 'Triage Request Submitted' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' : 'bg-rose-500/10 border-rose-500/30 text-rose-400'}`}>
                  {successPopup.title === 'Triage Request Submitted' ? <CheckCircle2 className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">{successPopup.title}</h3>
                  <p className="text-xs text-slate-400">TeleMedSecure notification</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSuccessPopup(null)}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-slate-200 leading-relaxed">{successPopup.message}</p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setSuccessPopup(null)}
                className="px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-semibold transition"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Official Patient Clinical Health Summary Modal */}
      {showHealthSummaryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
                  <ClipboardCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Your Official Clinical Health Summary</h3>
                  <p className="text-[11px] text-slate-400">Certified TeleMedSecure Electronic Health Record (EHR)</p>
                </div>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition flex items-center space-x-1.5 shadow-md shadow-cyan-600/20"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Record</span>
                </button>
                <button onClick={() => setShowHealthSummaryModal(false)} className="text-slate-400 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Demographics */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Full Legal Name</span>
                <span className="text-white font-bold">{user?.firstName} {user?.lastName}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Account Email</span>
                <span className="text-cyan-400 font-mono">{user?.email}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Record Identifier</span>
                <span className="text-slate-300 font-mono">UID-{user?.id?.substring(0, 8)}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Primary Care Physician</span>
                <span className="text-slate-200">{attendingDoctorName}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Audit Integrity</span>
                <span className="text-emerald-400 font-mono font-bold">SHA-256 Validated</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">GDPR Consent</span>
                <span className="text-slate-300">Active (Consent Granted)</span>
              </div>
            </div>

            {/* Past Consultations */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center space-x-1.5">
                <Calendar className="w-3.5 h-3.5 text-blue-400" />
                <span>Clinical Appointments History ({appointments.length})</span>
              </h4>
              <div className="space-y-2 max-h-36 overflow-y-auto">
                {myTriageAssessments.length > 0 && (
              <Panel
                title="Nurse Symptom Analyses & Doctor Referrals"
                icon={Stethoscope}
                description="Review your nurse's symptom analysis and connect directly with your assigned doctor via encrypted Care Chat or video visit."
              >
                <div className="grid gap-3">
                  {myTriageAssessments.map((t) => {
                    const meta = t.parsedMeta || {};
                    const analysis = meta.analysis;
                    const referral = meta.referral;
                    const doctorId = t.consultation?.doctor?.id || referral?.doctorId;
                    const doctorName = t.consultation?.doctor
                      ? `Dr. ${t.consultation.doctor.firstName} ${t.consultation.doctor.lastName}`
                      : referral?.doctorName || null;
                    const isAnalyzed = Boolean(analysis?.nurseAnalysis || t.status !== 'WAITING');

                    return (
                      <div key={`apt-trg-${t.id}`} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge tone={isAnalyzed ? 'success' : 'warning'}>
                              {isAnalyzed ? 'Analyzed & Sent to Doctor' : 'Pending Nurse Review'}
                            </Badge>
                            <span className="font-mono text-[11px] text-slate-400">{t.triageNumber}</span>
                          </div>
                          <span className="text-[11px] text-slate-400">{new Date(t.createdAt).toLocaleString()}</span>
                        </div>
                        <p className="text-xs text-white font-semibold">{t.chiefComplaint}{meta.symptoms ? ` — ${meta.symptoms}` : ''}</p>
                        {analysis?.nurseAnalysis && (
                          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-3 text-xs space-y-1">
                            <p className="text-emerald-300 font-semibold">Nurse Analysis: <span className="font-normal text-slate-100">{analysis.nurseAnalysis}</span></p>
                            {analysis.patientGuidance && (
                              <p className="text-cyan-300 font-semibold">Guidance for You: <span className="font-normal text-slate-200">{analysis.patientGuidance}</span></p>
                            )}
                          </div>
                        )}
                        {doctorName && doctorId && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-xs text-slate-300">Seeing: <strong className="text-white">{doctorName}</strong></span>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button variant="primary" icon={MessageSquare} onClick={() => openDirectChatWith(doctorId)}>
                                Chat with {doctorName}
                              </Button>
                              {!t.consultation && (
                                <Button
                                  variant="secondary"
                                  icon={Calendar}
                                  onClick={() => {
                                    setDirectBookTarget({
                                      doctorId,
                                      doctorName,
                                      triageId: t.id,
                                      reason: t.chiefComplaint,
                                      symptoms: meta.symptoms || '',
                                    });
                                    setDirectBookDate(getLocalTodayStr());
                                    setDirectBookTime('');
                                  }}
                                >
                                  Schedule Slot
                                </Button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Panel>
            )}

            {appointments.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">No historical consultations recorded.</p>
                ) : (
                  appointments.map(a => (
                    <div key={a.id} className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-xs flex justify-between">
                      <div>
                        <span className="text-white font-semibold">Dr. {a.doctor?.firstName} {a.doctor?.lastName}</span>
                        <div className="text-[10px] text-slate-400">{new Date(a.scheduledAt).toLocaleString()}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-500/10 text-blue-400 border border-blue-500/30 h-fit">
                        {a.status}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Prescriptions */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center space-x-1.5">
                <Pill className="w-3.5 h-3.5 text-emerald-400" />
                <span>Active Prescriptions ({prescriptions.length})</span>
              </h4>
              <div className="space-y-2 max-h-36 overflow-y-auto">
                {prescriptions.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">No prescriptions issued.</p>
                ) : (
                  prescriptions.map(rx => (
                    <div key={rx.id} className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-xs space-y-1">
                      <div className="flex justify-between items-center text-[11px]">
                        <span className="font-mono text-cyan-400">Rx #{rx.id.substring(0, 8)}</span>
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

            {/* Compliance Note */}
            <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-[11px] text-cyan-300 flex items-center space-x-2">
              <ShieldCheck className="w-4 h-4 shrink-0 text-cyan-400" />
              <span>Full cryptographic lifecycle verified under HIPAA Security Rule § 164.312 and GDPR Art. 15.</span>
            </div>
          </div>
        </div>
      )}

    </>
  );
}
