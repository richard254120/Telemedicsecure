import { Router, Request, Response, NextFunction } from 'express';
import { PrismaClient, Role, PrescriptionStatus, NotificationType } from '@prisma/client';
import argon2 from 'argon2';
import * as bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import * as crypto from 'crypto';
import { requireAuth, requireRole } from '../middlewares/auth';
import {
  canonicalJson,
  generateDoctorEd25519Keys,
  decryptDoctorPrivateKey,
  signPrescriptionCanonical,
  verifyPrescriptionCanonical
} from '../utils/crypto';
import { createChainedAuditEvent } from '../services/audit.service';
import { rulesEngine } from '../services/rulesEngine.service';
import { notify } from '../services/notification.service';

const router = Router();
const prisma = new PrismaClient();

// Optional auth middleware for verification endpoint (accessible to patients, pharmacists, or public scanner)
const optionalAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (token) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as any;
      const user = await prisma.user.findUnique({ where: { id: decoded.id } });
      if (user && user.isActive) {
        (req as any).user = user;
      }
    }
  } catch {
    // Non-fatal for optional auth
  }
  next();
};

// Helper: verify doctor password against Argon2 or Bcrypt hash
async function verifyDoctorPassword(hash: string, password: string): Promise<boolean> {
  try {
    if (hash.startsWith('$argon2')) {
      return await argon2.verify(hash, password);
    }
  } catch {}
  try {
    return await bcrypt.compare(password, hash);
  } catch {}
  return false;
}

// Build canonical payload for signing and verification
function buildCanonicalPayload(prescription: {
  id: string;
  consultationId: string;
  doctorId: string;
  items: Array<{ id: string; medication: string; dosage: string; instructions: string }>;
  createdAt: Date;
}): string {
  return canonicalJson({
    id: prescription.id,
    consultationId: prescription.consultationId,
    doctorId: prescription.doctorId,
    items: prescription.items.map(it => ({
      dosage: it.dosage,
      id: it.id,
      instructions: it.instructions,
      medication: it.medication
    })),
    createdAt: prescription.createdAt.toISOString()
  });
}

/* ------------------------------------------------------------------ *
 * Per-prescription "Stage 1 → Last" trail for the patient portal.
 *
 * Each prescription card in the patient dashboard shows its own trail, so
 * the stages must be scoped to that prescription's consultation, doctor and
 * signature instead of reusing the single patient-wide timeline.
 * ------------------------------------------------------------------ */

type PrescriptionTrailStage = {
  stage: number;
  key: string;
  title: string;
  description: string;
  status: 'COMPLETED' | 'IN_PROGRESS' | 'PENDING';
  actor: string | null;
  timestamp: Date | null;
  details: string | null;
  auditHash: string | null;
};

