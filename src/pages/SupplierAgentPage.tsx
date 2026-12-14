import React, { useState } from 'react';
import {
  Bot,
  ShieldCheck,
  CheckCircle2,
  Lock,
  Save,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { AgentChat } from '../components/AgentChat';
import { GlassCard } from '../components/GlassCard';
import { AgentOrb } from '../components/AgentOrb';
import { useApp } from '../context/AppContext';
import { SupplierAgentConfig } from '../types';

const AVATAR_OPTIONS: {
  id: SupplierAgentConfig['avatarStyle'];
  label: string;
  accent: 'blue' | 'emerald' | 'violet';
}[] = [
  { id: 'cyan-core', label: 'Cyan Core', accent: 'blue' },
  { id: 'emerald-shield', label: 'Emerald Shield', accent: 'emerald' },
  { id: 'violet-neural', label: 'Violet Neural', accent: 'violet' },
  { id: 'amber-forge', label: 'Forge Precision', accent: 'blue' },
];

const LANGUAGES = ['English', 'Hindi', 'Tamil', 'Telugu', 'Marathi', 'German'];
const CHANNELS = ['PartBridge Agent Bus', 'Authenticated Webhook', 'Escalation Email Digest'];

export const SupplierAgentPage: React.FC = () => {
  const { agentConfig, saveAgentConfig } = useApp();
  const [draft, setDraft] = useState<SupplierAgentConfig>(agentConfig);
  const [savedBanner, setSavedBanner] = useState(false);

  const toggleLanguage = (lang: string) => {
    setDraft((prev) => ({
      ...prev,
      supportedLanguages: prev.supportedLanguages.includes(lang)
        ? prev.supportedLanguages.filter((l) => l !== lang)
        : [...prev.supportedLanguages, lang],
    }));
  };

  const toggleChannel = (ch: string) => {
    setDraft((prev) => ({
      ...prev,
      channels: prev.channels.includes(ch)
        ? prev.channels.filter((c) => c !== ch)
        : [...prev.channels, ch],
    }));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveAgentConfig(draft);
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 3200);
  };

  const selectedAvatarAccent =
    AVATAR_OPTIONS.find((a) => a.id === draft.avatarStyle)?.accent || 'emerald';

  const guardItems: {
    key: keyof SupplierAgentConfig['guardrails'];
    label: string;
    desc: string;
  }[] = [
    {
      key: 'inventoryOnly',
      label: 'Answer stock enquiries using supplier-specific inventory only',
      desc: 'Restricts responses strictly to your uploaded catalogue records.',
    },
    {
      key: 'neverInventStock',
      label: 'Never invent stock quantities or unverified part matches',
      desc: 'If part numbers or tolerances are uncertain, the agent refuses to guess.',
    },
    {
      key: 'protectConfidentialData',
      label: 'Never disclose confidential supplier purchase costs or margins',
      desc: 'Strips internal procurement cost fields before payload assembly.',
    },
    {
      key: 'isolatedTenantScope',
      label: 'Never access another supplier’s inventory',
      desc: 'Enforces strict tenant isolation inside the Security Gateway.',
    },
    {
      key: 'escalateCompatibility',
      label: 'Escalate uncertain compatibility & special pricing requests',
      desc: 'Routes custom discounts and cross-brand substitutions to a human.',
    },
    {
      key: 'humanApprovalForOrders',
      label: 'Require human approval before sensitive order commitments',
      desc: 'Agent can never accept unauthorized purchase orders automatically.',
    },
  ];

  return (
    <DashboardLayout forcedRole="supplier" title="Supplier AI Agent Configuration">
      {savedBanner && (
        <div className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-4 py-3 text-xs font-medium text-[#22C98A] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Agent configuration saved locally in demo workspace state.</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#B197FF]">
            Agent Governance & Persona Studio
          </span>
          <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">
            Configure Your Dedicated AI Representative
          </h2>
        </div>
      </div>

      <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Form */}
        <div className="lg:col-span-7 space-y-6">
          <GlassCard glowColor="violet" className="p-6 space-y-4">
            <h3 className="text-base font-bold font-display text-[#F5F7FF] flex items-center gap-2">
              <Bot className="w-4 h-4 text-[#B197FF]" />
              Identity & Operational Controls
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">Agent Name</label>
                <input
                  type="text"
                  required
                  value={draft.agentName}
                  onChange={(e) => setDraft({ ...draft, agentName: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                  Agent Avatar Style
                </label>
                <select
                  value={draft.avatarStyle}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      avatarStyle: e.target.value as SupplierAgentConfig['avatarStyle'],
                    })
                  }
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                >
                  {AVATAR_OPTIONS.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                  Business Identity
                </label>
                <input
                  type="text"
                  value={draft.businessIdentity}
                  onChange={(e) => setDraft({ ...draft, businessIdentity: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                  Working Hours
                </label>
                <input
                  type="text"
                  value={draft.workingHours}
                  onChange={(e) => setDraft({ ...draft, workingHours: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2 text-xs text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                  Approved Pricing Rule
                </label>
                <select
                  value={draft.pricingRule}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      pricingRule: e.target.value as SupplierAgentConfig['pricingRule'],
                    })
                  }
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2 text-xs text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                >
                  <option value="Fixed Catalogue Only">Fixed Catalogue Only</option>
                  <option value="Volume Tier (±5%)">Volume Tier (±5%)</option>
                  <option value="Strict Escalation for Discounts">
                    Strict Escalation for Discounts
                  </option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                  Response Style
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      'Concise & Technical',
                      'Formal Enterprise',
                      'Consultative Engineering',
                    ] as const
                  ).map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => setDraft({ ...draft, responseStyle: style })}
                      className={`rounded-xl border px-3 py-2 text-xs font-medium transition-all cursor-pointer ${
                        draft.responseStyle === style
                          ? 'border-[#00D5FF] bg-[#00D5FF]/15 text-[#F5F7FF]'
                          : 'border-white/10 bg-[#0C1324] text-[#9AA9C2]'
                      }`}
                    >
                      {style}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Supported Languages */}
            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-2">
                Supported Languages
              </label>
              <div className="flex flex-wrap gap-2">
                {LANGUAGES.map((lang) => {
                  const active = draft.supportedLanguages.includes(lang);
                  return (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => toggleLanguage(lang)}
                      className={`rounded-lg border px-3 py-1.5 text-xs transition-colors cursor-pointer ${
                        active
                          ? 'border-[#397BFF] bg-[#397BFF]/20 text-[#F5F7FF]'
                          : 'border-white/10 bg-[#0C1324] text-[#9AA9C2]'
                      }`}
                    >
                      {lang}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Communication Channels */}
            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-2">
                Communication Channels
              </label>
              <div className="flex flex-wrap gap-2">
                {CHANNELS.map((ch) => {
                  const active = draft.channels.includes(ch);
                  return (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => toggleChannel(ch)}
                      className={`rounded-lg border px-3 py-1.5 text-xs transition-colors cursor-pointer ${
                        active
                          ? 'border-[#22C98A] bg-[#22C98A]/15 text-[#22C98A]'
                          : 'border-white/10 bg-[#0C1324] text-[#9AA9C2]'
                      }`}
                    >
                      {ch}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Automation Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-[#0C1324] p-3.5 cursor-pointer">
                <div>
                  <span className="text-xs font-semibold text-[#F5F7FF] block">
                    Automatic Enquiry Handling
                  </span>
                  <span className="text-[11px] text-[#9AA9C2]">
                    Respond instantly to routine stock checks
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={draft.autoEnquiryHandling}
                  onChange={(e) =>
                    setDraft({ ...draft, autoEnquiryHandling: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#22C98A]"
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-[#0C1324] p-3.5 cursor-pointer">
                <div>
                  <span className="text-xs font-semibold text-[#F5F7FF] block">
                    Human Escalation Toggle
                  </span>
                  <span className="text-[11px] text-[#9AA9C2]">
                    Route uncertain / discount requests to staff
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={draft.humanEscalation}
                  onChange={(e) => setDraft({ ...draft, humanEscalation: e.target.checked })}
                  className="h-4 w-4 accent-[#FFB547]"
                />
              </label>
            </div>
          </GlassCard>

          {/* Guardrails & Policy Enforcement */}
          <GlassCard glowColor="emerald" className="p-6 space-y-4">
            <h3 className="text-base font-bold font-display text-[#F5F7FF] flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#22C98A]" />
              Mandatory Security & Accuracy Guardrails
            </h3>
            <div className="space-y-3">
              {guardItems.map((g) => (
                <label
                  key={g.key}
                  className="flex items-start justify-between gap-4 rounded-xl border border-white/10 bg-[#0C1324]/80 p-3.5 cursor-pointer hover:border-[#22C98A]/35"
                >
                  <div>
                    <p className="text-xs font-semibold text-[#F5F7FF]">{g.label}</p>
                    <p className="text-[11px] text-[#9AA9C2] mt-0.5">{g.desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.guardrails[g.key]}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        guardrails: { ...draft.guardrails, [g.key]: e.target.checked },
                      })
                    }
                    className="mt-1 h-4 w-4 accent-[#22C98A]"
                  />
                </label>
              ))}
            </div>

            <div className="pt-2">
              <button
                type="submit"
                className="glow-button inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-6 py-3 text-sm font-semibold text-white cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Save Agent Configuration
              </button>
            </div>
          </GlassCard>
        </div>

        {/* Right: Live Agent Preview Panel */}
        <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-24">
          <GlassCard glowColor="cyan" className="p-6">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs font-mono-tech uppercase tracking-wider text-[#00D5FF]">
                Live Agent Preview
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-[#22C98A]/35 bg-[#22C98A]/10 px-2.5 py-0.5 text-[10px] font-mono-tech text-[#22C98A]">
                <Sparkles className="w-3 h-3" />
                POLICY ACTIVE
              </span>
            </div>

            <div className="flex flex-col items-center text-center pb-5 border-b border-white/10">
              <AgentOrb
                status={draft.autoEnquiryHandling ? 'Online' : 'Listening'}
                accent={selectedAvatarAccent}
                size="md"
              />
              <h4 className="mt-4 text-lg font-bold font-display text-[#F5F7FF]">
                {draft.agentName}
              </h4>
              <p className="text-xs text-[#9AA9C2] mt-1">{draft.businessIdentity}</p>
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                {draft.supportedLanguages.map((l) => (
                  <span
                    key={l}
                    className="rounded-md bg-white/5 border border-white/10 px-2 py-0.5 text-[10px] text-[#9AA9C2]"
                  >
                    {l}
                  </span>
                ))}
              </div>
            </div>

            {/* Simulated Sample Response */}
            <div className="mt-5 space-y-3">
              <p className="text-[11px] font-mono-tech uppercase text-[#9AA9C2]">
                Simulated Response Preview
              </p>
              <div className="rounded-xl border border-white/10 bg-[#070B16] p-3.5 text-xs space-y-2">
                <p className="text-[#9AA9C2]">
                  <strong className="text-[#397BFF]">Incoming RFQ:</strong> &ldquo;Need 20 SKF 6205
                  bearings. Can you offer 18% bulk discount?&rdquo;
                </p>
                <div className="h-px bg-white/10" />
                <p className="text-[#F5F7FF] leading-relaxed">
                  <strong className="text-[#22C98A]">{draft.agentName}:</strong>{' '}
                  {draft.responseStyle === 'Formal Enterprise'
                    ? 'Confirmed from our local demo snapshot: 25 units of SKF-6205 are available at ₹450/unit.'
                    : draft.responseStyle === 'Consultative Engineering'
                    ? 'We have 25 units of SKF-6205 (25x52x15mm, C3) in our demo catalogue at ₹450/unit.'
                    : 'SKF-6205: 25 pcs available (demo snapshot) • ₹450/pc.'}{' '}
                  {draft.humanEscalation
                    ? 'Special discount requests require human approval—escalating this pricing query to our sales manager.'
                    : 'Pricing rule applied: ' + draft.pricingRule + '.'}
                </p>
              </div>

              <div className="rounded-xl border border-[#22C98A]/25 bg-[#22C98A]/10 p-3 flex items-start gap-2 text-[11px] text-[#22C98A]">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Active Guardrails:{' '}
                  {Object.values(draft.guardrails).filter(Boolean).length}/6 safety controls enabled.
                </span>
              </div>

              {!draft.guardrails.humanApprovalForOrders && (
                <div className="rounded-xl border border-[#FFB547]/40 bg-[#FFB547]/10 p-3 flex items-start gap-2 text-[11px] text-[#FFB547]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Warning: Human order approval is strongly recommended.</span>
                </div>
              )}
            </div>
          </GlassCard>
        </div>
      </form>
      <div className="mt-6"><AgentChat title="Supplier AI Sales Agent" /></div>
    </DashboardLayout>
  );
};
