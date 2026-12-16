import { Router } from 'express';
import crypto from 'crypto';
import { PrismaClient, Role, NotificationType, AccessGrantStatus } from '@prisma/client';
import { requireAuth, requireRole } from '../middlewares/auth';
import { encryptDataEnvelope, decryptDataEnvelope } from '../utils/crypto';
import {
  getAccessiblePatientIds,
  canViewPatient,
  liveGrantWhere,
  logPatientAccess,
} from '../services/panelAccess.service';
import { notify } from '../services/notification.service';
import { createChainedAuditEvent } from '../services/audit.service';

const router = Router();
const prisma = new PrismaClient();

router.use(requireAuth);

interface VitalsData {
  bpSystolic: number;
  bpDiastolic: number;
  heartRate: number;
  temp: number;
  spO2: number;
  respRate?: number;
  consciousness?: string;
  symptoms?: string;
  clinicalNote?: string;
  submittedByRole?: string;
  submittedById?: string;
  assignedNurseId?: string;
  assignedNurseName?: string;
  nurseSignature?: {
    signed: boolean;
    nurseId: string;
    nurseName: string;
    licenseNo?: string | null;
    signedAt: string;
    signatureHash: string;
    clinicalNote?: string;
  } | null;
}

const buildNurseSignature = (
  recordKey: string,
  patientId: string,
  vitalsPayload: VitalsData,
  nurse: { id: string; firstName: string; lastName: string; medicalLicenseNo?: string | null },
  clinicalNote?: string
) => {
  const signedAt = new Date().toISOString();
  const digest = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        recordKey,
        patientId,
        bpSystolic: vitalsPayload.bpSystolic,
        bpDiastolic: vitalsPayload.bpDiastolic,
        heartRate: vitalsPayload.heartRate,
        temp: vitalsPayload.temp,
        spO2: vitalsPayload.spO2,
        nurseId: nurse.id,
        signedAt,
      })
    )
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();

  return {
    signed: true,
    nurseId: nurse.id,
    nurseName: `${nurse.firstName} ${nurse.lastName}`,
    licenseNo: nurse.medicalLicenseNo || 'RN-VERIFIED',
    signedAt,
    signatureHash: digest,
    ...(clinicalNote ? { clinicalNote } : {}),
  };
};

// Directory of active nurses for remote patients to choose from
router.get('/nurses', async (_req, res) => {
  try {
    const nurses = await prisma.user.findMany({
      where: { role: Role.NURSE, isActive: true },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        specialty: true,
        medicalLicenseNo: true,
        verificationStatus: true,
      },
      orderBy: { lastName: 'asc' },
      take: 100,
    });
    res.json(nurses);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch nurses directory', details: err.message });
  }
});

