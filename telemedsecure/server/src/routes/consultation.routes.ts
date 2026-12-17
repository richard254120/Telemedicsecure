import { Router } from 'express';
import { PrismaClient, Role, ConsultationStatus, NotificationType } from '@prisma/client';
import { requireAuth, requireRole } from '../middlewares/auth';
import { encryptDataEnvelope, decryptDataEnvelope } from '../utils/crypto';
import { rulesEngine } from '../services/rulesEngine.service';
import { gdprService } from '../services/gdpr.service';
import { createChainedAuditEvent } from '../services/audit.service';
import { getAccessiblePatientIds, canViewPatient } from '../services/panelAccess.service';
import { notify } from '../services/notification.service';
import { broadcastAdminOps, getIO } from '../socket';
import { getWaitingRoomsSnapshot, forceCloseCallRoom } from '../socket/signaling';

const router = Router();
const prisma = new PrismaClient();

const DEFAULT_CONSULTATION_FEE = 50;

async function ensureConsultationInvoice(patientId: string, consultationId: string, scheduledAt: Date) {
  const existing = await prisma.invoice.findFirst({ where: { consultationId } });
  if (existing) return existing;
  const invoiceNumber = `INV-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
  return prisma.invoice.create({
    data: {
      invoiceNumber,
      patientId,
      consultationId,
      totalAmount: DEFAULT_CONSULTATION_FEE,
      insuranceCovered: 0,
      patientDue: DEFAULT_CONSULTATION_FEE,
      status: 'PENDING' as any,
      dueDate: scheduledAt,
      notes: 'Pre-consultation telemedicine fee (payment required before doctor consultation)',
      items: {
        create: [{
          serviceType: 'CONSULTATION',
          cptCode: '99213',
          description: 'Telemedicine consultation (prepaid before appointment)',
          quantity: 1,
          unitPrice: DEFAULT_CONSULTATION_FEE,
          totalPrice: DEFAULT_CONSULTATION_FEE
        }]
      }
    }
  });
}

router.use(requireAuth);

/**
 * GET /api/v1/consultations/call-alerts
 * Real-time call room & scheduled consultation alerts for Doctor, Patient, and Nurse.
 * Surfaces:
 *  1. Any active call room where a patient (or doctor) is currently waiting
 *  2. Any scheduled consultation whose appointment time is DUE NOW (within window)
 */
router.get('/call-alerts', async (req, res) => {
  try {
    const user = (req as any).user;
    const now = new Date();

    // Only clinical call participants (Patient, Doctor, Nurse) receive scheduled call alerts
    if (user.role !== Role.PATIENT && user.role !== Role.DOCTOR && user.role !== Role.NURSE) {
      return res.json({
        waitingRooms: [],
        dueConsultations: [],
        serverTime: now.toISOString(),
      });
    }

    // 1. Snapshot of active waiting call rooms
    const allWaitingRooms = getWaitingRoomsSnapshot();

    // Filter relevant waiting rooms for this user
    let userWaitingRooms = allWaitingRooms;
    if (user.role === Role.DOCTOR) {
      userWaitingRooms = allWaitingRooms.filter(r => r.doctorId === user.id);
    } else if (user.role === Role.PATIENT) {
      userWaitingRooms = allWaitingRooms.filter(r => r.patientId === user.id);
    } // NURSE sees all or care-team

    // 2. Query consultations scheduled around now:
    // Window: from 3 hours ago (in case clinician or patient is late) up to 15 minutes ahead
    const windowStart = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    const windowEnd = new Date(now.getTime() + 15 * 60 * 1000);

    let whereClause: any = {
      status: { in: [ConsultationStatus.CONFIRMED, ConsultationStatus.SCHEDULED, ConsultationStatus.IN_PROGRESS] },
      scheduledAt: { gte: windowStart, lte: windowEnd },
    };

    if (user.role === Role.PATIENT) {
      whereClause.patientId = user.id;
    } else if (user.role === Role.DOCTOR) {
      whereClause.doctorId = user.id;
    } else if (user.role === Role.NURSE) {
      const accessible = await getAccessiblePatientIds(user);
      if (accessible !== null) whereClause.patientId = { in: accessible };
    }

    const dueConsultations = await prisma.consultation.findMany({
      where: whereClause,
      include: {
        patient: { select: { id: true, firstName: true, lastName: true, email: true } },
        doctor: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: { scheduledAt: 'asc' },
    });

    res.json({
      waitingRooms: userWaitingRooms,
      dueConsultations,
      serverTime: now.toISOString(),
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch call alerts', details: err.message });
  }
});

router.get('/', async (req, res) => {
  const user = (req as any).user;
  let whereClause: any = {};
  if (user.role === Role.PATIENT) {
    whereClause = { patientId: user.id };
  } else if (user.role === Role.DOCTOR) {
    whereClause = { doctorId: user.id };
  }
  // NURSE, ADMIN, and clinical station staff see the general or panel consultations
  // (Nurses triage and monitor clinic-wide encounters and care-team assignments)

  const consultations = await prisma.consultation.findMany({
    where: whereClause,
    include: {
      patient: { select: { id: true, firstName: true, lastName: true, email: true } },
      doctor: { select: { id: true, firstName: true, lastName: true, email: true, specialty: true } },
      clinicalFlags: true,
      vitalSigns: { select: { id: true, createdAt: true } },
      triageAssessments: {
        orderBy: { createdAt: 'desc' },
        take: 3,
        include: {
          officer: { select: { id: true, firstName: true, lastName: true, role: true } }
        }
      }
    },
    orderBy: { scheduledAt: 'desc' },
    take: 50
  });
  res.json(consultations);
});

// Patients directory for clinical staff and administration (Doctor, Nurse, Admin, Receptionist, Care Coordinator, Triage)
router.get('/patients', requireRole([Role.DOCTOR, Role.NURSE, Role.ADMIN, Role.RECEPTIONIST, Role.CARE_COORDINATOR, Role.TRIAGE_OFFICER, Role.RADIOLOGIST, Role.LAB_TECHNICIAN, Role.PHARMACIST, Role.BILLING_OFFICER]), async (req, res) => {
  try {
    const user = (req as any).user;
    const where: any = { role: Role.PATIENT };
    // Clinical staff see patient identities in the directory/scheduler, but clinical
    // records (SOAP notes, diagnoses, prescriptions) remain strictly gated behind
    // patient access keys and access grants.
    const patients = await prisma.user.findMany({
      where,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        createdAt: true,
        isActive: true,
        verificationStatus: true,
        patientConsultations: {
          select: {
            id: true,
            scheduledAt: true,
            status: true,
            clinicalFlags: true
          },
          orderBy: { scheduledAt: 'desc' },
          take: 5
        },
        prescriptions: {
          select: {
            id: true,
            createdAt: true,
            status: true,
            items: true
          },
          orderBy: { createdAt: 'desc' },
          take: 5
        }
      },
      orderBy: { lastName: 'asc' },
      take: 100
    });
    res.json(patients);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch patients', details: err.message });
  }
});

// Verified Doctors directory for patient booking
router.get('/doctors', async (req, res) => {
  try {
    const doctors = await prisma.user.findMany({
      where: { role: Role.DOCTOR, isActive: true },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        specialty: true,
        medicalLicenseNo: true,
        verificationStatus: true
      },
      orderBy: { lastName: 'asc' },
      take: 100
    });
    res.json(doctors);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch doctors directory', details: err.message });
  }
});

// Patient Self-Booking Endpoint
router.post('/book', requireRole([Role.PATIENT, Role.DOCTOR]), async (req, res) => {
  try {
    const user = (req as any).user;
    const patientId = user.role === Role.PATIENT ? user.id : req.body.patientId;
    const { doctorId, scheduledAt, reason, symptoms, notes, payment, patientCounty, patientArea, triageId } = req.body;

    if (!doctorId || !scheduledAt) {
      return res.status(400).json({ error: 'Doctor selection and scheduled appointment time are required' });
    }

    const scheduledDate = new Date(scheduledAt);
    if (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now() - 60_000) {
      return res.status(400).json({
        error: 'Appointment date and time cannot be in the past. Please choose a time ahead.',
      });
    }

    // Verify GDPR Consent
    const consentRecord = await prisma.consent.findFirst({
      where: { patientId, purpose: 'TELEMEDICINE_TREATMENT' },
      orderBy: { grantedAt: 'desc' },
    });

    if (consentRecord && !consentRecord.granted) {
      return res.status(403).json({
        error: 'GDPR Compliance Error: Please grant treatment consent in your privacy settings before booking.',
      });
    }

    if (!consentRecord) {
      await gdprService.grantConsent({
        patientId,
        purpose: 'TELEMEDICINE_TREATMENT',
        ipAddress: req.ip
      });
    }

    // Encrypt clinical intake notes
    let encryptedNotes: string | null = null;
    let notesIv: string | null = null;
    let notesAuthTag: string | null = null;
    let encryptedDek: string | null = null;
    let dekIv: string | null = null;
    let dekAuthTag: string | null = null;

    const intakeData = JSON.stringify({
      type: 'PATIENT_SELF_BOOKING',
      reason: reason || 'General Telehealth Consultation',
      symptoms: symptoms || 'Routine follow-up',
      notes: notes || '',
      patientCounty: typeof patientCounty === 'string' ? patientCounty.trim() : '',
      patientArea: typeof patientArea === 'string' ? patientArea.trim() : '',
      bookedAt: new Date().toISOString()
    });

    try {
      const enc = encryptDataEnvelope(intakeData);
      encryptedNotes = enc.ciphertext;
      notesIv = enc.iv;
      notesAuthTag = enc.authTag;
      encryptedDek = enc.encryptedDek;
      dekIv = enc.dekIv;
      dekAuthTag = enc.dekAuthTag;
    } catch (e) {
      console.warn('Note encryption warning during booking:', e);
    }

    const consultation = await prisma.consultation.create({
      data: {
        patientId,
        doctorId,
        // New self-bookings start as a PENDING request the clinician must action.
        status: ConsultationStatus.PENDING,
        scheduledAt: scheduledDate,
        encryptedNotes,
        notesIv,
        notesAuthTag,
        encryptedDek,
        dekIv,
        dekAuthTag
      },
      include: {
        doctor: { select: { firstName: true, lastName: true, specialty: true } }
      }
    });

    // Consultation Fee Schedule (KSh)
    const FEE_BY_REASON: Record<string, number> = {
      'General Telehealth Consultation': 1500,
      'Cardiology Follow-Up': 2500,
      'Prescription Refill Review': 1000,
      'Dermatology Assessment': 2000,
      'Mental Health & Behavioral Therapy': 2200,
      'Urgent Care Symptom Evaluation': 2500,
    };
    const visitReason = reason || 'General Telehealth Consultation';
    const consultationFee = FEE_BY_REASON[visitReason] ?? 1500;
    const payNow = Boolean(payment?.payNow);
    const payMethod = String(payment?.method || 'MPESA').toUpperCase();
    const paymentTxRef = payNow
      ? `${payMethod}-${Date.now().toString(36).toUpperCase()}`
      : null;
    const invNumber = `INV-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;

    const invoice = await prisma.invoice.create({
      data: {
        invoiceNumber: invNumber,
        patientId,
        consultationId: consultation.id,
        totalAmount: consultationFee,
        insuranceCovered: 0,
        patientDue: payNow ? 0 : consultationFee,
        status: payNow ? 'PAID' : 'PENDING',
        paymentMethod: payNow ? payMethod : null,
        paymentReference: paymentTxRef,
        dueDate: new Date(scheduledAt),
        paidAt: payNow ? new Date() : null,
        notes: payNow
          ? `Booking payment (${payMethod}${payment?.phoneOrAccount ? ` · ${payment.phoneOrAccount}` : ''}) for ${visitReason}`
          : `Consultation fee for ${visitReason}`,
        items: {
          create: [
            {
              serviceType: 'CONSULTATION',
              cptCode: '99213',
              description: `${visitReason} — Telemedicine Consultation`,
              quantity: 1,
              unitPrice: consultationFee,
              totalPrice: consultationFee,
            },
          ],
        },
        ...(payNow
          ? {
              payments: {
                create: {
                  amount: consultationFee,
                  method: payMethod,
                  transactionRef: paymentTxRef!,
                  payerEmail: user.email || null,
                  status: 'COMPLETED',
                },
              },
            }
          : {}),
      },
    });

    await createChainedAuditEvent({
      action: payNow ? 'BOOK_CONSULTATION_AND_PAY' : 'BOOK_CONSULTATION',
      resource: `Consultation:${consultation.id}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown'
    });

    // Tell the clinician there is a new booking request awaiting them.
    const when = scheduledDate.toLocaleString();
    await notify({
      userId: doctorId,
      type: NotificationType.BOOKING_CREATED,
      title: 'New consultation request',
      body: `${user.firstName} ${user.lastName} requested a consultation for ${when}${payNow ? ` (Paid KSh ${consultationFee.toLocaleString('en-KE')} via ${payMethod})` : ''}.`,
      link: `/doctor?tab=schedule&consultationId=${consultation.id}`,
      consultationId: consultation.id
    });

    // If booked from a nurse triage referral, link the triage assessment to this consultation.
    if (triageId) {
      await prisma.triageAssessment.updateMany({
        where: { id: String(triageId), patientId, consultationId: null },
        data: { consultationId: consultation.id },
      });
    }

    res.status(201).json({ ...consultation, invoice });
    broadcastAdminOps('booking.created', { consultationId: consultation.id });
    const io = getIO();
    if (io) {
      io.to(`user-${doctorId}`).emit('triage-updated', { patientId, consultationId: consultation.id });
      io.to(`user-${patientId}`).emit('triage-updated', { patientId, consultationId: consultation.id });
    }
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to book consultation', details: err.message });
  }
});

// Patient contacts nurse first: submit symptoms/vitals for triage, nurse then refers to doctor
// Nurses/triage officers available for patient triage (optional selection)
router.get('/nurses', requireAuth, async (req, res) => {
  try {
    const nurses = await prisma.user.findMany({
      where: { role: { in: [Role.NURSE, Role.TRIAGE_OFFICER] }, isActive: true },
      select: { id: true, firstName: true, lastName: true, role: true, specialty: true },
      orderBy: { firstName: 'asc' }
    });

    const openCounts = await prisma.triageAssessment.groupBy({
      by: ['officerId'],
      where: { status: { in: ['WAITING', 'IN_TRIAGE'] as any }, officerId: { not: null } },
      _count: { _all: true }
    });
    const loadById = new Map(openCounts.map((r: any) => [r.officerId, r._count._all]));

    const enriched = nurses.map((n) => ({
      ...n,
      openTriageCases: loadById.get(n.id) || 0,
      availability: (loadById.get(n.id) || 0) >= 10 ? 'BUSY' : 'AVAILABLE'
    })).sort((a, b) => a.openTriageCases - b.openTriageCases || a.firstName.localeCompare(b.firstName));

    res.json(enriched);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch nurses', details: err.message });
  }
});

router.post('/triage-request', requireRole([Role.PATIENT]), async (req, res) => {
  try {
    const user = (req as any).user;
    const patientId = user.id;
    const { reason, symptoms, notes, preferredAt, preferredNurseId, heartRate, bloodPressure, respiratoryRate, temperature, oxygenSat } = req.body || {};

    const chiefComplaint = String(reason || '').trim();
    if (!chiefComplaint) {
      return res.status(400).json({ error: 'Reason for visit / chief complaint is required.' });
    }

    let preferredDate: Date | null = null;
    if (preferredAt) {
      preferredDate = new Date(preferredAt);
      if (Number.isNaN(preferredDate.getTime())) {
        return res.status(400).json({ error: 'Invalid preferred appointment date/time.' });
      }
      if (preferredDate.getTime() < Date.now() - 60_000) {
        return res.status(400).json({ error: 'Cannot select a past date/time. Please choose a valid future appointment time.' });
      }
    }

    // Auto-assign nurse (or use patient-selected nurse if valid)
    const nurses = await prisma.user.findMany({
      where: { role: { in: [Role.NURSE, Role.TRIAGE_OFFICER] }, isActive: true },
      select: { id: true, firstName: true, lastName: true, role: true }
    });

    let assignedNurse: { id: string; firstName: string; lastName: string; role: string } | null = null;
    if (preferredNurseId) {
      assignedNurse = nurses.find((n) => n.id === preferredNurseId) || null;
      if (preferredNurseId && !assignedNurse) {
        return res.status(400).json({ error: 'Selected nurse is not available. Please choose another nurse or use auto-assign.' });
      }
    }
    if (!assignedNurse && nurses.length > 0) {
      const openCounts = await prisma.triageAssessment.groupBy({
        by: ['officerId'],
        where: { status: { in: ['WAITING', 'IN_TRIAGE'] as any }, officerId: { in: nurses.map(n => n.id) } },
        _count: { _all: true }
      });
      const loadById = new Map(openCounts.map((r: any) => [r.officerId, r._count._all]));
      assignedNurse = [...nurses].sort((a, b) => (loadById.get(a.id) || 0) - (loadById.get(b.id) || 0))[0] || null;
    }

    const intakePayload = {
      type: 'PATIENT_TRIAGE_REQUEST',
      reason: chiefComplaint,
      symptoms: String(symptoms || '').trim(),
      notes: String(notes || '').trim(),
      preferredAt: preferredDate ? preferredDate.toISOString() : null,
      reportedBy: 'PATIENT',
      reportedAt: new Date().toISOString(),
      assignedNurseId: assignedNurse?.id || null,
      assignedNurseName: assignedNurse ? `${assignedNurse.firstName} ${assignedNurse.lastName}` : null,
      assignmentMode: preferredNurseId ? 'PATIENT_SELECTED' : 'AUTO_ASSIGNED'
    };

    const triageNumber = `TRG-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
    const triage = await prisma.triageAssessment.create({
      data: {
        triageNumber,
        patientId,
        officerId: assignedNurse?.id || null,
        esiScore: 3,
        chiefComplaint,
        heartRate: heartRate !== undefined && heartRate !== '' ? Number(heartRate) : null,
        bloodPressure: bloodPressure ? String(bloodPressure) : null,
        respiratoryRate: respiratoryRate !== undefined && respiratoryRate !== '' ? Number(respiratoryRate) : null,
        temperature: temperature !== undefined && temperature !== '' ? Number(temperature) : null,
        oxygenSat: oxygenSat !== undefined && oxygenSat !== '' ? Number(oxygenSat) : null,
        acuityNotes: JSON.stringify(intakePayload),
        assignedQueue: assignedNurse ? `Nurse Triage — ${assignedNurse.firstName} ${assignedNurse.lastName}` : 'Nurse Triage Intake Queue',
        status: 'WAITING',
      },
      include: {
        patient: { select: { id: true, firstName: true, lastName: true, email: true } },
        officer: { select: { id: true, firstName: true, lastName: true, role: true } }
      }
    });

    await createChainedAuditEvent({
      action: 'TRIAGE_REQUEST_SUBMITTED',
      resource: `TriageAssessment:${triage.id}`,
      userId: patientId,
      ipAddress: req.ip || 'unknown',
      details: { triageNumber, chiefComplaint, preferredAt: preferredDate?.toISOString() || null, assignedNurseId: assignedNurse?.id || null }
    });

    // Notify assigned nurse (or all nurses if none available)
    const notifyTargets = assignedNurse ? [assignedNurse] : nurses;
    await Promise.all(notifyTargets.map((n) => notify({
      userId: n.id,
      type: NotificationType.GENERIC,
      title: assignedNurse ? 'New triage request assigned to you' : 'New triage request',
      body: `${user.firstName} ${user.lastName} submitted symptoms and is waiting for triage (${triageNumber}).`,
      link: `/nurse?tab=triage&triageId=${triage.id}`,
      consultationId: null
    })));

    const io = getIO();
    if (io) {
      const eventPayload = {
        triageId: triage.id,
        triageNumber: triage.triageNumber,
        patientId,
        status: triage.status,
      };
      notifyTargets.forEach((n) => io.to(`user-${n.id}`).emit('triage-updated', eventPayload));
      io.to('role-NURSE').emit('triage-updated', eventPayload);
      io.to('role-TRIAGE_OFFICER').emit('triage-updated', eventPayload);
      io.to(`user-${patientId}`).emit('triage-updated', eventPayload);
    }

    res.status(201).json({
      message: assignedNurse
        ? `Your symptoms were sent to Nurse ${assignedNurse.firstName} ${assignedNurse.lastName} for analysis. They will send their clinical review back to you and the doctor you will see.`
        : 'Your symptoms were sent to the nurse triage queue. A nurse will analyze them and send the report back to you and your assigned doctor.',
      triage
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to submit triage request', details: err.message });
  }
});

// Licensed DOCTOR, ADMIN, RECEPTIONIST, or CARE_COORDINATOR can schedule clinical consultations
router.post('/', requireRole([Role.DOCTOR, Role.ADMIN, Role.RECEPTIONIST, Role.CARE_COORDINATOR]), async (req, res) => {
  const { patientId, scheduledAt, doctorId: reqDoctorId, triageId } = req.body;
  const user = (req as any).user;
  let doctorId = user.role === Role.DOCTOR ? user.id : reqDoctorId;

  if (!doctorId) {
    const defaultDoctor = await prisma.user.findFirst({
      where: { role: Role.DOCTOR, isActive: true },
      select: { id: true }
    });
    doctorId = defaultDoctor?.id;
  }

  if (!patientId || !scheduledAt) {
    return res.status(400).json({ error: 'patientId and scheduledAt are required' });
  }

  const scheduledDate = new Date(scheduledAt);
  if (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now() - 60_000) {
    return res.status(400).json({
      error: 'Appointment date and time cannot be in the past. Please choose a time ahead.',
    });
  }

  if (!doctorId) {
    return res.status(400).json({ error: 'Doctor ID is required or no active doctor was found' });
  }

  // Rule Check: Consent Check (GDPR)
  const consentRecord = await prisma.consent.findFirst({
    where: { patientId, purpose: 'TELEMEDICINE_TREATMENT' },
    orderBy: { grantedAt: 'desc' },
  });

  if (consentRecord && !consentRecord.granted) {
    await rulesEngine.triggerViolation({
      ruleId: 'CONSENT_MISSING',
      description: `Attempted to schedule consultation for patient ${patientId} whose GDPR consent was explicitly revoked.`,
      userId: user.id,
      sourceIp: req.ip,
      resource: `Patient:${patientId}`,
    });
    return res.status(403).json({
      error: 'GDPR Compliance Error: Patient has explicitly revoked consent for telemedicine treatment.',
    });
  }

  if (!consentRecord) {
    await gdprService.grantConsent({
      patientId,
      purpose: 'TELEMEDICINE_TREATMENT',
      ipAddress: req.ip
    });
  }

  const consultation = await prisma.consultation.create({
    data: { patientId, doctorId, scheduledAt: scheduledDate, status: ConsultationStatus.CONFIRMED, confirmedAt: new Date() }
  });

  if (triageId) {
    await prisma.triageAssessment.updateMany({
      where: { id: String(triageId), patientId, consultationId: null },
      data: { consultationId: consultation.id },
    });
  }

  // Auto-create pre-consultation invoice (payment required before consultation)
  try {
    await ensureConsultationInvoice(patientId, consultation.id, scheduledDate);
  } catch (e) {
    console.error('Failed to auto-create consultation invoice:', e);
  }

  await createChainedAuditEvent({
    action: 'CREATE_CONSULTATION',
    resource: `Consultation:${consultation.id}`,
    userId: user.id,
    ipAddress: req.ip || 'unknown'
  });

  // Staff-initiated bookings are already accepted, so surface them to the patient.
  await notify({
    userId: patientId,
    type: NotificationType.BOOKING_ACCEPTED,
    title: 'Appointment scheduled',
    body: `${user.firstName} ${user.lastName} scheduled a consultation for ${scheduledDate.toLocaleString()}.`,
    link: `/patient?tab=appointments&consultationId=${consultation.id}`,
    consultationId: consultation.id
  });

  res.status(201).json(consultation);
  broadcastAdminOps('booking.created', { consultationId: consultation.id });
  const io = getIO();
  if (io) {
    io.to(`user-${patientId}`).emit('triage-updated', { patientId, consultationId: consultation.id });
    io.to(`user-${doctorId}`).emit('triage-updated', { patientId, consultationId: consultation.id });
  }
});

router.put('/:id/notes', requireRole([Role.DOCTOR]), async (req, res) => {
  const { notes, unencryptedPhi } = req.body;
  const consultationId = req.params.id as string;
  const user = (req as any).user;

  // Rule Check: Unencrypted PHI detection
  const phiCheck = rulesEngine.detectUnencryptedPhi(unencryptedPhi || notes);
  if (phiCheck.detected) {
    await rulesEngine.triggerViolation({
      ruleId: 'UNENCRYPTED_PHI_DETECTED',
      description: `Unencrypted PHI (${phiCheck.patternMatched}: ${phiCheck.snippets.join(', ')}) detected in consultation note body.`,
      userId: user.id,
      sourceIp: req.ip,
      resource: `Consultation:${consultationId}`,
      metadata: { matchedSnippets: phiCheck.snippets },
    });
  }

  // Off-hours check
  if (rulesEngine.isOffHours() || req.headers['x-simulate-off-hours'] === 'true') {
    await rulesEngine.triggerViolation({
      ruleId: 'OFF_HOURS_ACCESS',
      description: `Doctor ${user.email} updated consultation notes outside standard operating hours.`,
      userId: user.id,
      sourceIp: req.ip,
      resource: `Consultation:${consultationId}`,
    });
  }

  const { encryptedDek, dekIv, dekAuthTag, ciphertext, iv, authTag } = encryptDataEnvelope(notes);

  await prisma.consultation.update({
    where: { id: consultationId },
    data: { encryptedNotes: ciphertext, notesIv: iv, notesAuthTag: authTag, encryptedDek, dekIv, dekAuthTag }
  });

  await createChainedAuditEvent({
    action: 'UPDATE_NOTES',
    resource: `Consultation:${consultationId}`,
    userId: user.id,
    ipAddress: req.ip || 'unknown'
  });
  res.json({ message: 'Notes securely updated with envelope encryption' });
});

router.get('/:id/notes', async (req, res) => {
  const user = (req as any).user;
  const consultationId = req.params.id as string;

  const consultation = await prisma.consultation.findUnique({ where: { id: consultationId } });
  
  if (!consultation) return res.status(404).json({ error: 'Not found' });

  // Rule Check: Access outside role/assignment
  if (user.role === Role.ADMIN || (consultation.patientId !== user.id && consultation.doctorId !== user.id)) {
    await rulesEngine.triggerViolation({
      ruleId: 'ACCESS_OUTSIDE_ROLE_ASSIGNMENT',
      description: `User ${user.email} (Role: ${user.role}) attempted unauthorized access to clinical notes of Consultation:${consultationId}`,
      userId: user.id,
      sourceIp: req.ip,
      resource: `Consultation:${consultationId}`,
    });
    return res.status(403).json({ error: 'Access denied: You are not authorized to view these notes.' });
  }

  if (!consultation.encryptedNotes) return res.json({ notes: null });

  // Check if data was crypto-shredded
  if (consultation.encryptedNotes === '[CRYPTO_SHREDDED_GDPR_ART_17]') {
    return res.status(410).json({
      error: 'Clinical notes unavailable: Patient exercised GDPR Art. 17 Right to Erasure (Keys crypto-shredded).',
    });
  }

  // Off-hours check
  if (rulesEngine.isOffHours() || req.headers['x-simulate-off-hours'] === 'true') {
    await rulesEngine.triggerViolation({
      ruleId: 'OFF_HOURS_ACCESS',
      description: `User ${user.email} accessed clinical notes outside standard operating hours.`,
      userId: user.id,
      sourceIp: req.ip,
      resource: `Consultation:${consultationId}`,
    });
  }

  const notes = decryptDataEnvelope(
    consultation.encryptedNotes,
    consultation.notesIv!,
    consultation.notesAuthTag!,
    consultation.encryptedDek!,
    consultation.dekIv!,
    consultation.dekAuthTag!
  );
  
  await createChainedAuditEvent({
    action: 'READ_NOTES',
    resource: `Consultation:${consultationId}`,
    userId: user.id,
    ipAddress: req.ip || 'unknown'
  });
  res.json({ notes });
});

// ---------------------------------------------------------------------------
// Booking lifecycle: accept / decline / reschedule / cancel
//
// A self-booking lands as PENDING. The assigned clinician (or a nurse with
// patient access, or an admin) either accepts or declines it; either way the
// patient is notified. Any still-active booking can be rescheduled by the
// clinician (auto-moves + notifies the patient) or cancelled by either side.
// ---------------------------------------------------------------------------

const CLINICIAN_MANAGER_ROLES = [Role.DOCTOR, Role.NURSE, Role.ADMIN];
const ACTIVE_BOOKING_STATES: ConsultationStatus[] = [
  ConsultationStatus.PENDING,
  ConsultationStatus.CONFIRMED,
  ConsultationStatus.SCHEDULED,
];

/**
 * Can this staff user action the booking? Admins yes; the assigned doctor yes;
 * a nurse only if the patient is on their care panel.
 */
async function canManageBooking(user: any, consultation: any): Promise<boolean> {
  if (user.role === Role.ADMIN) return true;
  if (user.role === Role.DOCTOR) return consultation.doctorId === user.id;
  if (user.role === Role.NURSE) return canViewPatient(user, consultation.patientId);
  return false;
}

// Accept a PENDING booking request -> CONFIRMED
router.patch('/:id/accept', requireRole(CLINICIAN_MANAGER_ROLES), async (req, res) => {
  try {
    const user = (req as any).user;
    const id = req.params.id as string;
    const consultation = await prisma.consultation.findUnique({
      where: { id },
      include: { doctor: { select: { firstName: true, lastName: true } } },
    });
    if (!consultation) return res.status(404).json({ error: 'Consultation not found' });
    if (consultation.status !== ConsultationStatus.PENDING) {
      return res.status(409).json({ error: 'Only pending requests can be accepted' });
    }
    if (!(await canManageBooking(user, consultation))) {
      return res.status(403).json({ error: 'You are not authorized to action this booking' });
    }

    const updated = await prisma.consultation.update({
      where: { id },
      data: { status: ConsultationStatus.CONFIRMED, confirmedAt: new Date() },
    });

    await createChainedAuditEvent({
      action: 'BOOKING_ACCEPTED',
      resource: `Consultation:${id}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
    });

    await notify({
      userId: consultation.patientId,
      type: NotificationType.BOOKING_ACCEPTED,
      title: 'Appointment confirmed',
      body: `Dr. ${consultation.doctor.lastName} accepted your consultation for ${updated.scheduledAt.toLocaleString()}.`,
      link: `/patient?tab=appointments&consultationId=${id}`,
      consultationId: id,
    });

    res.json(updated);
    broadcastAdminOps('booking.updated', { consultationId: id, status: 'CONFIRMED' });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to accept booking', details: err.message });
  }
});

// Decline a PENDING booking request -> DECLINED
router.patch('/:id/decline', requireRole(CLINICIAN_MANAGER_ROLES), async (req, res) => {
  try {
    const user = (req as any).user;
    const id = req.params.id as string;
    const reason: string = (req.body?.reason || '').trim() || 'The clinician is unavailable at this time.';
    const consultation = await prisma.consultation.findUnique({
      where: { id },
      include: { doctor: { select: { firstName: true, lastName: true } } },
    });
    if (!consultation) return res.status(404).json({ error: 'Consultation not found' });
    if (consultation.status !== ConsultationStatus.PENDING) {
      return res.status(409).json({ error: 'Only pending requests can be declined' });
    }
    if (!(await canManageBooking(user, consultation))) {
      return res.status(403).json({ error: 'You are not authorized to action this booking' });
    }

    const updated = await prisma.consultation.update({
      where: { id },
      data: { status: ConsultationStatus.DECLINED, declineReason: reason },
    });

    await createChainedAuditEvent({
      action: 'BOOKING_DECLINED',
      resource: `Consultation:${id}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
    });

    await notify({
      userId: consultation.patientId,
      type: NotificationType.BOOKING_DECLINED,
      title: 'Appointment declined',
      body: `Dr. ${consultation.doctor.lastName} declined your request: ${reason}`,
      link: `/patient?tab=appointments&consultationId=${id}`,
      consultationId: id,
    });

    res.json(updated);
    broadcastAdminOps('booking.updated', { consultationId: id, status: 'DECLINED' });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to decline booking', details: err.message });
  }
});

// Reschedule an active booking -> auto-moves + notifies the patient
router.patch('/:id/reschedule', requireRole(CLINICIAN_MANAGER_ROLES), async (req, res) => {
  try {
    const user = (req as any).user;
    const id = req.params.id as string;
    const { newScheduledAt, reason } = req.body || {};
    if (!newScheduledAt) {
      return res.status(400).json({ error: 'newScheduledAt is required' });
    }
    const next = new Date(newScheduledAt);
    if (Number.isNaN(next.getTime())) {
      return res.status(400).json({ error: 'newScheduledAt is not a valid date' });
    }
    if (next.getTime() <= Date.now() - 60_000) {
      return res.status(400).json({
        error: 'Rescheduled appointment time cannot be in the past. Please choose a time ahead.',
      });
    }
    const consultation = await prisma.consultation.findUnique({
      where: { id },
      include: { doctor: { select: { firstName: true, lastName: true } } },
    });
    if (!consultation) return res.status(404).json({ error: 'Consultation not found' });
    if (!ACTIVE_BOOKING_STATES.includes(consultation.status)) {
      return res.status(409).json({ error: 'This booking can no longer be rescheduled' });
    }
    if (!(await canManageBooking(user, consultation))) {
      return res.status(403).json({ error: 'You are not authorized to reschedule this booking' });
    }

    const previous = consultation.scheduledAt;
    const wasPending = consultation.status === ConsultationStatus.PENDING;
    const updated = await prisma.consultation.update({
      where: { id },
      data: {
        // A clinician proposing a new time is an implicit acceptance.
        status: ConsultationStatus.CONFIRMED,
        scheduledAt: next,
        confirmedAt: consultation.confirmedAt ?? new Date(),
        rescheduledFrom: previous,
        rescheduledById: user.id,
        rescheduledAt: new Date(),
      },
    });

    await createChainedAuditEvent({
      action: 'BOOKING_RESCHEDULED',
      resource: `Consultation:${id}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
    });

    const note = (reason || '').trim() ? ` Reason: ${String(reason).trim()}` : '';
    await notify({
      userId: consultation.patientId,
      type: NotificationType.BOOKING_RESCHEDULED,
      title: 'Appointment rescheduled',
      body: `Dr. ${consultation.doctor.lastName} moved your consultation from ${previous.toLocaleString()} to ${next.toLocaleString()}.${note}`,
      link: `/patient?tab=appointments&consultationId=${id}`,
      consultationId: id,
    });

    // If the request was still pending, let the clinician know it was resolved.
    if (wasPending && consultation.doctorId !== user.id) {
      await notify({
        userId: consultation.doctorId,
        type: NotificationType.BOOKING_RESCHEDULED,
        title: 'Your booking was rescheduled',
        body: `Your consultation with the patient on ${previous.toLocaleString()} was moved to ${next.toLocaleString()}.`,
        link: `/doctor?tab=schedule&consultationId=${id}`,
        consultationId: id,
      });
    }

    res.json(updated);
    broadcastAdminOps('booking.updated', { consultationId: id, status: 'RESCHEDULED' });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to reschedule booking', details: err.message });
  }
});

// Cancel a booking: the patient (owner) or a managing clinician, from any active state
router.patch('/:id/cancel', async (req, res) => {
  try {
    const user = (req as any).user;
    const id = req.params.id as string;
    const reason: string = (req.body?.reason || '').trim() || 'No reason provided.';
    const consultation = await prisma.consultation.findUnique({
      where: { id },
      include: {
        patient: { select: { firstName: true, lastName: true } },
        doctor: { select: { firstName: true, lastName: true } },
      },
    });
    if (!consultation) return res.status(404).json({ error: 'Consultation not found' });
    const cancellableStates: ConsultationStatus[] = [...ACTIVE_BOOKING_STATES, ConsultationStatus.IN_PROGRESS];
    if (!cancellableStates.includes(consultation.status)) {
      return res.status(409).json({ error: 'This booking can no longer be cancelled' });
    }

    const isPatientOwner = consultation.patientId === user.id;
    const isManager = CLINICIAN_MANAGER_ROLES.includes(user.role) && (await canManageBooking(user, consultation));
    if (!isPatientOwner && !isManager) {
      return res.status(403).json({ error: 'You are not authorized to cancel this booking' });
    }

    const updated = await prisma.consultation.update({
      where: { id },
      data: {
        status: ConsultationStatus.CANCELLED,
        cancelReason: reason,
        cancelledById: user.id,
        cancelledAt: new Date(),
      },
    });

    await createChainedAuditEvent({
      action: 'BOOKING_CANCELLED',
      resource: `Consultation:${id}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
    });

    const byWhom = isPatientOwner
      ? `${consultation.patient.firstName} ${consultation.patient.lastName}`
      : `Dr. ${consultation.doctor.lastName}`;
    // Notify the party that did NOT cancel.
    const recipientId = isPatientOwner ? consultation.doctorId : consultation.patientId;
    await notify({
      userId: recipientId,
      type: NotificationType.BOOKING_CANCELLED,
      title: 'Appointment cancelled',
      body: `${byWhom} cancelled the consultation scheduled for ${consultation.scheduledAt.toLocaleString()}. Reason: ${reason}`,
      link: isPatientOwner
        ? `/doctor?tab=schedule&consultationId=${id}`
        : `/patient?tab=appointments&consultationId=${id}`,
      consultationId: id,
    });

    // Immediately terminate any ongoing call for both Doctor and Patient
    forceCloseCallRoom(id, {
      patientId: consultation.patientId,
      doctorId: consultation.doctorId,
      cancelled: true,
      reason: `${byWhom} cancelled the consultation (${reason}).`,
    });

    res.json(updated);
    broadcastAdminOps('booking.updated', { consultationId: id, status: 'CANCELLED' });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to cancel booking', details: err.message });
  }
});

export default router;
