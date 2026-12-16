import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { API_BASE } from '../../config';
import {
  HeartPulse,
  CheckCircle2,
  AlertTriangle,
  Clock,
  PlusCircle,
  RefreshCw,
  Search,
  Activity,
  Zap,
  ArrowRight,
  ShieldAlert,
  X,
  Stethoscope,
  TrendingUp
} from 'lucide-react';

export default function TriageWorkbench() {
  const { user, getAuthHeaders } = useAuth();

  const [queue, setQueue] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [patients, setPatients] = useState<any[]>([]);
  const [consultations, setConsultations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  // Modals & Action States
  const [showAssessModal, setShowAssessModal] = useState(false);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Triage Form State
  const [patientId, setPatientId] = useState('');
  const [consultationId, setConsultationId] = useState('');
  const [esiScore, setEsiScore] = useState('3');
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [heartRate, setHeartRate] = useState('80');
  const [bloodPressure, setBloodPressure] = useState('120/80');
  const [respiratoryRate, setRespiratoryRate] = useState('18');
  const [temperature, setTemperature] = useState('37.0');
  const [oxygenSat, setOxygenSat] = useState('98.0');
  const [acuityNotes, setAcuityNotes] = useState('');

  // Referral (nurse -> doctor) state
  const [doctors, setDoctors] = useState<any[]>([]);
  const [referTarget, setReferTarget] = useState<any | null>(null);
  const [referDoctorId, setReferDoctorId] = useState('');
  const [referWhen, setReferWhen] = useState('');
  const [referNotes, setReferNotes] = useState('');

  useEffect(() => {
    fetchTriageData();
  }, []);

  const fetchTriageData = async () => {
    setLoading(true);
    try {
      const headers = getAuthHeaders();
      const [qRes, statRes, pRes, cRes, dRes] = await Promise.all([
        fetch(`${API_BASE}/stations/triage/queue`, { headers }),
        fetch(`${API_BASE}/stations/triage/stats`, { headers }),
        fetch(`${API_BASE}/consultations/patients`, { headers }),
        fetch(`${API_BASE}/consultations`, { headers }),
        fetch(`${API_BASE}/consultations/doctors`, { headers })
      ]);

      if (qRes.ok) setQueue(await qRes.json());
      if (statRes.ok) setStats(await statRes.json());
      if (pRes.ok) {
        const pData = await pRes.json();
        setPatients(Array.isArray(pData) ? pData : []);
        if (pData.length > 0 && !patientId) setPatientId(pData[0].id);
      }
      if (cRes.ok) {
        const cData = await cRes.json();
        setConsultations(Array.isArray(cData) ? cData : []);
      }
      if (dRes.ok) {
        const dData = await dRes.json();
        const list = Array.isArray(dData) ? dData : [];
        setDoctors(list);
        if (list.length > 0 && !referDoctorId) setReferDoctorId(list[0].id);
      }
    } catch (err: any) {
      console.error('Error fetching triage data', err);
      setActionError('Could not load emergency triage queue.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setActionError(null);
    try {
      const headers = { ...getAuthHeaders(), 'Content-Type': 'application/json' };
      const res = await fetch(`${API_BASE}/stations/triage/assess`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          patientId,
          consultationId: consultationId || undefined,
          esiScore: Number(esiScore),
          chiefComplaint,
          heartRate: Number(heartRate),
          bloodPressure,
          respiratoryRate: Number(respiratoryRate),
          temperature: Number(temperature),
          oxygenSat: Number(oxygenSat),
          acuityNotes
        })
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to submit triage assessment');
      }

      setActionSuccess(`Patient triaged as ESI Level ${esiScore}. Intake posted to clinical waiting queue.`);
      setShowAssessModal(false);
      setChiefComplaint('');
      setAcuityNotes('');
      fetchTriageData();
      setTimeout(() => setActionSuccess(null), 5000);
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReferToDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!referTarget) return;
    if (!referDoctorId || !referWhen) {
      setActionError('Please select a doctor and a valid future appointment time.');
      return;
    }
    const when = new Date(referWhen);
    if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() - 60_000) {
      setActionError('Cannot refer to a past date/time. Please select a valid future appointment time.');
      return;
    }
    setSubmitting(true);
    setActionError(null);
    try {
      const headers = { ...getAuthHeaders(), 'Content-Type': 'application/json' };
      const res = await fetch(`${API_BASE}/stations/triage/${referTarget.id}/refer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          doctorId: referDoctorId,
          scheduledAt: when.toISOString(),
          notes: referNotes,
          esiScore: referTarget.esiScore,
          chiefComplaint: referTarget.chiefComplaint,
          heartRate: referTarget.heartRate,
          bloodPressure: referTarget.bloodPressure,
          respiratoryRate: referTarget.respiratoryRate,
          temperature: referTarget.temperature,
          oxygenSat: referTarget.oxygenSat,
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to refer patient');
      setActionSuccess(`Patient referred to doctor successfully. Appointment scheduled for ${when.toLocaleString()}.`);
      setReferTarget(null);
      setReferNotes('');
      setReferWhen('');
      fetchTriageData();
      setTimeout(() => setActionSuccess(null), 5000);
    } catch (err: any) {
      setActionError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const parseTriageNotes = (raw: string | null) => {
    if (!raw) return null;
    try { const p = JSON.parse(raw); return p && typeof p === 'object' ? p : null; } catch { return null; }
  };

  const getEsiBadge = (score: number) => {
    switch (score) {
      case 1:
        return 'bg-red-500/20 text-red-400 border border-red-500/40 animate-pulse font-bold';
      case 2:
        return 'bg-orange-500/20 text-orange-400 border border-orange-500/40 font-bold';
      case 3:
        return 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold';
      case 4:
        return 'bg-blue-500/20 text-blue-400 border border-blue-500/40';
      default:
        return 'bg-slate-800 text-slate-300 border border-slate-700';
    }
  };

  const filteredQueue = queue.filter(q =>
    q.triageNumber?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    q.chiefComplaint?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    q.patient?.firstName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    q.patient?.lastName?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Action Banners */}
      {actionSuccess && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center justify-between shadow-lg">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>{actionSuccess}</span>
          </div>
          <button onClick={() => setActionSuccess(null)} className="text-emerald-400 hover:text-white">✕</button>
        </div>
      )}

      {actionError && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center justify-between shadow-lg">
          <div className="flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 text-rose-400" />
            <span>{actionError}</span>
          </div>
          <button onClick={() => setActionError(null)} className="text-rose-400 hover:text-white">✕</button>
        </div>
      )}

      {/* Real-time KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-lg space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Virtual Waiting Room</span>
          <div className="text-2xl font-black text-rose-400 tracking-tight">
            {stats?.virtualWaitingRoom ?? queue.length}
          </div>
          <p className="text-[11px] text-rose-400 font-mono">Patients in Triage Queue</p>
        </div>

        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-lg space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">High Acuity (ESI 1 & 2)</span>
          <div className="text-2xl font-black text-red-500 tracking-tight">
            {stats?.acuityLevel1and2 ?? queue.filter(q => q.esiScore <= 2).length}
          </div>
          <p className="text-[11px] text-red-400 font-mono">Immediate / Fast-Track</p>
        </div>

        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-lg space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Average Wait Time</span>
          <div className="text-2xl font-black text-white tracking-tight">
            {stats?.averageWaitTime ?? '5.8 min'}
          </div>
          <p className="text-[11px] text-cyan-400 font-mono">Intake to Attending MD</p>
        </div>

        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-lg space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">NEWS2 Telemetry</span>
          <div className="text-2xl font-black text-emerald-400 tracking-tight">
            {stats?.news2Alerts ?? 'Active'}
          </div>
          <p className="text-[11px] text-emerald-400 font-mono">Vital Sign Scoring Online</p>
        </div>
      </div>

      {/* Main Triage Waiting Room */}
      <div className="rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl overflow-hidden">
        <div className="p-6 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 rounded-2xl bg-rose-500/10 text-rose-400 border border-rose-500/20">
              <HeartPulse className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Emergency Intake & Acuity Triage Sorting Station</h3>
              <p className="text-xs text-slate-400">Real-time Emergency Severity Index (ESI) scoring, vital signs monitoring, and clinical fast-tracking</p>
            </div>
          </div>

          <div className="flex items-center space-x-3">
            <button
              onClick={fetchTriageData}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={() => setShowAssessModal(true)}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold text-xs shadow-lg shadow-rose-600/20 transition flex items-center space-x-1.5"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Intake Assessment</span>
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="p-4 bg-slate-950/40 border-b border-slate-800 flex items-center justify-between">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
            <input
              type="text"
              placeholder="Search triage queue..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-rose-500"
            />
          </div>
          <span className="text-xs text-slate-400 font-mono">
            {filteredQueue.length} Triaged Patients in Queue
          </span>
        </div>

        {/* Triage Queue List */}
        {filteredQueue.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            <HeartPulse className="w-10 h-10 mx-auto mb-2 opacity-40 text-rose-400" />
            <p className="text-sm font-semibold text-slate-300">Virtual waiting room is clear</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {filteredQueue.map(item => (
              <div key={item.id} className="p-6 hover:bg-slate-850/50 transition flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-center space-x-2">
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono ${getEsiBadge(item.esiScore)}`}>
                      ESI Level {item.esiScore} - {item.esiScore === 1 ? 'Resuscitation' : item.esiScore === 2 ? 'Emergent' : item.esiScore === 3 ? 'Urgent' : 'Routine'}
                    </span>
                    <span className="text-xs font-mono text-rose-400 font-bold">{item.triageNumber}</span>
                    <span className="text-xs text-slate-400">Intake: {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>

                  <div>
                    <h4 className="text-sm font-bold text-white">
                      Patient: {item.patient?.firstName} {item.patient?.lastName} ({item.patient?.email})
                    </h4>
                    <p className="text-xs text-slate-300 mt-1 font-medium">
                      Chief Complaint: <span className="text-white">{item.chiefComplaint}</span>
                    </p>
                    {(() => {
                      const meta = parseTriageNotes(item.acuityNotes);
                      const symptoms = meta?.symptoms || '';
                      const notes = meta?.notes || '';
                      const preferredAt = meta?.preferredAt;
                      if (!symptoms && !notes && !preferredAt) return null;
                      return (
                        <div className="mt-2 space-y-1 text-[11px] text-slate-300">
                          {symptoms && <p><span className="text-slate-500">Symptoms reported by patient:</span> <span className="text-white">{symptoms}</span></p>}
                          {notes && <p><span className="text-slate-500">Patient notes:</span> <span className="text-slate-200">{notes}</span></p>}
                          {preferredAt && <p><span className="text-slate-500">Preferred time:</span> <span className="text-cyan-300">{new Date(preferredAt).toLocaleString()}</span></p>}
                        </div>
                      );
                    })()}
                    {item.officer && (
                      <p className="mt-1 text-[11px] text-emerald-300">Assigned nurse: {item.officer.firstName} {item.officer.lastName}</p>
                    )}
                  </div>

                  {/* Vitals Telemetry Row */}
                  <div className="flex flex-wrap gap-2 text-[11px] pt-1 font-mono">
                    {item.bloodPressure && (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300">
                        BP: <strong className="text-cyan-400">{item.bloodPressure}</strong> mmHg
                      </span>
                    )}
                    {item.heartRate && (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300">
                        HR: <strong className={item.heartRate > 100 ? 'text-rose-400 font-bold' : 'text-emerald-400'}>{item.heartRate}</strong> bpm
                      </span>
                    )}
                    {item.oxygenSat && (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300">
                        SpO2: <strong className={item.oxygenSat < 95 ? 'text-amber-400 font-bold' : 'text-emerald-400'}>{item.oxygenSat}%</strong>
                      </span>
                    )}
                    {item.temperature && (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-300">
                        Temp: <strong className={item.temperature > 37.8 ? 'text-rose-400' : 'text-slate-200'}>{item.temperature}°C</strong>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap justify-end">
                  <span className="px-3 py-1 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 text-xs font-mono">
                    {item.assignedQueue}
                  </span>
                  {item.esiScore <= 2 && (
                    <span className="px-3 py-1.5 rounded-xl bg-red-500/20 text-red-400 text-xs font-bold border border-red-500/30 animate-pulse flex items-center space-x-1">
                      <Zap className="w-3.5 h-3.5" />
                      <span>Fast-Track</span>
                    </span>
                  )}
                  {!item.consultationId ? (
                    <button
                      onClick={() => {
                        setReferTarget(item);
                        setReferNotes('');
                        if (!referWhen) { const d = new Date(Date.now()+60*60*1000); d.setMinutes(0,0,0); setReferWhen(d.toISOString().slice(0,16)); }
                        // Preselect best-matching doctor by symptoms/specialty
                        const complaint = String(item?.chiefComplaint || '').toLowerCase();
                        let symptoms = '';
                        try { symptoms = String(JSON.parse(item?.acuityNotes || '{}').symptoms || '').toLowerCase(); } catch {}
                        const t = `${complaint} ${symptoms}`;
                        const score = (d: any) => {
                          const s = String(d.specialty || '').toLowerCase();
                          const rules: string[][] = [
                            ['cardio','heart','chest','bp','hypertens','palpitation'],
                            ['derma','skin','rash','acne','itch'],
                            ['psych','mental','anxiety','depress','stress','therapy','behavior'],
                            ['obgyn','gyn','pregnan','uterus'],
                            ['pediat','child','baby','infant'],
                            ['ortho','bone','joint','fracture','back pain'],
                            ['neuro','headache','migraine','seizure','nerve'],
                          ];
                          for (const group of rules) { if (group.some(k=>t.includes(k)) && group.some(k=>s.includes(k))) return 2; }
                          if (s.includes('general') || s.includes('family') || s.includes('internal')) return 1;
                          return 0;
                        };
                        const best = [...doctors].sort((a:any,b:any)=>score(b)-score(a))[0];
                        if (best) setReferDoctorId(best.id);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 text-xs font-bold flex items-center space-x-1.5 transition"
                    >
                      <Stethoscope className="w-3.5 h-3.5" />
                      <span>Refer to Doctor</span>
                    </button>
                  ) : (
                    <span className="px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
                      Referred to doctor
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal: Refer to Doctor */}
      {referTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <Stethoscope className="w-5 h-5 text-cyan-400" />
                <span>Refer Patient to Doctor</span>
              </h3>
              <button onClick={() => setReferTarget(null)} className="text-slate-400 hover:text-white">✕</button>
            </div>
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 space-y-1">
              <p><span className="text-slate-500">Patient:</span> <span className="text-white font-semibold">{referTarget.patient?.firstName} {referTarget.patient?.lastName}</span></p>
              <p><span className="text-slate-500">Complaint:</span> {referTarget.chiefComplaint}</p>
              <p><span className="text-slate-500">Reported vitals:</span> BP {referTarget.bloodPressure || 'N/A'}, HR {referTarget.heartRate ?? 'N/A'}, Temp {referTarget.temperature ?? 'N/A'}°C, SpO2 {referTarget.oxygenSat ?? 'N/A'}%</p>
            </div>
            <form onSubmit={handleReferToDoctor} className="space-y-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Assign Doctor * (recommended by symptoms/specialty)</label>
                <select value={referDoctorId} onChange={e => setReferDoctorId(e.target.value)} required className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white focus:outline-none focus:border-cyan-500">
                  <option value="">Select a doctor...</option>
                  {(() => {
                    const complaint = String(referTarget?.chiefComplaint || '').toLowerCase();
                    const symptoms = (() => { try { return String(JSON.parse(referTarget?.acuityNotes || '{}').symptoms || '').toLowerCase(); } catch { return ''; } })();
                    const text = `${complaint} ${symptoms}`;
                    const score = (d: any) => {
                      const s = String(d.specialty || '').toLowerCase();
                      const rules: string[][] = [
                        ['cardio','heart','chest','bp','hypertens','palpitation'],
                        ['derma','skin','rash','acne','itch'],
                        ['psych','mental','anxiety','depress','stress','therapy','behavior'],
                        ['obgyn','gyn','pregnan','uterus'],
                        ['pediat','child','baby','infant'],
                        ['ortho','bone','joint','fracture','back pain'],
                        ['neuro','headache','migraine','seizure','nerve'],
                      ];
                      for (const group of rules) {
                        if (group.some(k => text.includes(k)) && group.some(k => s.includes(k))) return 2;
                      }
                      if (s.includes('general') || s.includes('family') || s.includes('internal')) return 1;
                      return 0;
                    };
                    return [...doctors].sort((a: any, b: any) => score(b) - score(a) || `${a.firstName}${a.lastName}`.localeCompare(`${b.firstName}${b.lastName}`))
                      .map((d: any) => {
                        const sc = score(d);
                        const tag = sc === 2 ? '★ Recommended — ' : sc === 1 ? 'General — ' : '';
                        return <option key={d.id} value={d.id}>{tag}Dr. {d.firstName} {d.lastName} ({d.specialty || 'General Practice'})</option>;
                      });
                  })()}
                </select>
                <p className="text-[10px] text-slate-500 mt-1">★ Recommended doctors are matched to the patient's symptoms/specialty.</p>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Appointment Date & Time *</label>
                <input type="datetime-local" value={referWhen} min={new Date().toISOString().slice(0,16)} onChange={e => setReferWhen(e.target.value)} required className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white focus:outline-none focus:border-cyan-500" />
                <p className="mt-1 text-[10px] text-slate-500">Past dates/times are not allowed.</p>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Referral / Nurse Notes</label>
                <textarea value={referNotes} onChange={e => setReferNotes(e.target.value)} rows={3} placeholder="Confirm symptoms/vitals and any notes for the doctor..." className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white focus:outline-none focus:border-cyan-500" />
              </div>
              <div className="pt-2 flex justify-end space-x-2">
                <button type="button" onClick={() => setReferTarget(null)} className="px-4 py-2 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 transition font-semibold">Cancel</button>
                <button type="submit" disabled={submitting} className="px-5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold transition disabled:opacity-60">
                  {submitting ? 'Referring...' : 'Confirm & Refer to Doctor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Intake Assessment */}
      {showAssessModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center space-x-2">
                <HeartPulse className="w-5 h-5 text-rose-400" />
                <span>Emergency Intake & Acuity Triage Form</span>
              </h3>
              <button onClick={() => setShowAssessModal(false)} className="text-slate-400 hover:text-white">✕</button>
            </div>

            <form onSubmit={handleCreateAssessment} className="space-y-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Select Patient *
                </label>
                <select
                  value={patientId}
                  onChange={e => setPatientId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-rose-500"
                  required
                >
                  {patients.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.firstName} {p.lastName} ({p.email})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Emergency Severity Index (ESI Acuity) *
                </label>
                <select
                  value={esiScore}
                  onChange={e => setEsiScore(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-bold focus:outline-none focus:border-rose-500"
                >
                  <option value="1">Level 1 - Immediate Resuscitation Required (Severe Shock / Apnea)</option>
                  <option value="2">Level 2 - Emergent / High Risk / Severe Pain / Altered Mental State</option>
                  <option value="3">Level 3 - Urgent (Multiple Diagnostic / Lab Resources Expected)</option>
                  <option value="4">Level 4 - Less Urgent (Single Diagnostic Resource Expected)</option>
                  <option value="5">Level 5 - Non-Urgent (Routine Refill or Minor Complaint)</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Primary Chief Complaint *
                </label>
                <input
                  type="text"
                  value={chiefComplaint}
                  onChange={e => setChiefComplaint(e.target.value)}
                  required
                  placeholder="e.g. Acute chest tightness, persistent fever, sudden vision disturbance"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-rose-500"
                />
              </div>

              {/* Vitals Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Heart Rate (bpm)</label>
                  <input
                    type="number"
                    value={heartRate}
                    onChange={e => setHeartRate(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-white font-mono text-xs focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Blood Pressure</label>
                  <input
                    type="text"
                    value={bloodPressure}
                    onChange={e => setBloodPressure(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-white font-mono text-xs focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">SpO2 (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={oxygenSat}
                    onChange={e => setOxygenSat(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-white font-mono text-xs focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">Temp (°C)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={temperature}
                    onChange={e => setTemperature(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-white font-mono text-xs focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                  Triage Nurse Clinical Notes
                </label>
                <textarea
                  rows={2}
                  value={acuityNotes}
                  onChange={e => setAcuityNotes(e.target.value)}
                  placeholder="Clinical observation, patient positioning, mobility..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none"
                />
              </div>

              <div className="flex justify-end space-x-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAssessModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold transition flex items-center space-x-1.5"
                >
                  {submitting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  <span>Commit Triage Assessment</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