// Remote patient submits self-recorded signs & vitals to a chosen nurse for professional signature
router.post('/patient-submit', requireRole([Role.PATIENT]), async (req, res) => {
  try {
    const user = (req as any).user;
    const { nurseId, vitals } = req.body || {};
    const v = vitals as VitalsData;

    if (!nurseId) {
      return res.status(400).json({ error: 'Please select a nurse to review and sign your vitals' });
    }
    if (!v || typeof v !== 'object') {
      return res.status(400).json({ error: 'Vitals payload is required' });
    }

    const nurse = await prisma.user.findFirst({
      where: { id: String(nurseId), role: { in: [Role.NURSE, Role.TRIAGE_OFFICER] }, isActive: true },
      select: { id: true, firstName: true, lastName: true, medicalLicenseNo: true },
    });
    if (!nurse) {
      return res.status(404).json({ error: 'Selected nurse not found or inactive' });
    }

    const enrichedVitals: VitalsData = {
      bpSystolic: Number(v.bpSystolic),
      bpDiastolic: Number(v.bpDiastolic),
      heartRate: Number(v.heartRate),
      temp: Number(v.temp),
      spO2: Number(v.spO2),
      respRate: v.respRate ? Number(v.respRate) : undefined,
      consciousness: v.consciousness || 'ALERT',
      symptoms: typeof v.symptoms === 'string' ? v.symptoms.trim() : '',
      submittedByRole: 'PATIENT',
      submittedById: user.id,
      assignedNurseId: nurse.id,
      assignedNurseName: `Nurse ${nurse.firstName} ${nurse.lastName}`,
      nurseSignature: null,
    };

    const { encryptedDek, dekIv, dekAuthTag, ciphertext, iv, authTag } = encryptDataEnvelope(
      JSON.stringify(enrichedVitals)
    );

    const record = await prisma.vitalSign.create({
      data: {
        patientId: user.id,
        capturedById: nurse.id,
        encryptedVitals: ciphertext,
        vitalsIv: iv,
        vitalsAuthTag: authTag,
        encryptedDek,
        dekIv,
        dekAuthTag,
        sentToPatientAt: null, // Held until the chosen nurse signs & certifies
      },
    });

    await createChainedAuditEvent({
      action: 'PATIENT_SUBMIT_VITALS_FOR_NURSE_SIGN',
      resource: `VitalSign:${record.id}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
    });

    await notify({
      userId: nurse.id,
      type: NotificationType.GENERIC,
      title: 'Remote patient vitals awaiting your signature',
      body: `${user.firstName} ${user.lastName} recorded remote signs & vitals and selected you to review and sign them professionally.`,
      link: '/nurse?tab=vitals',
    });

    res.status(201).json({
      id: record.id,
      assignedNurseId: nurse.id,
      assignedNurseName: `Nurse ${nurse.firstName} ${nurse.lastName}`,
      awaitingSignature: true,
      message: `Signs & vitals sent to Nurse ${nurse.firstName} ${nurse.lastName} for professional signature.`,
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to submit remote vitals', details: err.message });
  }
});

router.post('/', requireRole([Role.DOCTOR, Role.NURSE, Role.TRIAGE_OFFICER, Role.ADMIN]), async (req, res) => {
  try {
    const user = (req as any).user;
    const { consultationId, patientId: reqPatientId, vitals, sendToPatient = true } = req.body;
    const v = vitals as VitalsData;

    if (!v || typeof v !== 'object') {
      return res.status(400).json({ error: 'Vitals payload is required' });
    }

    let resolvedConsultationId: string | null = null;
    let resolvedPatientId: string | null = reqPatientId || null;

    if (consultationId) {
      const consultation = await prisma.consultation.findUnique({ where: { id: consultationId } });
      if (consultation) {
        resolvedConsultationId = consultation.id;
        resolvedPatientId = resolvedPatientId || consultation.patientId;
      } else if (!resolvedPatientId) {
        // Fallback: caller may have passed a patientId in the consultationId selector
        const patient = await prisma.user.findFirst({ where: { id: consultationId, role: Role.PATIENT } });
        if (patient) resolvedPatientId = patient.id;
      }
    }

    if (!resolvedPatientId) {
      return res.status(400).json({ error: 'Valid patient or consultation is required' });
    }

    const nurseRecord = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, firstName: true, lastName: true, medicalLicenseNo: true },
    });

    const signedVitalsPayload: VitalsData = {
      ...v,
      submittedByRole: user.role,
      submittedById: user.id,
      assignedNurseId: user.id,
      assignedNurseName: `${user.firstName} ${user.lastName}`,
      nurseSignature: buildNurseSignature(
        `new-${Date.now()}`,
        resolvedPatientId,
        v,
        nurseRecord || { id: user.id, firstName: user.firstName || 'Clinical', lastName: user.lastName || 'Nurse' },
        v.clinicalNote
      ),
    };

    const { encryptedDek, dekIv, dekAuthTag, ciphertext, iv, authTag } = encryptDataEnvelope(JSON.stringify(signedVitalsPayload));
    const sentAt = sendToPatient ? new Date() : null;

    const record = await prisma.vitalSign.create({
      data: {
        consultationId: resolvedConsultationId,
        patientId: resolvedPatientId,
        capturedById: user.id,
        encryptedVitals: ciphertext,
        vitalsIv: iv,
        vitalsAuthTag: authTag,
        encryptedDek,
        dekIv,
        dekAuthTag,
        sentToPatientAt: sentAt,
      },
    });

    await createChainedAuditEvent({
      action: sendToPatient ? 'CREATE_AND_SEND_VITALS_TO_PATIENT' : 'CREATE_VITALS',
      resource: `VitalSign:${record.id}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
    });

    const flags: string[] = [];
    if (v.bpSystolic > 140 || v.bpDiastolic > 90) flags.push(`Hypertension (${v.bpSystolic}/${v.bpDiastolic})`);
    if (v.heartRate > 100 || v.heartRate < 60) flags.push(`Abnormal HR (${v.heartRate} bpm)`);
    if (v.spO2 < 92) flags.push(`Hypoxia (${v.spO2}%)`);
    if (v.temp > 38) flags.push(`Fever (${v.temp}°C)`);

    if (flags.length > 0 && resolvedConsultationId) {
      await prisma.clinicalFlag.create({
        data: {
          consultationId: resolvedConsultationId,
          patientId: resolvedPatientId,
          flagType: 'ABNORMAL_VITALS',
          description: flags.join(', '),
          severity: v.spO2 < 90 || v.bpSystolic > 180 ? 'HIGH' : 'MEDIUM',
        },
      });
    }

    if (sendToPatient) {
      await notify({
        userId: resolvedPatientId,
        type: NotificationType.GENERIC,
        title: 'New vital signs sent to you',
        body: `${user.firstName} ${user.lastName} captured your vital signs and sent them to your portal. Choose your preferred doctor and share an access key when ready.`,
        link: '/patient?tab=vitals',
      });
    }

    res.status(201).json({
      id: record.id,
      patientId: resolvedPatientId,
      consultationId: resolvedConsultationId,
      sentToPatientAt: record.sentToPatientAt,
      message: sendToPatient ? 'Vitals encrypted and sent to patient' : 'Vitals stored',
      flagged: flags.length > 0,
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to store vital signs', details: err.message });
  }
});

// Nurse professionally signs & certifies patient-submitted (or captured) vital signs
router.post('/:id/sign', requireRole([Role.NURSE, Role.TRIAGE_OFFICER, Role.ADMIN]), async (req, res) => {
  try {
    const user = (req as any).user;
    const { clinicalNote, vitalsOverrides } = req.body || {};

    const record = await prisma.vitalSign.findUnique({
      where: { id: String(req.params.id) },
      include: { consultation: true },
    });
    if (!record) return res.status(404).json({ error: 'Vital sign record not found' });

    const targetPatientId = record.patientId || record.consultation?.patientId;
    if (!targetPatientId) return res.status(400).json({ error: 'No patient linked to this vital sign record' });

    const existingPlain = decryptDataEnvelope(
      record.encryptedVitals,
      record.vitalsIv,
      record.vitalsAuthTag,
      record.encryptedDek,
      record.dekIv,
      record.dekAuthTag
    );
    const parsed = JSON.parse(existingPlain) as VitalsData;

    const mergedVitals: VitalsData = {
      ...parsed,
      ...(vitalsOverrides && typeof vitalsOverrides === 'object' ? vitalsOverrides : {}),
      clinicalNote: typeof clinicalNote === 'string' && clinicalNote.trim() ? clinicalNote.trim() : parsed.clinicalNote,
    };

    const nurseRecord = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, firstName: true, lastName: true, medicalLicenseNo: true },
    });

    const signature = buildNurseSignature(
      record.id,
      targetPatientId,
      mergedVitals,
      nurseRecord || { id: user.id, firstName: user.firstName || 'Clinical', lastName: user.lastName || 'Nurse' },
      mergedVitals.clinicalNote
    );

    mergedVitals.nurseSignature = signature;

    const { encryptedDek, dekIv, dekAuthTag, ciphertext, iv, authTag } = encryptDataEnvelope(
      JSON.stringify(mergedVitals)
    );

    const updated = await prisma.vitalSign.update({
      where: { id: record.id },
      data: {
        patientId: targetPatientId,
        capturedById: user.id,
        encryptedVitals: ciphertext,
        vitalsIv: iv,
        vitalsAuthTag: authTag,
        encryptedDek,
        dekIv,
        dekAuthTag,
        sentToPatientAt: new Date(),
      },
    });

    await createChainedAuditEvent({
      action: 'NURSE_SIGN_VITALS',
      resource: `VitalSign:${record.id}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
    });

    await notify({
      userId: targetPatientId,
      type: NotificationType.GENERIC,
      title: 'Vital signs professionally signed by your nurse',
      body: `Nurse ${user.firstName} ${user.lastName} reviewed and signed your vital signs (Sig #${signature.signatureHash}). You can now send them to your preferred doctor.`,
      link: '/patient?tab=vitals',
    });

    res.json({
      id: updated.id,
      sentToPatientAt: updated.sentToPatientAt,
      nurseSignature: signature,
      vitals: mergedVitals,
      message: 'Vital signs professionally signed and released to patient.',
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to sign vital signs', details: err.message });
  }
});

// Explicitly send a captured vital sign record back to the patient
router.post('/:id/send-to-patient', requireRole([Role.NURSE, Role.TRIAGE_OFFICER, Role.DOCTOR, Role.ADMIN]), async (req, res) => {
  try {
    const user = (req as any).user;
    const record = await prisma.vitalSign.findUnique({
      where: { id: String(req.params.id) },
      include: { consultation: true },
    });
    if (!record) return res.status(404).json({ error: 'Vital sign record not found' });

    const targetPatientId = record.patientId || record.consultation?.patientId;
    if (!targetPatientId) return res.status(400).json({ error: 'No patient linked to this vital sign record' });

    const updated = await prisma.vitalSign.update({
      where: { id: record.id },
      data: {
        patientId: targetPatientId,
        sentToPatientAt: record.sentToPatientAt || new Date(),
      },
    });

    await createChainedAuditEvent({
      action: 'SEND_VITALS_TO_PATIENT',
      resource: `VitalSign:${record.id}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
    });

    await notify({
      userId: targetPatientId,
      type: NotificationType.GENERIC,
      title: 'Vital signs sent to your portal',
      body: `${user.firstName} ${user.lastName} sent your captured vital signs to you. Choose your preferred doctor and issue an access key to share them.`,
      link: '/patient?tab=vitals',
    });

    res.json({ id: updated.id, sentToPatientAt: updated.sentToPatientAt, message: 'Vitals sent to patient' });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to send vitals to patient', details: err.message });
  }
});

// Patient views all their vital signs (both pending nurse signature and professionally signed)
router.get('/my-vitals', requireRole([Role.PATIENT]), async (req, res) => {
  try {
    const user = (req as any).user;
    const records = await prisma.vitalSign.findMany({
      where: {
        OR: [
          { patientId: user.id },
          { consultation: { patientId: user.id } },
        ],
      },
      include: {
        capturedBy: { select: { id: true, firstName: true, lastName: true, role: true, medicalLicenseNo: true } },
        consultation: { select: { id: true, scheduledAt: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const decrypted = records.map(vs => {
      try {
        const plaintext = decryptDataEnvelope(
          vs.encryptedVitals,
          vs.vitalsIv,
          vs.vitalsAuthTag,
          vs.encryptedDek,
          vs.dekIv,
          vs.dekAuthTag
        );
        const parsed = JSON.parse(plaintext) as VitalsData;
        const isSigned = Boolean(parsed?.nurseSignature?.signed || vs.sentToPatientAt);
        return {
          id: vs.id,
          consultationId: vs.consultationId,
          vitals: parsed,
          capturedBy: vs.capturedBy,
          nurseSignature: parsed?.nurseSignature || null,
          signed: isSigned,
          awaitingSignature: !isSigned,
          sentToPatientAt: vs.sentToPatientAt,
          createdAt: vs.createdAt,
        };
      } catch {
        return null;
      }
    }).filter(Boolean);

    res.json(decrypted);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to retrieve your vital signs', details: err.message });
  }
});

// Nurse views recent vitals they captured and their send-to-patient status
router.get('/nurse/recent', requireRole([Role.NURSE, Role.TRIAGE_OFFICER, Role.ADMIN]), async (req, res) => {
  try {
    const user = (req as any).user;
    const records = await prisma.vitalSign.findMany({
      where: { capturedById: user.id },
      include: {
        patient: { select: { id: true, firstName: true, lastName: true, email: true } },
        consultation: {
          include: { patient: { select: { id: true, firstName: true, lastName: true, email: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });

    const items = records.map(vs => {
      let vitals: VitalsData | null = null;
      try {
        vitals = JSON.parse(
          decryptDataEnvelope(vs.encryptedVitals, vs.vitalsIv, vs.vitalsAuthTag, vs.encryptedDek, vs.dekIv, vs.dekAuthTag)
        );
      } catch {
        vitals = null;
      }
      const p = vs.patient || vs.consultation?.patient || null;
      const isSigned = Boolean(vitals?.nurseSignature?.signed || vs.sentToPatientAt);
      return {
        id: vs.id,
        patientId: vs.patientId || vs.consultation?.patientId || null,
        patientName: p ? `${p.firstName} ${p.lastName}` : 'Assigned Patient',
        vitals,
        submittedByRole: vitals?.submittedByRole || 'NURSE',
        symptoms: vitals?.symptoms || '',
        nurseSignature: vitals?.nurseSignature || null,
        signed: isSigned,
        awaitingSignature: !isSigned,
        sentToPatientAt: vs.sentToPatientAt,
        createdAt: vs.createdAt,
      };
    });

    res.json(items);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to load recent nurse vitals', details: err.message });
  }
});

// Doctor views shared patient vital signs — ONLY decrypted after the patient's key is redeemed
router.get('/doctor/shared', requireRole([Role.DOCTOR]), async (req, res) => {
  try {
    const user = (req as any).user;
    const grants = await prisma.accessGrant.findMany({
      where: {
        granteeId: user.id,
        scope: { in: ['VITALS_READ', 'RECORDS_READ'] },
      },
      include: {
        patient: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const now = Date.now();
    const seenPatients = new Set<string>();
    const results: any[] = [];

    for (const g of grants) {
      if (seenPatients.has(g.patientId)) continue;
      const isDead =
        g.status === AccessGrantStatus.BURNED ||
        g.status === AccessGrantStatus.REVOKED ||
        Boolean(g.burnedAt) ||
        Boolean(g.revokedAt) ||
        g.expiresAt.getTime() <= now;

      if (isDead) continue;

      seenPatients.add(g.patientId);
      const unlocked = Boolean(g.redeemedAt);

      if (!unlocked) {
        // Key not yet given/redeemed: withhold all vital sign values
        results.push({
          grantId: g.id,
          patient: g.patient,
          unlocked: false,
          status: 'AWAITING_KEY',
          purpose: g.purpose,
          expiresAt: g.expiresAt,
          createdAt: g.createdAt,
          vitals: [],
        });
        continue;
      }

      const vitalRows = await prisma.vitalSign.findMany({
        where: {
          sentToPatientAt: { not: null },
          OR: [
            { patientId: g.patientId },
            { consultation: { patientId: g.patientId } },
          ],
        },
        include: {
          capturedBy: { select: { id: true, firstName: true, lastName: true, role: true } },
        },
        orderBy: { createdAt: 'desc' },
      });

      const decryptedVitals = vitalRows.map(vs => {
        try {
          const plaintext = decryptDataEnvelope(
            vs.encryptedVitals,
            vs.vitalsIv,
            vs.vitalsAuthTag,
            vs.encryptedDek,
            vs.dekIv,
            vs.dekAuthTag
          );
          const parsed = JSON.parse(plaintext);
          return {
            id: vs.id,
            vitals: parsed,
            capturedBy: vs.capturedBy,
            nurseSignature: parsed?.nurseSignature || null,
            sentToPatientAt: vs.sentToPatientAt,
            createdAt: vs.createdAt,
          };
        } catch {
          return null;
        }
      }).filter(Boolean);

      if (decryptedVitals.length > 0) {
        await logPatientAccess({
          patientId: g.patientId,
          viewerId: user.id,
          viewerRole: user.role,
          action: 'READ_VITALS',
          resourceType: 'VITAL_SIGNS',
          resourceId: g.id,
        });
      }

      results.push({
        grantId: g.id,
        patient: g.patient,
        unlocked: true,
        status: 'UNLOCKED',
        purpose: g.purpose,
        expiresAt: g.expiresAt,
        redeemedAt: g.redeemedAt,
        createdAt: g.createdAt,
        vitals: decryptedVitals,
      });
    }

    res.json(results);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to retrieve shared vital signs', details: err.message });
  }
});

// Create clinical triage flag / escalation alert
router.post('/clinical-flags', requireRole([Role.DOCTOR, Role.NURSE, Role.TRIAGE_OFFICER, Role.ADMIN]), async (req, res) => {
  try {
    const user = (req as any).user;
    const { consultationId, type, severity, flagReason, description, patientId: reqPatientId } = req.body;

    let patientId = reqPatientId;
    let resolvedConsultationId = consultationId;

    if (consultationId) {
      const consultation = await prisma.consultation.findUnique({ where: { id: consultationId } });
      if (consultation) {
        patientId = consultation.patientId;
      }
    }

    if (!resolvedConsultationId && patientId) {
      const consultation = await prisma.consultation.findFirst({
        where: { patientId },
        orderBy: { scheduledAt: 'desc' }
      });
      if (consultation) {
        resolvedConsultationId = consultation.id;
      }
    }

    if (!resolvedConsultationId || !patientId) {
      return res.status(400).json({ error: 'Valid consultation and patient association required to register clinical flag' });
    }

    const flag = await prisma.clinicalFlag.create({
      data: {
        consultationId: resolvedConsultationId,
        patientId,
        flagType: type || 'NEWS2_ALERT',
        description: flagReason || description || 'Clinical escalation flag registered',
        severity: severity || 'HIGH'
      },
      include: {
        patient: { select: { id: true, firstName: true, lastName: true, email: true } },
        consultation: { select: { id: true, scheduledAt: true } }
      }
    });

    await prisma.auditEvent.create({
      data: {
        action: 'CREATE_CLINICAL_FLAG',
        resource: `ClinicalFlag:${flag.id}`,
        userId: user.id,
        ipAddress: req.ip || 'unknown'
      }
    });

    res.status(201).json(flag);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to dispatch clinical flag', details: err.message });
  }
});

router.get('/:id', async (req, res) => {
  const recordId = req.params.id;
  const user = (req as any).user;

  const record = await prisma.vitalSign.findUnique({ where: { id: recordId }, include: { consultation: true } });
  if (!record) return res.status(404).json({ error: 'Not found' });

  const ownerPatientId = record.patientId || record.consultation?.patientId;
  if (user.role === Role.ADMIN) return res.status(403).json({ error: 'Admins cannot view clinical content' });
  if (user.role === Role.PATIENT && ownerPatientId !== user.id) return res.status(403).json({ error: 'Access denied' });
  if (user.role === Role.DOCTOR) {
    if (!ownerPatientId || !(await canViewPatient(user, ownerPatientId))) {
      return res.status(403).json({ error: 'Patient access key required to view vital signs' });
    }
  }
  if (user.role === Role.NURSE && record.capturedById !== user.id) {
    if (!ownerPatientId || !(await canViewPatient(user, ownerPatientId))) {
      return res.status(403).json({ error: 'Access denied' });
    }
  }

  const plaintext = decryptDataEnvelope(record.encryptedVitals, record.vitalsIv, record.vitalsAuthTag, record.encryptedDek, record.dekIv, record.dekAuthTag);

  await prisma.auditEvent.create({
    data: { action: 'READ_VITALS', resource: `VitalSign:${recordId}`, userId: user.id, ipAddress: req.ip || 'unknown' }
  });

  if (ownerPatientId && user.role !== Role.PATIENT) {
    await logPatientAccess({
      patientId: ownerPatientId,
      viewerId: user.id,
      viewerRole: user.role,
      action: 'READ_VITALS',
      resourceType: 'VITAL_SIGNS',
      resourceId: recordId,
    });
  }

  res.json({ id: record.id, consultationId: record.consultationId, vitals: JSON.parse(plaintext), createdAt: record.createdAt });
});

router.get('/consultation/:consultationId', async (req, res) => {
  try {
    const consultationId = req.params.consultationId;
    const user = (req as any).user;

    if (user.role === Role.ADMIN) return res.status(403).json({ error: 'Admins cannot view clinical content' });

    const consultation = await prisma.consultation.findUnique({
      where: { id: consultationId },
      include: {
        clinicalFlags: true,
        vitalSigns: { orderBy: { createdAt: 'desc' } }
      }
    });

    if (!consultation) return res.status(404).json({ error: 'Consultation not found' });
    if (user.role === Role.PATIENT && consultation.patientId !== user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }
    if ((user.role === Role.DOCTOR || user.role === Role.NURSE) && !(await canViewPatient(user, consultation.patientId))) {
      return res.status(403).json({ error: 'Patient access key required to view vital signs' });
    }

    const decryptedVitals = consultation.vitalSigns.map(vs => {
      try {
        const plaintext = decryptDataEnvelope(
          vs.encryptedVitals,
          vs.vitalsIv,
          vs.vitalsAuthTag,
          vs.encryptedDek,
          vs.dekIv,
          vs.dekAuthTag
        );
        return {
          id: vs.id,
          consultationId: vs.consultationId,
          vitals: JSON.parse(plaintext),
          createdAt: vs.createdAt
        };
      } catch {
        return null;
      }
    }).filter(Boolean);

    res.json({
      consultationId,
      vitals: decryptedVitals,
      clinicalFlags: consultation.clinicalFlags
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to retrieve consultation vitals', details: err.message });
  }
});

router.get('/clinical-flags/all', async (req, res) => {
  try {
    const user = (req as any).user;
    let whereClause: any = {};
    if (user.role === Role.PATIENT) {
      whereClause = { patientId: user.id };
    } else if (user.role === Role.ADMIN) {
      return res.status(403).json({ error: 'Admins cannot view clinical content' });
    } else if (user.role === Role.DOCTOR || user.role === Role.NURSE) {
      // Clinicians only see flags raised for patients on their own panel.
      const accessible = await getAccessiblePatientIds(user);
      if (accessible !== null) whereClause = { patientId: { in: accessible } };
    }

    const flags = await prisma.clinicalFlag.findMany({
      where: whereClause,
      include: {
        patient: { select: { id: true, firstName: true, lastName: true, email: true } },
        consultation: { select: { id: true, scheduledAt: true } }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json(flags);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to retrieve clinical flags', details: err.message });
  }
});

export default router;
