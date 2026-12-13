import React, { useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  Ban,
  Activity,
  KeyRound,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  UserX,
  Eye,
  Info,
} from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { StatsCard } from '../components/StatsCard';
import { GlassCard } from '../components/GlassCard';
import { SecurityGatewayVisual } from '../components/SecurityGatewayVisual';
import { Modal } from '../components/Modal';
import { useApp } from '../context/AppContext';
import { SecurityEvent, SupplierAgentProfile } from '../types';

export const SecurityDashboard: React.FC = () => {
  const {
    user,
    supplierAgents,
    securityEvents,
    updateAgentSecurityStatus,
    reviewSecurityEvent,
  } = useApp();

  const [confirmAction, setConfirmAction] = useState<{
    agent: SupplierAgentProfile;
    targetStatus: SupplierAgentProfile['status'];
    label: string;
  } | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<SecurityEvent | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const authenticatedCount = supplierAgents.filter((a) => a.status === 'online').length + 1;
  const blockedCount = securityEvents.filter((e) => e.actionTaken === 'Blocked').length;
  const suspiciousCount = securityEvents.filter(
    (e) => e.riskLevel === 'Medium' || e.riskLevel === 'High'
  ).length;
  const unauthorizedCount = securityEvents.filter((e) => e.riskLevel === 'Critical').length;

  const executeAgentAction = () => {
    if (!confirmAction) return;
    updateAgentSecurityStatus(
      confirmAction.agent.agentId,
      confirmAction.targetStatus,
      `Security operator executed ${confirmAction.label} in demo command center.`
    );
    notify(
      `${confirmAction.agent.agentId} status changed to ${confirmAction.targetStatus.toUpperCase()} (Demo).`
    );
    setConfirmAction(null);
  };

  return (
    <DashboardLayout
      forcedRole={user?.role === 'supplier' ? 'supplier' : 'buyer'}
      title="Agent Security Command Center"
    >
      {toast && (
        <div className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-4 py-3 text-xs font-medium text-[#22C98A] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-widest text-[#22C98A]">
            ZERO-TRUST AGENT GATEWAY TELEMETRY
          </span>
          <h2 className="text-2xl sm:text-3xl font-bold font-display text-[#F5F7FF] mt-0.5">
            AGENT SECURITY COMMAND CENTER
          </h2>
        </div>
        <span className="rounded-full border border-[#22C98A]/40 bg-[#22C98A]/10 px-3.5 py-1.5 text-xs font-mono-tech text-[#22C98A] self-start">
          GATEWAY POLICY: STRICT ISOLATION (DEMO)
        </span>
      </div>

      {/* Security Disclaimer */}
      <GlassCard glowColor="amber" className="p-4 flex items-start gap-3 text-xs text-[#9AA9C2]">
        <Info className="w-4 h-4 text-[#FFB547] shrink-0 mt-0.5" />
        <span>
          <strong className="text-[#FFB547]">Frontend Simulation Notice:</strong> Controls below
          (Suspend, Revoke, Restore, Review) operate in local demo state to illustrate gateway
          governance workflows and do not provide standalone backend security enforcement.
        </span>
      </GlassCard>

      {/* 5 Security Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatsCard
          label="Authenticated Agents"
          value={authenticatedCount}
          icon={KeyRound}
          accent="emerald"
        />
        <StatsCard
          label="Requests Inspected"
          value={securityEvents.length + 142}
          icon={Activity}
          accent="cyan"
        />
        <StatsCard label="Blocked Requests" value={blockedCount} icon={Ban} accent="danger" />
        <StatsCard
          label="Suspicious Activity"
          value={suspiciousCount}
          icon={AlertTriangle}
          accent="amber"
        />
        <StatsCard
          label="Unauthorized Attempts"
          value={unauthorizedCount}
          icon={ShieldAlert}
          accent="danger"
        />
      </div>

      {/* Live Network Diagram */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold font-display text-[#F5F7FF]">
            Live Agent Communication Gateway Mesh
          </h3>
          <span className="text-[11px] font-mono-tech text-[#9AA9C2]">
            Green: Allowed • Orange: Suspicious • Red: Blocked
          </span>
        </div>
        <SecurityGatewayVisual highlightMode="normal" />
      </div>

      {/* Agent Access Governance Controls */}
      <GlassCard className="p-5">
        <h3 className="text-base font-bold font-display text-[#F5F7FF] mb-4">
          Registered Agent Access Controls (Demo State)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {supplierAgents.slice(0, 6).map((agent) => {
            const isBlocked = agent.status === 'suspended' || agent.status === 'revoked';
            return (
              <div
                key={agent.agentId}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                  isBlocked
                    ? 'border-[#FF5368]/35 bg-[#FF5368]/5'
                    : 'border-white/10 bg-[#0C1324]/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono-tech text-[11px] text-[#00D5FF]">
                      {agent.agentId}
                    </span>
                    <p className="text-sm font-semibold text-[#F5F7FF]">{agent.agentName}</p>
                    <p className="text-[11px] text-[#9AA9C2]">{agent.companyName}</p>
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-mono-tech uppercase ${
                      agent.status === 'online'
                        ? 'border-[#22C98A]/40 bg-[#22C98A]/10 text-[#22C98A]'
                        : agent.status === 'busy'
                        ? 'border-[#FFB547]/40 bg-[#FFB547]/10 text-[#FFB547]'
                        : 'border-[#FF5368]/40 bg-[#FF5368]/10 text-[#FF5368]'
                    }`}
                  >
                    {agent.status}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {!isBlocked ? (
                    <>
                      <button
                        onClick={() =>
                          setConfirmAction({
                            agent,
                            targetStatus: 'suspended',
                            label: 'Suspend Agent',
                          })
                        }
                        className="rounded-lg border border-[#FFB547]/40 bg-[#FFB547]/10 px-2.5 py-1 text-[11px] font-medium text-[#FFB547] hover:bg-[#FFB547]/20 cursor-pointer"
                      >
                        Suspend agent
                      </button>
                      <button
                        onClick={() =>
                          setConfirmAction({
                            agent,
                            targetStatus: 'revoked',
                            label: 'Revoke Access',
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-[#FF5368]/40 bg-[#FF5368]/10 px-2.5 py-1 text-[11px] font-medium text-[#FF5368] hover:bg-[#FF5368]/20 cursor-pointer"
                      >
                        <UserX className="w-3 h-3" />
                        Revoke access
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() =>
                        setConfirmAction({
                          agent,
                          targetStatus: 'online',
                          label: 'Restore Agent',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[#22C98A]/40 bg-[#22C98A]/15 px-3 py-1 text-[11px] font-semibold text-[#22C98A] hover:bg-[#22C98A]/25 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restore agent
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </GlassCard>

      {/* Security Event Table */}
      <GlassCard className="p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-bold font-display text-[#F5F7FF] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#22C98A]" />
            Security Audit Log
          </h3>
          <span className="text-[11px] font-mono-tech text-[#9AA9C2]">
            {securityEvents.length} recorded demo events
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-[11px] font-mono-tech uppercase text-[#9AA9C2]">
                <th className="py-3 pr-3">Timestamp</th>
                <th className="py-3 pr-3">Agent ID</th>
                <th className="py-3 pr-3">Event Type</th>
                <th className="py-3 pr-3">Risk Level</th>
                <th className="py-3 pr-3">Action Taken</th>
                <th className="py-3 pr-3">Status</th>
                <th className="py-3 text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {securityEvents.map((ev) => (
                <tr key={ev.id} className="hover:bg-white/[0.03]">
                  <td className="py-3 pr-3 font-mono-tech text-[#9AA9C2] whitespace-nowrap">
                    {ev.timestamp}
                  </td>
                  <td className="py-3 pr-3 font-mono-tech text-[#00D5FF]">{ev.agentId}</td>
                  <td className="py-3 pr-3 text-[#F5F7FF]">{ev.eventType}</td>
                  <td className="py-3 pr-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        ev.riskLevel === 'Critical' || ev.riskLevel === 'High'
                          ? 'bg-[#FF5368]/15 text-[#FF5368]'
                          : ev.riskLevel === 'Medium'
                          ? 'bg-[#FFB547]/15 text-[#FFB547]'
                          : 'bg-[#22C98A]/15 text-[#22C98A]'
                      }`}
                    >
                      {ev.riskLevel}
                    </span>
                  </td>
                  <td className="py-3 pr-3 font-medium text-[#F5F7FF]">{ev.actionTaken}</td>
                  <td className="py-3 pr-3">
                    <span className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-[#9AA9C2]">
                      {ev.status}
                    </span>
                  </td>
                  <td className="py-3 text-right">
                    <button
                      onClick={() => setSelectedEvent(ev)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-[#F5F7FF] hover:bg-white/10 cursor-pointer"
                    >
                      <Eye className="w-3 h-3" />
                      Review event
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </GlassCard>

      {/* Confirmation Dialog for Agent Status Changes */}
      <Modal
        isOpen={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        title={`Confirm ${confirmAction?.label || ''}`}
        subtitle={`Target Agent: ${confirmAction?.agent.agentId} (${confirmAction?.agent.agentName})`}
      >
        <div className="space-y-4 text-xs">
          <p className="text-[#9AA9C2] leading-relaxed">
            Are you sure you want to execute <strong className="text-[#F5F7FF]">{confirmAction?.label}</strong>{' '}
            for <span className="font-mono-tech text-[#00D5FF]">{confirmAction?.agent.agentId}</span>?
            This will update the simulated gateway status and record a security audit entry.
          </p>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setConfirmAction(null)}
              className="rounded-xl border border-white/15 px-4 py-2 text-[#9AA9C2] cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={executeAgentAction}
              className={`rounded-xl px-4 py-2 font-semibold text-white cursor-pointer ${
                confirmAction?.targetStatus === 'online' ? 'bg-[#22C98A]' : 'bg-[#FF5368]'
              }`}
            >
              Confirm {confirmAction?.label}
            </button>
          </div>
        </div>
      </Modal>

      {/* Review Event Modal */}
      <Modal
        isOpen={Boolean(selectedEvent)}
        onClose={() => setSelectedEvent(null)}
        title={`Security Event ${selectedEvent?.id || ''}`}
        subtitle={`${selectedEvent?.agentId} • ${selectedEvent?.timestamp}`}
      >
        {selectedEvent && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-white/10 bg-[#070B16] p-4 space-y-2">
              <p className="font-semibold text-[#F5F7FF]">{selectedEvent.eventType}</p>
              <p className="text-[#9AA9C2]">{selectedEvent.details}</p>
              <div className="pt-2 flex gap-4 text-[11px]">
                <span>Risk: {selectedEvent.riskLevel}</span>
                <span>Action: {selectedEvent.actionTaken}</span>
                <span>Status: {selectedEvent.status}</span>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  reviewSecurityEvent(selectedEvent.id, 'Resolved');
                  notify(`Marked ${selectedEvent.id} as Resolved.`);
                  setSelectedEvent(null);
                }}
                className="rounded-xl bg-[#22C98A] px-4 py-2 font-semibold text-white cursor-pointer"
              >
                Mark Resolved
              </button>
            </div>
          </div>
        )}
      </Modal>
    </DashboardLayout>
  );
};