async function attachPrescriptionTrails(patientId: string, prescriptions: any[]) {
  if (prescriptions.length === 0) return prescriptions;

  const consultationIds = Array.from(new Set(prescriptions.map(rx => rx.consultationId as string)));
  const doctorIds = Array.from(new Set(prescriptions.map(rx => rx.doctorId as string)));

  const [vitals, grants, vitalsReads] = await Promise.all([
    prisma.vitalSign.findMany({
      where: { OR: [{ consultationId: { in: consultationIds } }, { patientId }] },
      include: { capturedBy: { select: { firstName: true, lastName: true, role: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.accessGrant.findMany({
      where: { patientId, granteeId: { in: doctorIds } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.patientAccessEvent.findMany({
      where: { patientId, action: 'READ_VITALS' },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  const auditEvents = await prisma.auditEvent.findMany({
    where: {
      resource: {
        in: [
          ...prescriptions.map(rx => `Prescription:${rx.id}`),
          ...grants.map(g => `AccessGrant:${g.id}`),
          ...vitals.map(v => `VitalSign:${v.id}`),
        ],
      },
    },
    include: { user: { select: { id: true, firstName: true, lastName: true, role: true } } },
    orderBy: { timestamp: 'asc' },
  });

  const eventsByResource = new Map<string, typeof auditEvents>();
  for (const event of auditEvents) {
    const bucket = eventsByResource.get(event.resource);
    if (bucket) bucket.push(event);
    else eventsByResource.set(event.resource, [event]);
  }

  return prescriptions.map(rx => {
    const history = eventsByResource.get(`Prescription:${rx.id}`) ?? [];
    const findEvent = (action: string) => history.find(e => e.action === action) || null;

    const rxVitals =
      vitals.find(v => v.consultationId === rx.consultationId) ||
      vitals.find(v => v.patientId === rx.consultation?.patientId) ||
      null;
    const grant = grants.filter(g => g.granteeId === rx.doctorId).slice(-1)[0] ?? null;
    const doctorVitalsRead = vitalsReads.filter(e => e.viewerId === rx.doctorId).slice(-1)[0] ?? null;
    const issueEvent = findEvent('ISSUE_PRESCRIPTION');
    const dispenseEvent = findEvent('DISPENSE_PRESCRIPTION');
    const revokeEvent = findEvent('REVOKE_PRESCRIPTION');
    const grantRedeemedEvent = grant
      ? (eventsByResource.get(`AccessGrant:${grant.id}`) ?? []).find(e => e.action === 'ACCESS_GRANT_REDEEMED')
      : null;
    const grantEvent = grant ? (eventsByResource.get(`AccessGrant:${grant.id}`) ?? [])[0] : null;
    const vitalEvent = rxVitals ? (eventsByResource.get(`VitalSign:${rxVitals.id}`) ?? [])[0] : null;

    const doctorName = rx.doctor ? `Dr. ${rx.doctor.firstName} ${rx.doctor.lastName}` : 'Prescribing physician';
    const isDispensed = rx.status === PrescriptionStatus.DISPENSED;
    const isRevoked = rx.status === PrescriptionStatus.REVOKED;

    const stages: PrescriptionTrailStage[] = [
      {
        stage: 1,
        key: 'VITALS_CAPTURED_AND_SENT',
        title: 'Nurse Captured & Sent Vitals',
        description: 'Vital signs captured, AES-256-GCM encrypted, and dispatched to your portal.',
        status: rxVitals ? 'COMPLETED' : 'PENDING',
        actor: rxVitals?.capturedBy
          ? `${rxVitals.capturedBy.firstName} ${rxVitals.capturedBy.lastName} (${rxVitals.capturedBy.role})`
          : null,
        timestamp: rxVitals?.sentToPatientAt || rxVitals?.createdAt || null,
        details: null,
        auditHash: vitalEvent?.hash ?? null,
      },
      {
        stage: 2,
        key: 'DOCTOR_KEY_ISSUED',
        title: 'Preferred Doctor Chosen & Key Issued',
        description: 'You selected this doctor and generated a one-time access key for the consultation.',
        status: grant ? 'COMPLETED' : 'PENDING',
        actor: grant ? doctorName : null,
        timestamp: grant?.createdAt ?? null,
        details: grant?.purpose ?? null,
        auditHash: grantEvent?.hash ?? null,
      },
      {
        stage: 3,
        key: 'DOCTOR_REDEEMED_AND_REVIEWED',
        title: 'Doctor Redeemed Key & Reviewed Vitals',
        description: 'The prescribing doctor unlocked your vitals before issuing this prescription.',
        status: grant?.redeemedAt || doctorVitalsRead ? 'COMPLETED' : 'PENDING',
        actor: doctorName,
        timestamp: doctorVitalsRead?.createdAt || grant?.redeemedAt || null,
        details: null,
        auditHash: grantRedeemedEvent?.hash ?? null,
      },
      {
        stage: 4,
        key: 'PRESCRIPTION_ISSUED',
        title: 'Prescription Issued',
        description: 'The clinician issued this e-prescription with its medication lines.',
        status: 'COMPLETED',
        actor: doctorName,
        timestamp: rx.createdAt,
        details: rx.items?.length ? `${rx.items.length} medication line(s)` : null,
        auditHash: issueEvent?.hash ?? null,
      },
      {
        stage: 5,
        key: 'PRESCRIPTION_SIGNED',
        title: 'Ed25519 Signed & Anchored to Audit Chain',
        description: 'The canonical RFC 8785 payload was signed with the doctor’s Ed25519 key and anchored to the ledger.',
        status: rx.signature ? 'COMPLETED' : 'PENDING',
        actor: rx.signature ? doctorName : null,
        timestamp: rx.signature?.createdAt ?? null,
        details: rx.signature?.algorithm ?? null,
        auditHash: rx.signature?.canonicalHash ?? issueEvent?.hash ?? null,
      },
      {
        stage: 6,
        key: 'PHARMACIST_DISPENSED',
        title: 'Pharmacist Verified & Dispensed',
        description: 'A licensed pharmacist verified the signature and dispensed this medication.',
        status: isDispensed ? 'COMPLETED' : 'PENDING',
        actor: dispenseEvent?.user
          ? `${dispenseEvent.user.firstName} ${dispenseEvent.user.lastName} (${dispenseEvent.user.role})`
          : isDispensed
            ? rx.statusReason || 'Clinical Pharmacist'
            : null,
        timestamp: dispenseEvent?.timestamp || (isDispensed ? rx.updatedAt : null),
        details: isDispensed ? rx.statusReason : isRevoked ? 'Prescription was revoked before dispensing.' : null,
        auditHash: dispenseEvent?.hash ?? null,
      },
    ];

    if (isRevoked) {
      stages.push({
        stage: 7,
        key: 'PRESCRIPTION_REVOKED',
        title: 'Prescription Revoked',
        description: 'The prescribing doctor revoked this prescription; it is no longer dispensable.',
        status: 'COMPLETED',
        actor: revokeEvent?.user
          ? `${revokeEvent.user.firstName} ${revokeEvent.user.lastName} (${revokeEvent.user.role})`
          : doctorName,
        timestamp: revokeEvent?.timestamp ?? rx.updatedAt,
        details: rx.statusReason ?? null,
        auditHash: revokeEvent?.hash ?? null,
      });
    }

    // The first outstanding stage is the one currently in progress.
    const firstIncomplete = stages.find(st => st.status === 'PENDING');
    if (firstIncomplete) firstIncomplete.status = 'IN_PROGRESS';

    return {
      ...rx,
      auditStages: stages,
      auditHistory: history.map(e => ({
        id: e.id,
        action: e.action,
        resource: e.resource,
        timestamp: e.timestamp,
        hash: e.hash,
        previousHash: e.prevHash,
        actor: e.user ? `${e.user.firstName} ${e.user.lastName}` : 'System',
        actorRole: e.user?.role || 'SYSTEM',
      })),
    };
  });
}

// ==========================================
// 1. VERIFY ENDPOINT (Public / Patient / Pharmacist)
// ==========================================
router.get('/:id/verify', optionalAuth, async (req: Request, res: Response) => {
  try {
    const prescriptionId = String(req.params.id);

    const prescription: any = await prisma.prescription.findUnique({
      where: { id: prescriptionId },
      include: {
        items: true,
        signature: true,
        doctor: { select: { id: true, firstName: true, lastName: true, email: true, doctorPublicKey: true } },
        consultation: {
          include: {
            patient: { select: { id: true, firstName: true, lastName: true, email: true } }
          }
        }
      }
    });

    if (!prescription || !prescription.signature) {
      return res.status(404).json({
        error: 'Prescription or digital signature not found',
        isValid: false,
        status: 'TAMPERED'
      });
    }

    // Reconstruct canonical data from existing DB records
    const canonicalPayload = buildCanonicalPayload(prescription);

    // Verify Ed25519 signature over SHA-256 of canonical data
    const { isValid, computedHash } = verifyPrescriptionCanonical(
      prescription.signature.publicKey,
      canonicalPayload,
      prescription.signature.signature
    );

    // Audit log verification event
    const callerId = (req as any).user?.id || null;
    await createChainedAuditEvent({
      action: 'VERIFY_PRESCRIPTION',
      resource: `Prescription:${prescriptionId}`,
      userId: callerId,
      ipAddress: req.ip || 'unknown',
      userAgent: (req.headers['user-agent'] as string) || 'unknown'
    });

    res.json({
      prescriptionId: prescription.id,
      isValid,
      status: isValid ? 'VALID' : 'TAMPERED',
      lifecycleStatus: prescription.status,
      statusReason: prescription.statusReason,
      canonicalHash: prescription.signature.canonicalHash,
      computedHash,
      doctor: {
        id: prescription.doctor.id,
        name: `Dr. ${prescription.doctor.firstName} ${prescription.doctor.lastName}`,
        email: prescription.doctor.email
      },
      patient: {
        id: prescription.consultation?.patient?.id,
        name: prescription.consultation?.patient
          ? `${prescription.consultation.patient.firstName} ${prescription.consultation.patient.lastName}`
          : 'Unknown Patient',
        email: prescription.consultation?.patient?.email
      },
      items: prescription.items,
      signature: {
        id: prescription.signature.id,
        algorithm: prescription.signature.algorithm,
        signature: prescription.signature.signature,
        publicKey: prescription.signature.publicKey,
        createdAt: prescription.signature.createdAt
      },
      canonicalPayload,
      issuedAt: prescription.createdAt,
      updatedAt: prescription.updatedAt
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Verification failed', details: err.message });
  }
});

// All subsequent routes require authentication
router.use(requireAuth);

// ==========================================
// 1B. NEARBY CHEMISTS & HOSPITALS DIRECTORY
// ==========================================
export interface PharmacyFacility {
  id: string;
  name: string;
  type: 'CHEMIST' | 'HOSPITAL';
  area: string;
  county: string;
  address: string;
  distanceKm: number;
  hours: string;
  phone: string;
  services: string[];
}

export const NEARBY_PHARMACIES: PharmacyFacility[] = [
  {
    id: 'pharm-goodlife-cbd',
    name: 'Goodlife Pharmacy — Kimathi Street',
    type: 'CHEMIST',
    area: 'Nairobi CBD',
    county: 'Nairobi',
    address: 'Kimathi House, Ground Floor, Kimathi St',
    distanceKm: 0.8,
    hours: 'Open 24 Hours',
    phone: '+254 709 988 001',
    services: ['Ed25519 QR Verification', 'Same-Day Pickup', 'Pharmacist Counseling'],
  },
  {
    id: 'hosp-nairobi-outpatient',
    name: 'The Nairobi Hospital — Outpatient Pharmacy',
    type: 'HOSPITAL',
    area: 'Kilimani',
    county: 'Nairobi',
    address: 'Argwings Kodhek Rd, Upper Hill / Kilimani',
    distanceKm: 2.1,
    hours: 'Open 24 Hours',
    phone: '+254 703 082 000',
    services: ['Hospital Formulary', 'EPCS Controlled Meds', '24/7 Dispensing'],
  },
  {
    id: 'hosp-agakhan-westlands',
    name: 'Aga Khan University Hospital — Main Pharmacy',
    type: 'HOSPITAL',
    area: 'Westlands',
    county: 'Nairobi',
    address: '3rd Parklands Ave, Limuru Rd',
    distanceKm: 3.4,
    hours: 'Open 24 Hours',
    phone: '+254 711 092 000',
    services: ['Specialist Oncology & Cardiac Meds', 'Ed25519 QR Verification', 'Insurance Direct Billing'],
  },
  {
    id: 'pharm-haltons-westlands',
    name: 'Haltons Pharmacy — Sarit Centre',
    type: 'CHEMIST',
    area: 'Westlands',
    county: 'Nairobi',
    address: 'Sarit Centre, Lower Ground Floor, Karuna Rd',
    distanceKm: 3.1,
    hours: '8:00 AM – 10:00 PM',
    phone: '+254 722 415 800',
    services: ['Express Pickup Counter', 'Cold-Chain Storage', 'Ed25519 QR Verification'],
  },
  {
    id: 'pharm-medipharm-kilimani',
    name: 'Medipharm Chemist — Yaya Centre',
    type: 'CHEMIST',
    area: 'Kilimani',
    county: 'Nairobi',
    address: 'Yaya Centre, Argwings Kodhek Rd',
    distanceKm: 2.4,
    hours: '7:30 AM – 10:30 PM',
    phone: '+254 733 612 940',
    services: ['Same-Day Pickup', 'Refill Reminders', 'NHIF / SHA Support'],
  },
  {
    id: 'pharm-careplus-kasarani',
    name: 'CarePlus Chemist — Thika Road Mall',
    type: 'CHEMIST',
    area: 'Kasarani',
    county: 'Nairobi',
    address: 'TRM Drive, Off Thika Superhighway',
    distanceKm: 4.7,
    hours: '8:00 AM – 10:00 PM',
    phone: '+254 718 540 210',
    services: ['Drive-Up Pickup', 'Ed25519 QR Verification', 'M-Pesa Paybill'],
  },
  {
    id: 'hosp-knh-pharmacy',
    name: 'Kenyatta National Hospital — Central Pharmacy',
    type: 'HOSPITAL',
    area: 'Upper Hill',
    county: 'Nairobi',
    address: 'Hospital Rd, Upper Hill',
    distanceKm: 2.9,
    hours: 'Open 24 Hours',
    phone: '+254 20 272 6300',
    services: ['Full Hospital Formulary', 'SHA / NHIF Accredited', '24/7 Emergency Dispensing'],
  },
  {
    id: 'hosp-mombasa-hospital',
    name: 'The Mombasa Hospital — Dispensing Pharmacy',
    type: 'HOSPITAL',
    area: 'Mombasa',
    county: 'Mombasa',
    address: 'Mama Ngina Dr, Kizingo',
    distanceKm: 1.6,
    hours: 'Open 24 Hours',
    phone: '+254 41 231 2191',
    services: ['24/7 Hospital Dispensing', 'Ed25519 QR Verification', 'Insurance Billing'],
  },
  {
    id: 'pharm-coast-nyali',
    name: 'Goodlife Pharmacy — Nyali Centre',
    type: 'CHEMIST',
    area: 'Mombasa',
    county: 'Mombasa',
    address: 'Links Rd, Nyali',
    distanceKm: 2.8,
    hours: '8:00 AM – 10:00 PM',
    phone: '+254 709 988 045',
    services: ['Express Counter Pickup', 'Pharmacist Counseling', 'Cold-Chain Meds'],
  },
  {
    id: 'hosp-avenue-kisumu',
    name: 'Avenue Hospital Kisumu — Outpatient Pharmacy',
    type: 'HOSPITAL',
    area: 'Kisumu',
    county: 'Kisumu',
    address: 'Jomo Kenyatta Highway, Kibuye',
    distanceKm: 1.9,
    hours: 'Open 24 Hours',
    phone: '+254 711 060 000',
    services: ['Hospital Formulary', 'Ed25519 QR Verification', '24/7 Pickup'],
  },
  {
    id: 'pharm-lakeview-kisumu',
    name: 'Lakeview Chemist — Mega City',
    type: 'CHEMIST',
    area: 'Kisumu',
    county: 'Kisumu',
    address: 'Mega City Mall, Nairobi Rd',
    distanceKm: 2.5,
    hours: '8:00 AM – 9:30 PM',
    phone: '+254 720 884 112',
    services: ['Same-Day Pickup', 'Pediatric Formulations', 'M-Pesa Paybill'],
  },
  {
    id: 'hosp-war-memorial-nakuru',
    name: 'Nakuru War Memorial Hospital — Pharmacy',
    type: 'HOSPITAL',
    area: 'Nakuru',
    county: 'Nakuru',
    address: 'Kenyatta Ave, Nakuru Town',
    distanceKm: 1.4,
    hours: 'Open 24 Hours',
    phone: '+254 51 221 1990',
    services: ['Hospital Dispensing', 'Ed25519 QR Verification', '24/7 Pickup'],
  },
  {
    id: 'hosp-mediheal-eldoret',
    name: 'Mediheal Hospital — Eldoret Pharmacy',
    type: 'HOSPITAL',
    area: 'Eldoret',
    county: 'Uasin Gishu',
    address: 'Nandi Rd, Eldoret',
    distanceKm: 1.7,
    hours: 'Open 24 Hours',
    phone: '+254 723 999 000',
    services: ['Specialist Dispensing', 'Ed25519 QR Verification', '24/7 Counter'],
  },
  {
    id: 'pharm-thika-town',
    name: 'Thika Central Chemist — Ananas Mall',
    type: 'CHEMIST',
    area: 'Thika',
    county: 'Kiambu',
    address: 'Garissa Rd, Makongeni',
    distanceKm: 1.5,
    hours: '8:00 AM – 10:00 PM',
    phone: '+254 724 301 992',
    services: ['Same-Day Pickup', 'Ed25519 QR Verification', 'Pharmacist Review'],
  },
];

router.get('/nearby-pharmacies', async (req: Request, res: Response) => {
  try {
    const area = String(req.query.area || '').trim().toLowerCase();
    const type = String(req.query.type || '').trim().toUpperCase();
    const q = String(req.query.q || '').trim().toLowerCase();

    const filtered = NEARBY_PHARMACIES.filter(f => {
      if (type && type !== 'ALL' && f.type !== type) return false;
      if (area && area !== 'all' && !f.area.toLowerCase().includes(area) && !f.county.toLowerCase().includes(area)) {
        return false;
      }
      if (q) {
        const hay = `${f.name} ${f.area} ${f.county} ${f.address}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => a.distanceKm - b.distanceKm);

    const areas = Array.from(new Set(NEARBY_PHARMACIES.map(p => p.area)));
    res.json({ facilities: filtered, areas });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to load nearby chemists and hospitals', details: err.message });
  }
});

// ==========================================
// 2. METADATA: Doctors, Patients, Consultations
// ==========================================
router.get('/meta/context', async (req: Request, res: Response) => {
  try {
    const patients = await prisma.user.findMany({
      where: { role: Role.PATIENT },
      select: { id: true, firstName: true, lastName: true, email: true }
    });
    const consultations = await prisma.consultation.findMany({
      include: {
        patient: { select: { id: true, firstName: true, lastName: true, email: true } },
        doctor: { select: { id: true, firstName: true, lastName: true, email: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: 20
    });
    res.json({ patients, consultations });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch metadata', details: err.message });
  }
});

// ==========================================
// 3. LIST PRESCRIPTIONS
// ==========================================
router.get('/', async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    let whereClause: any = {};

    if (user.role === Role.DOCTOR) {
      whereClause = { doctorId: user.id };
    } else if (user.role === Role.PATIENT) {
      whereClause = { consultation: { patientId: user.id } };
    }
    // NURSE and ADMIN see all

    const prescriptions = await prisma.prescription.findMany({
      where: whereClause,
      include: {
        items: true,
        signature: true,
        doctor: { select: { id: true, firstName: true, lastName: true, email: true } },
        consultation: {
          include: {
            patient: { select: { id: true, firstName: true, lastName: true, email: true } }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    // Patients see each prescription with its own Stage 1 → Last trail so the
    // dashboard can render the timeline inside the matching prescription card.
    if (user.role === Role.PATIENT) {
      return res.json(await attachPrescriptionTrails(user.id, prescriptions));
    }

    res.json(prescriptions);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to retrieve prescriptions', details: err.message });
  }
});

// ==========================================
// 3.2. PATIENT END-TO-END PROCESS AUDIT TRAIL (Stage 1 to Last)
// ==========================================
router.get('/my-audit-trail', requireRole([Role.PATIENT]), async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;

    const [vitals, grants, prescriptions, accessEvents] = await Promise.all([
      prisma.vitalSign.findMany({
        where: {
          sentToPatientAt: { not: null },
          OR: [
            { patientId: user.id },
            { consultation: { patientId: user.id } },
          ],
        },
        include: {
          capturedBy: { select: { id: true, firstName: true, lastName: true, role: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.accessGrant.findMany({
        where: { patientId: user.id },
        include: {
          grantee: { select: { id: true, firstName: true, lastName: true, role: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.prescription.findMany({
        where: { consultation: { patientId: user.id } },
        include: {
          items: true,
          signature: true,
          doctor: { select: { id: true, firstName: true, lastName: true, role: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.patientAccessEvent.findMany({
        where: { patientId: user.id, action: 'READ_VITALS' },
        include: {
          viewer: { select: { id: true, firstName: true, lastName: true, role: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);

    const resourceIds = [
      ...vitals.map(v => `VitalSign:${v.id}`),
      ...grants.map(g => `AccessGrant:${g.id}`),
      ...prescriptions.map(rx => `Prescription:${rx.id}`),
    ];

    const auditEvents = resourceIds.length > 0
      ? await prisma.auditEvent.findMany({
          where: { resource: { in: resourceIds } },
          include: {
            user: { select: { id: true, firstName: true, lastName: true, role: true } },
          },
          orderBy: { timestamp: 'asc' },
        })
      : [];

    const latestVital = vitals[0] || null;
    const latestGrant = grants[0] || null;
    const redeemedGrant = grants.find(g => Boolean(g.redeemedAt)) || null;
    const latestVitalsRead = accessEvents[0] || null;
    const latestRx = prescriptions[0] || null;
    const dispensedRx = prescriptions.find(rx => rx.status === PrescriptionStatus.DISPENSED) || null;
    const dispenseEvent = dispensedRx
      ? auditEvents.find(e => e.resource === `Prescription:${dispensedRx.id}` && e.action === 'DISPENSE_PRESCRIPTION')
      : null;

    const findAuditHash = (resource: string, action?: string) => {
      const ev = auditEvents.find(e => e.resource === resource && (!action || e.action === action));
      return ev?.hash || null;
    };

    const stages = [
      {
        stage: 1,
        key: 'VITALS_CAPTURED_AND_SENT',
        title: 'Nurse Captured & Sent Vitals',
        description: 'Vital signs captured, AES-256-GCM encrypted, and dispatched to your portal.',
        status: latestVital ? 'COMPLETED' : 'PENDING',
        actor: latestVital?.capturedBy
          ? `${latestVital.capturedBy.firstName} ${latestVital.capturedBy.lastName} (${latestVital.capturedBy.role})`
          : null,
        timestamp: latestVital?.sentToPatientAt || latestVital?.createdAt || null,
        auditHash: latestVital ? findAuditHash(`VitalSign:${latestVital.id}`) : null,
      },
      {
        stage: 2,
        key: 'DOCTOR_SELECTED_KEY_ISSUED',
        title: 'Preferred Doctor Chosen & Key Issued',
        description: 'You selected your preferred doctor and generated a one-time access key.',
        status: latestGrant ? 'COMPLETED' : latestVital ? 'IN_PROGRESS' : 'PENDING',
        actor: latestGrant?.grantee
          ? `Dr. ${latestGrant.grantee.firstName} ${latestGrant.grantee.lastName}`
          : null,
        timestamp: latestGrant?.createdAt || null,
        auditHash: latestGrant ? findAuditHash(`AccessGrant:${latestGrant.id}`) : null,
      },
      {
        stage: 3,
        key: 'DOCTOR_REDEEMED_AND_REVIEWED',
        title: 'Doctor Redeemed Key & Reviewed Vitals',
        description: 'Doctor entered your key to unlock and inspect your vital signs.',
        status: redeemedGrant || latestVitalsRead ? 'COMPLETED' : latestGrant ? 'IN_PROGRESS' : 'PENDING',
        actor: latestVitalsRead?.viewer
          ? `Dr. ${latestVitalsRead.viewer.firstName} ${latestVitalsRead.viewer.lastName}`
          : redeemedGrant?.grantee
            ? `Dr. ${redeemedGrant.grantee.firstName} ${redeemedGrant.grantee.lastName}`
            : null,
        timestamp: latestVitalsRead?.createdAt || redeemedGrant?.redeemedAt || null,
        auditHash: redeemedGrant ? findAuditHash(`AccessGrant:${redeemedGrant.id}`, 'ACCESS_GRANT_REDEEMED') : null,
      },
      {
        stage: 4,
        key: 'PRESCRIPTION_ISSUED_AND_SIGNED',
        title: 'Doctor Prescribed & Ed25519 Signed',
        description: 'Doctor issued your e-prescription, signed it with Ed25519, and routed it to Pharmacy.',
        status: latestRx ? 'COMPLETED' : (redeemedGrant || latestVitalsRead) ? 'IN_PROGRESS' : 'PENDING',
        actor: latestRx?.doctor
          ? `Dr. ${latestRx.doctor.firstName} ${latestRx.doctor.lastName}`
          : null,
        timestamp: latestRx?.createdAt || null,
        auditHash: latestRx ? findAuditHash(`Prescription:${latestRx.id}`, 'ISSUE_PRESCRIPTION') : null,
      },
      {
        stage: 5,
        key: 'PHARMACIST_DISPENSED',
        title: 'Pharmacist Issued Prescribed Drugs',
        description: 'Pharmacist verified the Ed25519 signature and dispensed your medication.',
        status: dispensedRx ? 'COMPLETED' : latestRx ? 'IN_PROGRESS' : 'PENDING',
        actor: dispenseEvent?.user
          ? `${dispenseEvent.user.firstName} ${dispenseEvent.user.lastName} (${dispenseEvent.user.role})`
          : dispensedRx
            ? 'Clinical Pharmacist'
            : null,
        timestamp: dispenseEvent?.timestamp || dispensedRx?.updatedAt || null,
        details: dispensedRx?.statusReason || null,
        auditHash: dispensedRx ? findAuditHash(`Prescription:${dispensedRx.id}`, 'DISPENSE_PRESCRIPTION') : null,
      },
    ];

    res.json({
      stages,
      events: auditEvents.map(e => ({
        id: e.id,
        action: e.action,
        resource: e.resource,
        timestamp: e.timestamp,
        hash: e.hash,
        previousHash: e.prevHash,
        actor: e.user ? `${e.user.firstName} ${e.user.lastName}` : 'System',
        actorRole: e.user?.role || 'SYSTEM',
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to build patient audit trail', details: err.message });
  }
});

// ==========================================
// 3.5. PRESCRIPTION AUDIT MODULE (Admin / Doctor)
// ==========================================
router.get('/audit/all', requireRole([Role.ADMIN, Role.DOCTOR]), async (req: Request, res: Response) => {
  try {
    const prescriptions = await prisma.prescription.findMany({
      include: {
        items: true,
        signature: true,
        doctor: { select: { id: true, firstName: true, lastName: true, email: true, doctorPublicKey: true } },
        consultation: {
          include: {
            patient: { select: { id: true, firstName: true, lastName: true, email: true } }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    // One query for the whole registry instead of one per prescription.
    // The previous loop issued `N` auditEvent.findMany calls (N = number of
    // prescriptions), so this endpoint cost 1 + 2N round trips and degraded
    // linearly as the ledger grew.
    const auditEvents = prescriptions.length
      ? await prisma.auditEvent.findMany({
          where: { resource: { in: prescriptions.map(rx => `Prescription:${rx.id}`) } },
          orderBy: { timestamp: 'asc' },
          include: {
            user: { select: { id: true, firstName: true, lastName: true, email: true, role: true } }
          }
        })
      : [];

    const historyByResource = new Map<string, typeof auditEvents>();
    for (const event of auditEvents) {
      const bucket = historyByResource.get(event.resource);
      if (bucket) bucket.push(event);
      else historyByResource.set(event.resource, [event]);
    }

    const audited = prescriptions.map((rx: any) => {
      const auditHistory = historyByResource.get(`Prescription:${rx.id}`) ?? [];

      let signatureStatus: 'VALID' | 'TAMPERED' = 'TAMPERED';
      let canonicalHash = '';
      if (rx.signature && rx.doctor?.doctorPublicKey) {
        try {
          const canonical = buildCanonicalPayload(rx);
          canonicalHash = crypto.createHash('sha256').update(canonical).digest('hex');
          const valid = verifyPrescriptionCanonical(canonical, rx.signature.signature, rx.doctor.doctorPublicKey);
          signatureStatus = valid ? 'VALID' : 'TAMPERED';
        } catch {
          signatureStatus = 'TAMPERED';
        }
      }

      return {
        ...rx,
        signatureStatus,
        canonicalHash,
        auditHistory
      };
    });

    res.json(audited);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to perform prescription audit', details: err.message });
  }
});

// ==========================================
// 4. GET SINGLE PRESCRIPTION
// ==========================================
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const prescriptionId = String(req.params.id);
    const user = (req as any).user;

    const prescription: any = await prisma.prescription.findUnique({
      where: { id: prescriptionId },
      include: {
        items: true,
        signature: true,
        doctor: { select: { id: true, firstName: true, lastName: true, email: true } },
        consultation: {
          include: {
            patient: { select: { id: true, firstName: true, lastName: true, email: true } }
          }
        }
      }
    });

    if (!prescription) {
      return res.status(404).json({ error: 'Prescription not found' });
    }

    // Role check: Patient can only view own, Doctor assigned
    if (user.role === Role.PATIENT && prescription.consultation?.patientId !== user.id) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    res.json(prescription);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to retrieve prescription', details: err.message });
  }
});

// ==========================================
// 5. ISSUE PRESCRIPTION (Doctor only)
// ==========================================
router.post('/', requireRole([Role.DOCTOR]), async (req: Request, res: Response) => {
  try {
    const { consultationId, patientId, items, password } = req.body;
    const doctorUser = (req as any).user;

    if (!password) {
      return res.status(400).json({
        error: 'Doctor password is required to decrypt/derive Ed25519 cryptographic signing key'
      });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'At least one prescription item is required' });
    }

    // 1. Verify doctor password
    const passwordValid = await verifyDoctorPassword(doctorUser.passwordHash, password);
    if (!passwordValid) {
      await createChainedAuditEvent({
        action: 'SIGNING_AUTH_FAILURE',
        resource: `Doctor:${doctorUser.id}`,
        userId: doctorUser.id,
        ipAddress: req.ip || 'unknown',
        userAgent: (req.headers['user-agent'] as string) || 'unknown'
      });
      return res.status(401).json({ error: 'Invalid doctor password. Cannot unlock Ed25519 signing key.' });
    }

    // 2. Fetch or create doctor's Ed25519 keypair
    let privateKeyObj;
    let publicKeyPem = doctorUser.doctorPublicKey;

    if (!doctorUser.doctorEncryptedPrivKey || !doctorUser.doctorKeyDerivationSalt) {
      // Keypair generation per doctor (private key encrypted with doctor password-derived key)
      const generated = generateDoctorEd25519Keys(password);
      await prisma.user.update({
        where: { id: doctorUser.id },
        data: {
          doctorPublicKey: generated.publicKey,
          doctorEncryptedPrivKey: generated.encryptedPrivateKey,
          doctorKeyDerivationSalt: generated.salt,
          doctorKeyIv: generated.iv,
          doctorKeyAuthTag: generated.authTag
        }
      });
      publicKeyPem = generated.publicKey;
      privateKeyObj = decryptDoctorPrivateKey(
        generated.encryptedPrivateKey,
        generated.salt,
        generated.iv,
        generated.authTag,
        password
      );
    } else {
      // Decrypt private key using password-derived key
      privateKeyObj = decryptDoctorPrivateKey(
        doctorUser.doctorEncryptedPrivKey,
        doctorUser.doctorKeyDerivationSalt,
        doctorUser.doctorKeyIv,
        doctorUser.doctorKeyAuthTag,
        password
      );
    }

    // 3. Resolve or create consultation link
    let resolvedConsultationId = consultationId;
    if (!resolvedConsultationId) {
      // Auto-link to existing consultation or create one if patientId provided
      let targetPatientId = patientId;
      if (!targetPatientId) {
        const firstPatient = await prisma.user.findFirst({ where: { role: Role.PATIENT } });
        targetPatientId = firstPatient?.id;
      }

      if (!targetPatientId) {
        return res.status(400).json({ error: 'No patient found to link consultation' });
      }

      const consultation = await prisma.consultation.create({
        data: {
          doctorId: doctorUser.id,
          patientId: targetPatientId,
          scheduledAt: new Date()
        }
      });
      resolvedConsultationId = consultation.id;
    }

    // 4. Create prescription and prescription items in DB
    const prescription = await prisma.prescription.create({
      data: {
        consultationId: resolvedConsultationId,
        doctorId: doctorUser.id,
        status: PrescriptionStatus.ISSUED,
        items: {
          create: items.map((it: any) => ({
            medication: String(it.medication).trim(),
            dosage: String(it.dosage).trim(),
            instructions: String(it.instructions || '').trim()
          }))
        }
      },
      include: {
        items: true,
        consultation: { include: { patient: true } }
      }
    });

    // 5. Construct canonical JSON representation
    const canonicalPayload = buildCanonicalPayload(prescription);

    // 6. Sign SHA-256 of canonical JSON with Ed25519 private key
    const { signatureHex, canonicalHashHex } = signPrescriptionCanonical(privateKeyObj, canonicalPayload);

    // 7. Store Signature record
    const digitalSignature = await prisma.digitalSignature.create({
      data: {
        prescriptionId: prescription.id,
        signature: signatureHex,
        publicKey: publicKeyPem,
        canonicalHash: canonicalHashHex,
        algorithm: 'Ed25519-SHA256'
      }
    });

    // 8. Create AuditEvent for state change
    await createChainedAuditEvent({
      action: 'ISSUE_PRESCRIPTION',
      resource: `Prescription:${prescription.id}`,
      userId: doctorUser.id,
      ipAddress: req.ip || 'unknown',
      userAgent: (req.headers['user-agent'] as string) || 'unknown'
    });

    // 9. Notify patient and active pharmacists
    const targetPatientId = prescription.consultation?.patientId;
    if (targetPatientId) {
      await notify({
        userId: targetPatientId,
        type: NotificationType.GENERIC,
        title: 'New e-Prescription issued',
        body: `Dr. ${doctorUser.firstName} ${doctorUser.lastName} issued an Ed25519-signed prescription and sent it to the Pharmacy for dispensing.`,
        link: '/patient?tab=prescriptions',
      });
    }

    const pharmacists = await prisma.user.findMany({
      where: { role: Role.PHARMACIST, isActive: true },
      select: { id: true },
    });
    await Promise.all(
      pharmacists.map(p =>
        notify({
          userId: p.id,
          type: NotificationType.GENERIC,
          title: 'New prescription awaiting dispensing',
          body: `Dr. ${doctorUser.firstName} ${doctorUser.lastName} sent prescription RX-${prescription.id.slice(0, 8).toUpperCase()} for ${prescription.consultation?.patient?.firstName || 'patient'}.`,
          link: '/pharmacist',
        })
      )
    );

    res.status(201).json({
      message: 'Prescription issued and cryptographically signed with Ed25519',
      prescription: {
        ...prescription,
        signature: digitalSignature
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to issue prescription', details: err.message });
  }
});

// ==========================================
// 6. DISPENSE PRESCRIPTION (Pharmacist/Doctor/Nurse)
// ==========================================
const dispensePrescriptionHandler = async (req: Request, res: Response) => {
  try {
    const prescriptionId = String(req.params.id);
    const user = (req as any).user;
    const { pharmacyNotes } = req.body || {};

    const prescription = await prisma.prescription.findUnique({
      where: { id: prescriptionId }
    });

    if (!prescription) {
      return res.status(404).json({ error: 'Prescription not found' });
    }

    if (prescription.status === PrescriptionStatus.REVOKED) {
      return res.status(400).json({ error: 'Cannot dispense a revoked prescription' });
    }

    if (prescription.status === PrescriptionStatus.DISPENSED) {
      return res.status(400).json({ error: 'Prescription has already been dispensed' });
    }

    const updated = await prisma.prescription.update({
      where: { id: prescriptionId },
      data: {
        status: PrescriptionStatus.DISPENSED,
        statusReason: pharmacyNotes || 'Dispensed by pharmacy'
      },
      include: {
        items: true,
        signature: true,
        consultation: { select: { patientId: true } }
      }
    });

    // Audit log state change
    await createChainedAuditEvent({
      action: 'DISPENSE_PRESCRIPTION',
      resource: `Prescription:${prescriptionId}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
      userAgent: (req.headers['user-agent'] as string) || 'unknown'
    });

    if (updated.consultation?.patientId) {
      await notify({
        userId: updated.consultation.patientId,
        type: NotificationType.GENERIC,
        title: 'Prescription drugs issued by pharmacist',
        body: `${user.firstName} ${user.lastName} (${user.role}) dispensed your prescription RX-${prescriptionId.slice(0, 8).toUpperCase()}. View your prescriptions and full audit trail.`,
        link: '/patient?tab=prescriptions',
      });
    }

    res.json({
      message: 'Prescription successfully marked as DISPENSED',
      prescription: updated
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to dispense prescription', details: err.message });
  }
};

router.post('/:id/dispense', requireRole([Role.DOCTOR, Role.NURSE, Role.PHARMACIST]), dispensePrescriptionHandler);
router.patch('/:id/dispense', requireRole([Role.DOCTOR, Role.NURSE, Role.PHARMACIST]), dispensePrescriptionHandler);

// ==========================================
// 6B. PATIENT SELECTS NEARBY CHEMIST / HOSPITAL FOR PICKUP
// ==========================================
router.post('/:id/pickup-location', requireRole([Role.PATIENT]), async (req: Request, res: Response) => {
  try {
    const prescriptionId = String(req.params.id);
    const user = (req as any).user;
    const { facilityId, area } = req.body || {};

    const facility = NEARBY_PHARMACIES.find(f => f.id === String(facilityId));
    if (!facility) {
      return res.status(400).json({ error: 'Please select a valid nearby chemist or hospital' });
    }

    const prescription = await prisma.prescription.findUnique({
      where: { id: prescriptionId },
      include: { consultation: true },
    });

    if (!prescription) {
      return res.status(404).json({ error: 'Prescription not found' });
    }
    if (prescription.consultation.patientId !== user.id) {
      return res.status(403).json({ error: 'You can only select pickup locations for your own prescriptions' });
    }
    if (prescription.status === PrescriptionStatus.REVOKED) {
      return res.status(400).json({ error: 'Cannot set pickup location for a revoked prescription' });
    }
    if (prescription.status === PrescriptionStatus.DISPENSED) {
      return res.status(400).json({ error: 'This prescription has already been dispensed' });
    }

    const pickupCode = `PKP-${Math.floor(1000 + Math.random() * 9000)}`;
    const pickupPayload = {
      facilityId: facility.id,
      name: facility.name,
      type: facility.type,
      area: area ? String(area) : facility.area,
      county: facility.county,
      address: facility.address,
      hours: facility.hours,
      phone: facility.phone,
      pickupCode,
      selectedAt: new Date().toISOString(),
    };

    const updated = await prisma.prescription.update({
      where: { id: prescriptionId },
      data: {
        statusReason: `PICKUP_JSON:${JSON.stringify(pickupPayload)}`,
      },
      include: {
        items: true,
        signature: true,
        doctor: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });

    await createChainedAuditEvent({
      action: 'SELECT_PICKUP_PHARMACY',
      resource: `Prescription:${prescriptionId}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
    });

    res.json({
      message: `Pickup location confirmed at ${facility.name}. Present Pickup Code ${pickupCode} when collecting your medication.`,
      pickup: pickupPayload,
      prescription: updated,
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to assign pickup chemist/hospital', details: err.message });
  }
});

// ==========================================
// 7. REVOKE PRESCRIPTION (Doctor only)
// ==========================================
router.post('/:id/revoke', requireRole([Role.DOCTOR]), async (req: Request, res: Response) => {
  try {
    const prescriptionId = String(req.params.id);
    const user = (req as any).user;
    const { reason } = req.body;

    if (!reason) {
      return res.status(400).json({ error: 'Revocation reason is required' });
    }

    const prescription = await prisma.prescription.findUnique({
      where: { id: prescriptionId }
    });

    if (!prescription) {
      return res.status(404).json({ error: 'Prescription not found' });
    }

    if (prescription.status === PrescriptionStatus.REVOKED) {
      return res.status(400).json({ error: 'Prescription is already revoked' });
    }

    // Doctor can only revoke prescriptions they issued
    if (user.role === Role.DOCTOR && prescription.doctorId !== user.id) {
      return res.status(403).json({ error: 'You can only revoke prescriptions you issued' });
    }

    const updated = await prisma.prescription.update({
      where: { id: prescriptionId },
      data: {
        status: PrescriptionStatus.REVOKED,
        statusReason: reason
      },
      include: { items: true, signature: true }
    });

    // Audit log state change
    await createChainedAuditEvent({
      action: 'REVOKE_PRESCRIPTION',
      resource: `Prescription:${prescriptionId}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
      userAgent: (req.headers['user-agent'] as string) || 'unknown'
    });

    res.json({
      message: 'Prescription successfully REVOKED',
      prescription: updated
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to revoke prescription', details: err.message });
  }
});

// ==========================================
// 7.4. UPDATE PRESCRIPTION STATUS (DISPENSE / REVOKE)
// ==========================================
router.put('/:id/status', async (req: Request, res: Response) => {
  try {
    const prescriptionId = String(req.params.id);
    const user = (req as any).user;
    const { status, statusReason } = req.body;

    if (!status || !['ISSUED', 'DISPENSED', 'REVOKED'].includes(status)) {
      return res.status(400).json({ error: 'Valid status (ISSUED, DISPENSED, REVOKED) is required' });
    }

    const prescription = await prisma.prescription.findUnique({
      where: { id: prescriptionId },
      include: {
        items: true,
        signature: true,
        doctor: true,
        consultation: { include: { patient: true } }
      }
    });

    if (!prescription) {
      return res.status(404).json({ error: 'Prescription not found' });
    }

    // Role-based permissions
    if (status === 'DISPENSED') {
      const allowedRoles = [Role.PHARMACIST, Role.DOCTOR, Role.ADMIN];
      if (!allowedRoles.includes(user.role)) {
        return res.status(403).json({ error: 'Only a licensed Pharmacist, Doctor, or Admin can dispense prescriptions' });
      }
    } else if (status === 'REVOKED') {
      if (user.role === Role.DOCTOR && prescription.doctorId !== user.id) {
        return res.status(403).json({ error: 'You can only revoke prescriptions you issued' });
      }
      if (user.role !== Role.DOCTOR && user.role !== Role.ADMIN) {
        return res.status(403).json({ error: 'Only the prescribing Doctor or Admin can revoke prescriptions' });
      }
    }

    const updated = await prisma.prescription.update({
      where: { id: prescriptionId },
      data: {
        status: status as PrescriptionStatus,
        statusReason: statusReason || null
      },
      include: {
        items: true,
        signature: true,
        doctor: true,
        consultation: { include: { patient: true } }
      }
    });

    // Hash-chained audit event
    await createChainedAuditEvent({
      action: status === 'DISPENSED' ? 'DISPENSE_PRESCRIPTION' : `PRESCRIPTION_STATUS_${status}`,
      resource: `Prescription:${prescriptionId}`,
      userId: user.id,
      ipAddress: req.ip || 'unknown',
      userAgent: (req.headers['user-agent'] as string) || 'unknown'
    });

    res.json({
      message: `Prescription status successfully updated to ${status}`,
      prescription: updated
    });
  } catch (err: any) {
    console.error('Update prescription status error:', err);
    res.status(500).json({ error: 'Failed to update prescription status', details: err.message });
  }
});

// ==========================================
// 7.5. EDIT / UPDATE PRESCRIPTION (Detects modification after signing)
// ==========================================
router.put('/:id', async (req: Request, res: Response) => {
  try {
    const prescriptionId = String(req.params.id);
    const user = (req as any).user;
    const { items, statusReason } = req.body;

    const prescription = await prisma.prescription.findUnique({
      where: { id: prescriptionId },
      include: { signature: true, items: true },
    });

    if (!prescription) {
      return res.status(404).json({ error: 'Prescription not found' });
    }

    // Rule Check: Attempt to edit prescription after digital signature was created
    if (prescription.signature) {
      await rulesEngine.triggerViolation({
        ruleId: 'PRESCRIPTION_EDITED_AFTER_SIGNING',
        description: `Attempted modification of Prescription:${prescriptionId} which is already cryptographically signed by Dr. Key ${prescription.signature.publicKey.slice(0, 16)}...`,
        userId: user?.id || null,
        sourceIp: req.ip || 'unknown',
        resource: `Prescription:${prescriptionId}`,
        metadata: {
          prescriptionId,
          existingSignatureId: prescription.signature.id,
          attemptedItems: items,
        },
      });

      return res.status(409).json({
        error: 'Integrity Violation: This prescription has been digitally signed and cannot be modified. Any changes violate HIPAA §164.312(c)(1) and GDPR Art. 5(1)(f). Revoke and issue a new prescription instead.',
        prescriptionId,
        signedAt: prescription.signature.createdAt,
      });
    }

    // If unsigned, update items
    if (items && Array.isArray(items)) {
      await prisma.prescriptionItem.deleteMany({ where: { prescriptionId } });
      await prisma.prescriptionItem.createMany({
        data: items.map((it: any) => ({
          prescriptionId,
          medication: it.medication,
          dosage: it.dosage,
          instructions: it.instructions,
        })),
      });
    }

    const updated = await prisma.prescription.findUnique({
      where: { id: prescriptionId },
      include: { items: true },
    });

    res.json({ message: 'Prescription updated successfully', prescription: updated });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to update prescription', details: err.message });
  }
});

// ==========================================
// 8. TEST / DEMO: TAMPER WITH PRESCRIPTION ITEM
// ==========================================
router.post('/:id/tamper', async (req: Request, res: Response) => {
  try {
    const prescriptionId = String(req.params.id);
    const user = (req as any).user;

    const item = await prisma.prescriptionItem.findFirst({
      where: { prescriptionId }
    });

    if (!item) {
      return res.status(404).json({ error: 'No prescription items found to tamper with' });
    }

    // Tamper with dosage directly in DB
    const tamperedItem = await prisma.prescriptionItem.update({
      where: { id: item.id },
      data: {
        dosage: `${item.dosage} [ALTERED_UNAUTHORIZED_500mg]`
      }
    });

    await createChainedAuditEvent({
      action: 'SIMULATE_TAMPER',
      resource: `Prescription:${prescriptionId}`,
      userId: user?.id || null,
      ipAddress: req.ip || 'unknown',
      userAgent: (req.headers['user-agent'] as string) || 'unknown'
    });

    res.json({
      message: 'Tampering simulated: Prescription item dosage was modified directly in database. Cryptographic verification will now fail (TAMPERED).',
      tamperedItem
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to simulate tamper', details: err.message });
  }
});

export default router;
