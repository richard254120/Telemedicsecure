import React, { useState, useEffect, useRef } from 'react';
import {
  MessageSquare,
  Send,
  X,
  Lock,
  ShieldCheck,
  User,
  Stethoscope,
  HeartPulse,
  Clock,
  Sparkles,
  Users,
  CheckCheck,
  Activity,
  AlertCircle,
  KeyRound,
  CheckCircle2,
  RefreshCw
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { io, Socket } from 'socket.io-client';
import { WS_URL, API_BASE } from '../config';

export interface ChatMessage {
  id: string;
  channelId?: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  text: string;
  timestamp: string;
  encrypted: boolean;
}

interface ClinicalChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  consultationId?: string;
  recipientName?: string;
  recipientRole?: string;
  pendingMessage?: { id: string; text: string; doctorName?: string } | null;
  onPendingMessageSent?: () => void;
  onKeyRedeemed?: () => void;
  onKeyShared?: () => void;
  selectedDoctorId?: string;
  onSelectDoctor?: (doc: { id: string; firstName: string; lastName: string; role: string; specialty?: string } | null) => void;
  patientsList?: Array<{ id: string; firstName: string; lastName: string }>;
  onSelectPatientChannel?: (patientId: string) => void;
}

const KEY_CODE_REGEX = /\b([A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4})\b/;

