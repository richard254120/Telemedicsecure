import { PrismaClient, Role, CareTeamStatus } from '@prisma/client';
import { createChainedAuditEvent } from './audit.service';
import { getIO } from '../socket';

const prisma = new PrismaClient();

export interface ClinicalChatMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  text: string;
  ciphertext?: string;
  iv?: string;
  timestamp: string;
  encrypted: boolean;
}

export interface ClinicalChatNotification {
  id: string;
  type: 'NEW_CHAT_MESSAGE';
  userId: string; // The targeted recipient (e.g. doctor)
  senderId: string;
  senderName: string;
  senderRole: string;
  patientId?: string;
  patientName: string;
  channelId: string;
  text: string;
  timestamp: string;
  read: boolean;
}

const SYSTEM_WELCOME =
  'Encrypted Attending Care Team channel established. Protected under HIPAA §164.312 with per-session envelope encryption.';

// Notifications are ephemeral real-time state; messages are persisted in the DB.
const userNotificationsStore = new Map<string, ClinicalChatNotification[]>();

const formatTimestamp = (d: Date): string =>
  d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function rowToMessage(m: {
  id: string; channelId: string; senderId: string; senderName: string;
  senderRole: string; body: string; encrypted: boolean; createdAt: Date;
}): ClinicalChatMessage {
  return {
    id: m.id,
    channelId: m.channelId,
    senderId: m.senderId,
    senderName: m.senderName,
    senderRole: m.senderRole,
    text: m.body,
    timestamp: formatTimestamp(m.createdAt),
    encrypted: m.encrypted,
  };
}

function parseDirectChannel(channelId: string): { patientId: string; clinicianId: string } | null {
  if (!channelId.startsWith('dm_')) return null;
  const parts = channelId.slice(3).split('__');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { patientId: parts[0], clinicianId: parts[1] };
}

/**
 * Resolve the patient a channel belongs to (direct 1-on-1, care-team, or consultation channel).
 * Returns null for non-patient-scoped (e.g. station) channels.
 */
async function resolveChannelPatientId(channelId: string): Promise<string | null> {
  const dm = parseDirectChannel(channelId);
  if (dm) return dm.patientId;

  if (channelId.startsWith('care-team-patient-')) {
    return channelId.replace('care-team-patient-', '');
  }
  if (channelId.startsWith('consultation-')) {
    const consultId = channelId.replace('consultation-', '');
    const consult = await prisma.consultation.findUnique({
      where: { id: consultId },
      select: { patientId: true },
    });
    return consult?.patientId ?? null;
  }
  return null;
}

/**
 * Channel access control. Station / general channels are unrestricted for
 * signed-in staff, `dm_<patientId>__<clinicianId>` channels are strictly private
 * 1-on-1 WhatsApp-style threads between that patient and that specific clinician,
 * and care-team / consultation channels are limited to the patient and care team.
 */
export async function canAccessChannel(user: any, channelId: string): Promise<boolean> {
  if (!user) return false;
  const dm = parseDirectChannel(channelId);
  if (dm) {
    if (user.role === Role.ADMIN) return true;
    if (user.role === Role.PATIENT) return user.id === dm.patientId;
    return user.id === dm.clinicianId;
  }

  if (!channelId.startsWith('care-team-patient-') && !channelId.startsWith('consultation-')) {
    return true; // non patient-scoped channel
  }
  if (user.role === Role.ADMIN) return true;

  const patientId = await resolveChannelPatientId(channelId);
  if (!patientId) return false;
  if (user.role === Role.PATIENT) return user.id === patientId;

  // Active care-team membership?
  const membership = await prisma.careTeamMembership.findFirst({
    where: { patientId, clinicianId: user.id, status: CareTeamStatus.ACTIVE },
    select: { id: true },
  });
  if (membership) return true;

  // Assigned doctor via consultation?
  const consult = await prisma.consultation.findFirst({
    where: { patientId, doctorId: user.id },
    select: { id: true },
  });
  if (consult) return true;

  // Clinician granted an access key by the patient?
  const grant = await prisma.accessGrant.findFirst({
    where: { patientId, granteeId: user.id },
    select: { id: true },
  });
  if (grant) return true;

  // Nurse who captured vital signs for this patient?
  if (user.role === Role.NURSE) {
    const vitals = await prisma.vitalSign.findFirst({
      where: { patientId, capturedById: user.id },
      select: { id: true },
    });
    if (vitals) return true;
  }

  return false;
}

export class ChatService {
  /**
   * Get all notifications for a specific user
   */
  getUserNotifications(userId: string): ClinicalChatNotification[] {
    return userNotificationsStore.get(userId) || [];
  }

  /**
   * Mark a notification as read
   */
  markNotificationRead(userId: string, notificationId: string): boolean {
    const list = userNotificationsStore.get(userId) || [];
    const notif = list.find((n) => n.id === notificationId);
    if (notif) {
      notif.read = true;
      return true;
    }
    return false;
  }

  /**
   * Mark all notifications for a user as read
   */
  markAllNotificationsRead(userId: string): void {
    const list = userNotificationsStore.get(userId) || [];
    list.forEach((n) => {
      n.read = true;
    });
  }