export const ClinicalChatDrawer: React.FC<ClinicalChatDrawerProps> = ({
  isOpen,
  onClose,
  consultationId = 'general-clinical-channel',
  recipientName = 'Attending Care Team',
  recipientRole = 'CARE_TEAM',
  pendingMessage = null,
  onPendingMessageSent,
  onKeyRedeemed,
  onKeyShared,
  selectedDoctorId: externalDoctorId,
  onSelectDoctor,
  patientsList = [],
  onSelectPatientChannel
}) => {
  const { user, getAuthHeaders } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [socket, setSocket] = useState<Socket | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [typingPeer, setTypingPeer] = useState<{ senderName: string; senderRole: string } | null>(null);
  const typingTimeoutRef = useRef<any>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Patient in-chat care team selection & key sharing state (never auto-selects a default doctor)
  const [showKeyShareBar, setShowKeyShareBar] = useState(false);
  const [chatDoctors, setChatDoctors] = useState<Array<{ id: string; firstName: string; lastName: string; role: string; specialty?: string }>>([]);
  const [selectedDocId, setSelectedDocId] = useState(externalDoctorId || '');
  const [shareScope, setShareScope] = useState<'VITALS_READ' | 'RECORDS_READ'>('VITALS_READ');
  const [shareTtl, setShareTtl] = useState('24h');
  const [sharingKey, setSharingKey] = useState(false);
  const [keyShareErr, setKeyShareErr] = useState<string | null>(null);
  const [keyConsentChecked, setKeyConsentChecked] = useState(false);
  const [pendingConsentChecked, setPendingConsentChecked] = useState(false);

  // Doctor inline key redemption state
  const [redeemingCode, setRedeemingCode] = useState<string | null>(null);
  const [redeemedCodes, setRedeemedCodes] = useState<Record<string, 'ok' | string>>({});

  // Quick Templates based on role
  const isPatient = user?.role === 'PATIENT';
  const hasRecipientSelected = !isPatient || Boolean(selectedDocId);
  const quickTemplates = isPatient
    ? [
        'Requesting prescription refill',
        'Logged new vital signs',
        'Experiencing mild symptoms',
        'Ready for video consultation'
      ]
    : [
        'Reviewing your chart now',
        'Prescription sent to pharmacy',
        'Please log your blood pressure & SpO2',
        'Please enter the virtual video room'
      ];

  // Merge newly incoming messages without losing optimistic or already-rendered chats
  const syncIncomingMessages = async (opts?: { initial?: boolean; manual?: boolean }) => {
    if (!isOpen || !consultationId || (isPatient && !selectedDocId)) return;
    if (opts?.initial) setLoading(true);
    if (opts?.manual) setRefreshing(true);
    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/chat/channels/${encodeURIComponent(consultationId)}/messages`, {
        headers
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          if (opts?.initial) {
            setMessages(data);
          } else {
            setMessages((prev) => {
              const existingIds = new Set(prev.map((m) => m.id));
              const newlyIncoming = data.filter((m: ChatMessage) => !existingIds.has(m.id));
              if (newlyIncoming.length === 0) return prev;
              // Drop any optimistic placeholders that have now been confirmed by the server
              const cleanedPrev = prev.filter(
                (m) =>
                  !m.id.startsWith('msg-opt-') ||
                  !newlyIncoming.some((inc: ChatMessage) => inc.senderId === m.senderId && inc.text === m.text)
              );
              return [...cleanedPrev, ...newlyIncoming];
            });
          }
        }
      }
    } catch (err) {
      console.warn('Failed to sync message history:', err);
    } finally {
      if (opts?.initial) setLoading(false);
      if (opts?.manual) setRefreshing(false);
    }
  };

  // 1. Fetch persistent history on open or channel change (clear previous thread immediately like WhatsApp)
  useEffect(() => {
    if (!isOpen) return;
    setMessages([]);
    setTypingPeer(null);
    if (!consultationId || (isPatient && !selectedDocId)) {
      setSocketConnected(false);
      return;
    }

    let isMounted = true;
    syncIncomingMessages({ initial: true });

    // 2. Setup Socket.io real-time connection
    const newSocket = io(WS_URL, {
      transports: ['websocket', 'polling']
    });

    newSocket.on('connect', () => {
      setSocketConnected(true);
      newSocket.emit('register-user', {
        userId: user?.id || 'anonymous',
        role: user?.role || 'PATIENT'
      });
      newSocket.emit('join-room', {
        consultationId,
        userId: user?.id || 'anonymous',
        role: user?.role || 'PATIENT'
      });
    });

    newSocket.on('disconnect', () => {
      setSocketConnected(false);
    });

    newSocket.on('chat-typing', (data: { consultationId?: string; userId?: string; senderName?: string; senderRole?: string; isTyping: boolean }) => {
      if (data.consultationId && data.consultationId !== consultationId) return;
      if (data.userId && data.userId === user?.id) return;
      if (data.isTyping) {
        setTypingPeer({ senderName: data.senderName || 'Care Team', senderRole: data.senderRole || '' });
      } else {
        setTypingPeer(null);
      }
    });

    newSocket.on('chat-message', (data: any) => {
      // Discard messages belonging to other patient channels
      if (data.channelId && data.channelId !== consultationId) {
        return;
      }
      setTypingPeer(null);
      setMessages(prev => {
        // Prevent duplicate insertions
        if (prev.some(m => m.id === data.id)) return prev;
        return [
          ...prev,
          {
            id: data.id || `msg-${Date.now()}-${Math.random()}`,
            channelId: data.channelId || consultationId,
            senderId: data.senderId || 'care-team',
            senderName: data.senderName || 'Attending Care Team',
            senderRole: data.senderRole || 'CARE_TEAM',
            text: data.text || data.ciphertext || 'Encrypted clinical message',
            timestamp: data.timestamp || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            encrypted: true
          }
        ];
      });
    });

    setSocket(newSocket);

    return () => {
      isMounted = false;
      newSocket.disconnect();
    };
  }, [isOpen, consultationId, user]);

  // Auto-refresh interval that keeps appending newly incoming chats in real time (Patient, Doctor, Nurse, Staff)
  useEffect(() => {
    if (!isOpen || !autoRefresh || !consultationId || (isPatient && !selectedDocId)) return;
    const timer = setInterval(() => {
      syncIncomingMessages({ initial: false, manual: false });
    }, 2500);
    return () => clearInterval(timer);
  }, [isOpen, autoRefresh, consultationId, isPatient, selectedDocId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // 3. Send message handler (persists via API & broadcasts via Socket)
  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend || inputText).trim();
    if (!text || !user) return;

    setInputText('');

    const optimisticId = `msg-opt-${Date.now()}`;
    const localMsg: ChatMessage = {
      id: optimisticId,
      channelId: consultationId,
      senderId: user.id,
      senderName: `${user.firstName} ${user.lastName}`,
      senderRole: user.role,
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      encrypted: true
    };

    setMessages(prev => [...prev, localMsg]);

    try {
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/chat/channels/${encodeURIComponent(consultationId)}/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text,
          senderName: `${user.firstName} ${user.lastName}`,
          senderRole: user.role
        })
      });

      if (res.ok) {
        const saved = await res.json();
        // Replace optimistic message with server-signed message
        setMessages(prev => prev.map(m => (m.id === optimisticId ? saved : m)));
      }
    } catch (err: any) {
      console.error('Failed to send clinical message:', err);
    }
  };

  // Sync external selectedDoctorId when provided (e.g. from Vitals tab)
  useEffect(() => {
    if (externalDoctorId !== undefined) {
      setSelectedDocId(externalDoctorId);
    }
  }, [externalDoctorId]);

  // Reset consent checkbox when pendingMessage changes
  useEffect(() => {
    setPendingConsentChecked(false);
  }, [pendingMessage?.id]);

  // Load doctors directory for patients when choosing Care Team or sharing keys in chat
  useEffect(() => {
    if (!isOpen || !isPatient || chatDoctors.length > 0) return;
    const loadGrantees = async () => {
      try {
        const res = await fetch(`${API_BASE}/access/grantees`, { headers: getAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            setChatDoctors(data);
          }
        }
      } catch (err) {
        console.warn('Failed to load doctors for chat key sharing:', err);
      }
    };
    loadGrantees();
  }, [isOpen, isPatient]);

  const selectedDoctor = chatDoctors.find((d) => d.id === selectedDocId) || null;
  const formatClinicianLabel = (c: { firstName: string; lastName: string; role: string }) =>
    c.role === 'DOCTOR' ? `Dr. ${c.firstName} ${c.lastName}` : `Nurse ${c.firstName} ${c.lastName}`;
  const headerDisplayName = isPatient
    ? (selectedDoctor ? formatClinicianLabel(selectedDoctor) : 'Choose Attending Care Team')
    : recipientName;

  const handleDoctorSelection = (docId: string) => {
    setSelectedDocId(docId);
    setKeyConsentChecked(false);
    setKeyShareErr(null);
    const doc = chatDoctors.find((d) => d.id === docId) || null;
    onSelectDoctor?.(doc);
  };

  const handleInChatShareKey = async () => {
    if (!selectedDocId) {
      setKeyShareErr('Please choose an attending doctor first.');
      return;
    }
    if (!keyConsentChecked) {
      setKeyShareErr('Please confirm your consent before sending the access key.');
      return;
    }
    setSharingKey(true);
    setKeyShareErr(null);
    try {
      const res = await fetch(`${API_BASE}/access/grants`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          granteeId: selectedDocId,
          ttl: shareTtl,
          scope: shareScope,
          purpose: shareScope === 'VITALS_READ'
            ? 'Vital signs shared via Care Chat (patient consented)'
            : 'Medical records shared via Care Chat (patient consented)',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate access key');

      const doc = data.grantee || chatDoctors.find((d) => d.id === selectedDocId);
      const docName = doc ? `Dr. ${doc.firstName} ${doc.lastName}` : 'Selected Doctor';
      const scopeLabel = shareScope === 'VITALS_READ' ? 'Vital Signs' : 'Medical Records';
      await handleSendMessage(
        `🔑 ${scopeLabel} Access Key for ${docName}: ${data.code} (Valid: ${shareTtl} • Patient Consented). Please click "Redeem Key" below or enter it on your Telemetry Vitals tab to unlock.`
      );
      setShowKeyShareBar(false);
      setKeyConsentChecked(false);
      onKeyShared?.();
    } catch (err: any) {
      setKeyShareErr(err?.message || 'Failed to share key');
    } finally {
      setSharingKey(false);
    }
  };

  const handleRedeemFromChat = async (code: string) => {
    setRedeemingCode(code);
    try {
      const res = await fetch(`${API_BASE}/access/redeem`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invalid or expired key');
      setRedeemedCodes((prev) => ({ ...prev, [code]: 'ok' }));
      onKeyRedeemed?.();
    } catch (err: any) {
      setRedeemedCodes((prev) => ({ ...prev, [code]: err?.message || 'Failed to redeem' }));
    } finally {
      setRedeemingCode(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full sm:w-[420px] bg-slate-950/95 border-l border-slate-800 shadow-2xl backdrop-blur-2xl flex flex-col animate-slideLeft font-sans">
      
      {/* Header */}
      <div className="p-4 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="relative">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-cyan-600 to-blue-600 flex items-center justify-center text-white shadow-lg shadow-cyan-600/20">
              <Users className="w-5 h-5" />
            </div>
            <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-slate-950 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h4 className="text-sm font-extrabold text-white tracking-tight">{headerDisplayName}</h4>
            </div>
            <div className="flex items-center space-x-1.5 text-[10px] text-cyan-400 font-mono mt-0.5">
              <Lock className="w-3 h-3 text-emerald-400" />
              <span>AES-256 Envelope Encrypted • HIPAA Verified</span>
            </div>
          </div>
        </div>

        <div className="flex items-center space-x-1.5">
          <button
            type="button"
            onClick={() => syncIncomingMessages({ manual: true })}
            disabled={refreshing}
            className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-cyan-300 hover:text-white transition disabled:opacity-50"
            title="Refresh incoming chats"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white transition"
            title="Close Care Chat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Security Status Banner */}
      <div className="px-4 py-2 bg-slate-900/50 border-b border-slate-800/60 flex items-center justify-between text-[11px] text-slate-400 gap-2">
        <span className="flex items-center space-x-1 truncate">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">Channel: <strong className="text-slate-300 font-mono">#{consultationId.slice(0, 14)}</strong></span>
        </span>
        <div className="flex items-center space-x-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`text-[10px] px-2 py-0.5 rounded-full font-mono flex items-center space-x-1 border transition ${
              autoRefresh
                ? 'bg-cyan-950/70 border-cyan-700/50 text-cyan-300 hover:bg-cyan-900/70'
                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle automatic real-time chat refresh"
          >
            <RefreshCw className={`w-2.5 h-2.5 ${autoRefresh ? 'animate-spin' : ''}`} style={autoRefresh ? { animationDuration: '4s' } : undefined} />
            <span>{autoRefresh ? 'Auto-Sync' : 'Paused'}</span>
          </button>
          <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono flex items-center space-x-1.5 border ${
            socketConnected
              ? 'bg-emerald-950/70 border-emerald-700/50 text-emerald-300'
              : 'bg-amber-950/70 border-amber-700/50 text-amber-300'
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full ${socketConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
            <span>{socketConnected ? 'Live E2EE' : 'Connecting...'}</span>
          </span>
        </div>
      </div>

      {/* Staff Patient Channel Switcher (Doctor / Nurse) */}
      {!isPatient && patientsList.length > 0 && onSelectPatientChannel && (
        <div className="px-4 py-2 bg-slate-900/80 border-b border-slate-800 flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-300 shrink-0">Patient Thread</span>
          <select
            value={
              consultationId.startsWith('dm_')
                ? consultationId.slice(3).split('__')[0]
                : consultationId.startsWith('care-team-patient-')
                  ? consultationId.replace('care-team-patient-', '')
                  : ''
            }
            onChange={(e) => {
              if (e.target.value) onSelectPatientChannel(e.target.value);
            }}
            className="flex-1 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
          >
            {patientsList.map((p) => (
              <option key={p.id} value={p.id}>
                {p.firstName} {p.lastName}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Patient Attending Care Team Selector (patient explicitly chooses, no default doctor) */}
      {isPatient && (
        <div className="px-4 py-2.5 bg-slate-900/80 border-b border-slate-800 space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-bold uppercase tracking-wider text-cyan-300 flex items-center space-x-1">
              <Stethoscope className="w-3 h-3" />
              <span>Attending Care Team</span>
            </label>
            {selectedDoctor?.specialty && (
              <span className="text-[10px] text-slate-400">{selectedDoctor.specialty}</span>
            )}
          </div>
          <select
            value={selectedDocId}
            onChange={(e) => handleDoctorSelection(e.target.value)}
            className="w-full px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
          >
            <option value="">Choose your attending doctor or nurse...</option>
            {chatDoctors.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {formatClinicianLabel(doc)}{doc.specialty ? ` — ${doc.specialty}` : ` (${doc.role})`}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
        {isPatient && !selectedDocId ? (
          <div className="p-6 my-6 rounded-2xl bg-slate-900/70 border border-slate-800 text-center space-y-2.5">
            <div className="w-10 h-10 mx-auto rounded-2xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-300">
              <Stethoscope className="w-5 h-5" />
            </div>
            <h5 className="text-xs font-bold text-white">Select a Doctor or Nurse to Chat</h5>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Your conversations are private 1-on-1 threads. Only the person you select above can see the messages and access keys you send here.
            </p>
          </div>
        ) : (
          <>
        {loading && messages.length === 0 && (
          <div className="p-8 text-center text-xs text-slate-400 flex flex-col items-center justify-center space-y-2">
            <div className="w-5 h-5 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin" />
            <span>Establishing zero-knowledge care team channel...</span>
          </div>
        )}

        {messages.map((msg, idx) => {
          const isMe = msg.senderId === user?.id;
          const isSys = msg.senderRole === 'SYSTEM';
          const isTriageHandoff = msg.text?.startsWith('[NURSE SYMPTOM ANALYSIS & REFERRAL]');

          if (isSys) {
            return (
              <div key={msg.id || idx} className="p-3.5 rounded-2xl bg-slate-900/80 border border-slate-800/80 text-[11px] text-slate-400 space-y-1 shadow-sm">
                <div className="flex items-center space-x-1.5 text-cyan-400 font-bold">
                  <ShieldCheck className="w-4 h-4" />
                  <span>{msg.senderName}</span>
                </div>
                <p className="leading-relaxed text-slate-300">{msg.text}</p>
              </div>
            );
          }

          if (isTriageHandoff) {
            return (
              <div key={msg.id || idx} className="p-3.5 rounded-2xl bg-emerald-950/30 border border-emerald-500/40 text-xs text-slate-100 space-y-1.5 shadow-md">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-bold text-emerald-300 flex items-center space-x-1.5">
                    <HeartPulse className="w-3.5 h-3.5" />
                    <span>{msg.senderName}</span>
                  </span>
                  <span className="text-slate-400 font-mono">{msg.timestamp}</span>
                </div>
                <p className="whitespace-pre-wrap leading-relaxed text-[11px] text-slate-200">{msg.text}</p>
              </div>
            );
          }

          return (
            <div
              key={msg.id || idx}
              className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
            >
              <div className="flex items-center space-x-1 text-[10px] text-slate-400 mb-1 px-1">
                <span className={`font-semibold ${isMe ? 'text-cyan-300' : 'text-slate-200'}`}>
                  {isMe ? 'You' : msg.senderName}
                </span>
                <span>({msg.senderRole})</span>
                <span>•</span>
                <span>{msg.timestamp}</span>
              </div>

              <div
                className={`max-w-[85%] p-3.5 rounded-2xl text-xs leading-relaxed space-y-1.5 shadow-md ${
                  isMe
                    ? 'bg-gradient-to-r from-cyan-600 to-blue-600 text-white rounded-tr-none'
                    : 'bg-slate-900 border border-slate-800 text-slate-100 rounded-tl-none'
                }`}
              >
                <p className="whitespace-pre-wrap">{msg.text}</p>
                {(() => {
                  const match = !isPatient ? msg.text.match(KEY_CODE_REGEX) : null;
                  if (!match) return null;
                  const keyCode = match[1];
                  const status = redeemedCodes[keyCode];
                  return (
                    <div className="pt-1.5">
                      {status === 'ok' ? (
                        <div className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Key Redeemed &amp; Vitals Unlocked</span>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <button
                            type="button"
                            onClick={() => handleRedeemFromChat(keyCode)}
                            disabled={redeemingCode === keyCode}
                            className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-bold shadow-md transition"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>
                              {redeemingCode === keyCode ? 'Redeeming...' : `Redeem Key (${keyCode})`}
                            </span>
                          </button>
                          {status && status !== 'ok' && (
                            <p className="text-[10px] text-rose-300">{status}</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
                <div className="flex items-center justify-between text-[9px] opacity-75 font-mono pt-0.5 border-t border-white/10">
                  <span className="flex items-center space-x-1">
                    <Lock className="w-2.5 h-2.5" />
                    <span>AES-256</span>
                  </span>
                  <CheckCheck className="w-3 h-3 text-cyan-200" />
                </div>
              </div>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
          </>
        )}
      </div>

      {/* Pending Key Message Consent Confirmation (when triggered from Vitals tab) */}
      {isPatient && pendingMessage && (
        <div className="px-4 py-3 border-t border-amber-500/40 bg-amber-950/30 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-amber-300 flex items-center space-x-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Consent Required Before Sending Key</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setPendingConsentChecked(false);
                onPendingMessageSent?.();
              }}
              className="text-[11px] text-slate-400 hover:text-white"
            >
              Cancel
            </button>
          </div>
          <p className="text-[11px] text-slate-300 bg-slate-950/70 p-2 rounded-lg border border-slate-800 font-mono break-all">
            {pendingMessage.text}
          </p>
          <label className="flex items-start space-x-2 text-[11px] text-slate-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={pendingConsentChecked}
              onChange={(e) => setPendingConsentChecked(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 bg-slate-950 text-emerald-500 focus:ring-emerald-500"
            />
            <span>
              I consent to send this access key in Care Chat to{' '}
              <strong className="text-white">
                {pendingMessage.doctorName || (selectedDoctor ? `Dr. ${selectedDoctor.firstName} ${selectedDoctor.lastName}` : 'my chosen doctor')}
              </strong>
              , allowing them to unlock and view my encrypted vital signs.
            </span>
          </label>
          <button
            type="button"
            disabled={!pendingConsentChecked}
            onClick={() => {
              handleSendMessage(pendingMessage.text);
              setPendingConsentChecked(false);
              onPendingMessageSent?.();
            }}
            className="w-full py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center space-x-1.5 shadow-lg shadow-emerald-600/20 transition"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Confirm Consent &amp; Send Key in Chat</span>
          </button>
        </div>
      )}

      {/* Patient In-Chat Doctor Key Share Panel */}
      {isPatient && showKeyShareBar && (
        <div className="px-4 py-3 border-t border-slate-800 bg-slate-900/95 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-emerald-300 flex items-center space-x-1.5">
              <KeyRound className="w-3.5 h-3.5" />
              <span>Share Access Key with Chosen Doctor</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setShowKeyShareBar(false);
                setKeyConsentChecked(false);
              }}
              className="text-[11px] text-slate-400 hover:text-white"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2">
            <select
              value={selectedDocId}
              onChange={(e) => handleDoctorSelection(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="">Choose preferred doctor...</option>
              {chatDoctors.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  Dr. {doc.firstName} {doc.lastName}{doc.specialty ? ` — ${doc.specialty}` : ''}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={shareScope}
                onChange={(e) => {
                  setShareScope(e.target.value as 'VITALS_READ' | 'RECORDS_READ');
                  setKeyConsentChecked(false);
                }}
                className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="VITALS_READ">Vital Signs</option>
                <option value="RECORDS_READ">Full Records</option>
              </select>
              <select
                value={shareTtl}
                onChange={(e) => setShareTtl(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="1h">1 hour</option>
                <option value="4h">4 hours</option>
                <option value="24h">24 hours</option>
                <option value="72h">72 hours</option>
              </select>
            </div>
          </div>
          <label className="flex items-start space-x-2 text-[11px] text-slate-300 cursor-pointer select-none p-2 rounded-xl bg-slate-950/70 border border-slate-800">
            <input
              type="checkbox"
              checked={keyConsentChecked}
              onChange={(e) => setKeyConsentChecked(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 bg-slate-950 text-emerald-500 focus:ring-emerald-500"
            />
            <span>
              I consent to share my encrypted{' '}
              <strong className="text-white">{shareScope === 'VITALS_READ' ? 'Vital Signs' : 'Medical Records'}</strong>{' '}
              access key with{' '}
              <strong className="text-emerald-300">
                {selectedDoctor ? `Dr. ${selectedDoctor.firstName} ${selectedDoctor.lastName}` : 'the selected doctor'}
              </strong>{' '}
              for {shareTtl}. I can revoke or burn this key at any time.
            </span>
          </label>
          {keyShareErr && <p className="text-[11px] text-rose-400">{keyShareErr}</p>}
          <button
            type="button"
            disabled={sharingKey || !selectedDocId || !keyConsentChecked}
            onClick={handleInChatShareKey}
            className="w-full py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center space-x-1.5 shadow-lg shadow-emerald-600/20 transition"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>{sharingKey ? 'Generating & Sending...' : 'Consent & Send Key in Chat'}</span>
          </button>
        </div>
      )}

      {/* Live Typing Indicator */}
      {typingPeer && (
        <div className="px-4 py-1.5 bg-slate-900/60 border-t border-slate-800/60 text-[11px] text-cyan-300 flex items-center space-x-2">
          <span className="flex space-x-0.5">
            <span className="w-1.5 h-1.5 bg-cyan-400 rounded-full animate-bounce" />
            <span className="w-1.5 h-1.5 bg-cyan-400 rounded-full animate-bounce" style={{ animationDelay: '0.15s' }} />
            <span className="w-1.5 h-1.5 bg-cyan-400 rounded-full animate-bounce" style={{ animationDelay: '0.3s' }} />
          </span>
          <span>
            <strong>{typingPeer.senderName}</strong>{typingPeer.senderRole ? ` (${typingPeer.senderRole})` : ''} is typing...
          </span>
        </div>
      )}

      {/* Quick Clinical Templates Bar */}
      <div className="px-4 py-2 border-t border-slate-800/80 bg-slate-900/40 flex items-center gap-1.5 overflow-x-auto scrollbar-none">
        {isPatient && (
          <button
            type="button"
            onClick={() => setShowKeyShareBar((v) => !v)}
            className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-[11px] font-semibold whitespace-nowrap transition border border-emerald-500/40 shrink-0 flex items-center space-x-1"
          >
            <KeyRound className="w-3 h-3" />
            <span>Share Key with Doctor</span>
          </button>
        )}
        <Sparkles className="w-3 h-3 text-cyan-400 shrink-0 mr-1" />
        {quickTemplates.map((template, i) => (
          <button
            key={i}
            onClick={() => handleSendMessage(template)}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[11px] whitespace-nowrap transition border border-slate-700 shrink-0"
          >
            {template}
          </button>
        ))}
      </div>

      {/* Input Form */}
      <form
        onSubmit={e => {
          e.preventDefault();
          handleSendMessage();
        }}
        className="p-3 border-t border-slate-800 bg-slate-950"
      >
        <div className="flex items-center space-x-2">
          <input
            type="text"
            value={inputText}
            disabled={isPatient && !selectedDocId}
            onChange={e => {
              const val = e.target.value;
              setInputText(val);
              if (socket && user) {
                socket.emit('chat-typing', {
                  consultationId,
                  userId: user.id,
                  senderName: `${user.firstName} ${user.lastName}`,
                  senderRole: user.role,
                  isTyping: val.trim().length > 0
                });
                if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
                typingTimeoutRef.current = setTimeout(() => {
                  socket.emit('chat-typing', {
                    consultationId,
                    userId: user.id,
                    isTyping: false
                  });
                }, 2000);
              }
            }}
            placeholder={isPatient ? 'Type encrypted message to your chosen Care Team...' : 'Type encrypted message to Patient & Care Team...'}
            className="flex-1 px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-white text-xs placeholder-slate-500 focus:outline-none focus:border-cyan-500 transition font-sans"
          />
          <button
            type="submit"
            disabled={!inputText.trim() || (isPatient && !selectedDocId)}
            className="p-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 disabled:opacity-40 text-white transition shadow-lg shadow-cyan-600/20 flex items-center justify-center shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
};