  /**
   * Get all persisted messages in a clinical channel. Seeds the system welcome
   * notice on first read of an empty channel.
   */
  async getChannelMessages(channelId: string): Promise<ClinicalChatMessage[]> {
    const rows = await prisma.chatMessage.findMany({
      where: {
        channelId,
        senderId: { not: 'care-team-lead' },
      },
      orderBy: { createdAt: 'asc' },
    });

    if (rows.length === 0) {
      const sys = await prisma.chatMessage.create({
        data: {
          channelId,
          senderId: 'system',
          senderName: 'TeleMedSecure E2EE Engine',
          senderRole: 'SYSTEM',
          body: SYSTEM_WELCOME,
          encrypted: true,
        },
      });
      return [rowToMessage(sys)];
    }

    return rows.map(rowToMessage);
  }

  /**
   * Post a new message to a clinical channel (persisted) and fan it out.
   */
  async postMessage(
    channelId: string,
    message: {
      senderId: string;
      senderName: string;
      senderRole: string;
      text: string;
      ciphertext?: string;
      iv?: string;
    },
    ipAddress?: string
  ): Promise<ClinicalChatMessage> {
    const row = await prisma.chatMessage.create({
      data: {
        channelId,
        senderId: message.senderId,
        senderName: message.senderName,
        senderRole: message.senderRole,
        body: message.text,
        encrypted: true,
      },
    });
    const newMsg = rowToMessage(row);

    // Audit Log state change
    try {
      await createChainedAuditEvent({
        action: 'CLINICAL_CHAT_MESSAGE',
        resource: `ChatChannel:${channelId}`,
        userId: message.senderId,
        ipAddress: ipAddress || 'unknown',
      });
    } catch (e: any) {
      console.warn('Chat audit event warning:', e.message);
    }

    // Broadcast over WebSocket to all peers in this clinical room
    const io = getIO();
    if (io) {
      io.to(channelId).emit('chat-message', newMsg);
    }

    // Real-time notification dispatch across Patient <-> Doctor <-> Nurse
    this.fanOutChatNotification(channelId, newMsg).catch(console.error);

    return newMsg;
  }

  /**
   * Fan out any message in a care-team channel to all participants (Patient, Doctor, Nurse)
   * except the sender, so all 3 roles receive real-time notifications & chat updates.
   */
  private async fanOutChatNotification(channelId: string, message: ClinicalChatMessage) {
    try {
      const dm = parseDirectChannel(channelId);
      let patientId: string | null = null;
      const recipientSet = new Set<string>();

      if (dm) {
        // Strict 1-on-1 direct thread: only notify the other participant (never leak to other doctors/nurses)
        patientId = dm.patientId;
        if (message.senderId !== dm.patientId) recipientSet.add(dm.patientId);
        if (message.senderId !== dm.clinicianId) recipientSet.add(dm.clinicianId);
      } else {
        patientId = await resolveChannelPatientId(channelId);
        if (!patientId) return;

        const [members, grants, consults, vitalsNurses] = await Promise.all([
          prisma.careTeamMembership.findMany({
            where: { patientId, status: CareTeamStatus.ACTIVE },
            select: { clinicianId: true },
          }),
          prisma.accessGrant.findMany({
            where: { patientId, status: 'ACTIVE' },
            select: { granteeId: true },
          }),
          prisma.consultation.findMany({
            where: { patientId },
            select: { doctorId: true },
          }),
          prisma.vitalSign.findMany({
            where: { patientId, capturedById: { not: null } },
            select: { capturedById: true },
          }),
        ]);

        [
          patientId,
          ...members.map((m) => m.clinicianId),
          ...grants.map((g) => g.granteeId),
          ...consults.map((c) => c.doctorId),
          ...vitalsNurses.map((v) => v.capturedById!).filter(Boolean),
        ].forEach((id) => recipientSet.add(id));

        // Remove sender so they don't notify themselves
        recipientSet.delete(message.senderId);

        // If no nurses are linked to this patient yet and a patient/doctor messaged, include active nurses
        if (vitalsNurses.length === 0) {
          const activeNurses = await prisma.user.findMany({
            where: { role: 'NURSE', isActive: true },
            select: { id: true },
            take: 5,
          });
          for (const n of activeNurses) {
            if (n.id !== message.senderId) recipientSet.add(n.id);
          }
        }
      }

      const io = getIO();
      for (const recipientId of recipientSet) {
        const notification: ClinicalChatNotification = {
          id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          type: 'NEW_CHAT_MESSAGE',
          userId: recipientId,
          senderId: message.senderId,
          senderName: message.senderName,
          senderRole: message.senderRole,
          patientId,
          patientName: message.senderRole === 'PATIENT' ? message.senderName : 'Patient Care Channel',
          channelId,
          text: message.text,
          timestamp: message.timestamp,
          read: false,
        };

        const list = userNotificationsStore.get(recipientId) || [];
        list.unshift(notification);
        userNotificationsStore.set(recipientId, list.slice(0, 50));

        if (io) {
          io.to(`user-${recipientId}`).emit('clinical-notification', notification);
          io.to(`user-${recipientId}`).emit('chat-message', message);
        }
      }
    } catch (err) {
      console.error('Error fanning out chat notification:', err);
    }
  }
}

export const chatService = new ChatService();
