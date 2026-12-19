import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Cog,
  Cpu,
  Gauge,
  ScanLine,
  ShieldCheck,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';

const MAHARASHTRA_HUBS = [
  { key: 'Hingna MIDC', display: 'Hingna MIDC, Nagpur', suppliers: 86, response: '12 km · 35m' },
  { key: 'Butibori MIDC', display: 'Butibori MIDC, Nagpur', suppliers: 74, response: '28 km · 45m' },
  { key: 'MIHAN SEZ', display: 'MIHAN SEZ, Nagpur', suppliers: 42, response: '14 km · 30m' },
  { key: 'Kalmeshwar', display: 'Kalmeshwar, Nagpur', suppliers: 38, response: '24 km · 50m' },
  { key: 'Pune Chakan', display: 'Pune Chakan, MH', suppliers: 118, response: 'Overnight MH' },
  { key: 'Mumbai / Navi Mumbai', display: 'Mumbai / Navi Mumbai, MH', suppliers: 104, response: 'Next-Day MH' },
] as const;

const CATEGORIES = [
  { title: 'AC & Servo Motors', meta: 'IE3-75KW · Hingna', query: 'IE3-75KW-4P Electric Motor', icon: Zap, tone: 'amber' as const },
  { title: 'Hydraulic Pumps', meta: '350-Bar · Butibori', query: 'HYD-AX350-V4 Hydraulic Pump', icon: Gauge, tone: 'cyan' as const },
  { title: 'Valves & Actuators', meta: 'REX-4WE6 · MIHAN', query: 'REX-4WE6 Control Valve', icon: SlidersHorizontal, tone: 'amber' as const },
  { title: 'Gearboxes & Drives', meta: 'GBX-H420 · Chakan', query: 'GBX-H420 Planetary Gearbox', icon: Cog, tone: 'cyan' as const },
  { title: 'PLC & Automation', meta: 'Verified OEM Stock', query: 'PLC-S7 Industrial Sensor', icon: Cpu, tone: 'emerald' as const },
];

const BAY_CARDS = [
  { tag: 'BAY 01 · X-RAY READY', label: '75 kW AC Motor • Bay 01', chapter: 0, xray: true, accent: 'text-[#F97316] hover:border-[#F97316]/60' },
  { tag: 'BAY 02 · 7 PISTONS', label: '350-Bar Hydraulic Pump • Bay 02', chapter: 1, xray: true, accent: 'text-[#06B6D4] hover:border-[#06B6D4]/60' },
  { tag: 'BAY 03 · LIVE WELD & QC', label: 'Robotic QC Line • Bay 03', chapter: 2, xray: false, accent: 'text-[#22C98A] hover:border-emerald-400/60' },
];

function focusFactoryBay(chapter: number, xray: boolean) {
  window.dispatchEvent(new CustomEvent('pb-factory-control', { detail: { chapter, xray } }));
}

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { isDay } = useTheme();
  const { t } = useLanguage();
  const [selectedHubKey, setSelectedHubKey] = useState<string>(MAHARASHTRA_HUBS[0].key);

  const selectedHub = MAHARASHTRA_HUBS.find((h) => h.key === selectedHubKey) ?? MAHARASHTRA_HUBS[0];

  const handleBuyerEntry = (query?: string) => {
    const target = query ? `/buyer/agent?q=${encodeURIComponent(query)}` : '/buyer';
    if (profile?.role === 'buyer') {
      navigate(target);
      return;
    }
    navigate('/login');
  };

  const handleSupplierEntry = () => {
    if (profile?.role === 'supplier') {
      navigate('/supplier');
      return;
    }
    navigate('/register?role=supplier');
  };

  return (
    <div className={`relative min-h-screen overflow-x-hidden bg-transparent ${isDay ? 'text-[#0F172A]' : 'text-[#F8FAFC]'}`}>
      <Navbar />

      <main className="pb-ref-foreground relative z-10 transition-opacity duration-500">
        {/* HERO — TRANSPARENT OVER FIXED 3D FACTORY */}
        <section id="hero" className="relative min-h-screen flex flex-col justify-center pt-24 pb-20 px-4 sm:px-6 lg:px-8">
          <div className="hero-scrim pointer-events-none absolute inset-y-0 left-0 w-full lg:w-[58%]" />

          <div className="relative mx-auto w-full max-w-7xl">
            <div className="max-w-xl space-y-5">
              <div className="pb-pill inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold">
                <span className="font-bold text-[#F97316]">PARTBRIDGE AI</span>
                <span className="h-3 w-px bg-current opacity-20" />
                <span className="text-[#06B6D4]">{t('hero.eyebrowTag', 'NAGPUR, MAHARASHTRA')}</span>
              </div>

              <h1 className="font-display text-4xl sm:text-5xl lg:text-[4rem] font-extrabold tracking-tight leading-[1.04] uppercase">
                <span className="block">{t('hero.line1', 'INDUSTRIAL SPARE PARTS.')}</span>
                <span className="block text-[#F97316]">{t('hero.line2', 'ZERO DOWNTIME.')}</span>
              </h1>

              <p className="text-sm sm:text-base text-slate-300">
                {t('hero.subtitle', 'AI sourcing & multilingual voice procurement across Nagpur MIDC & Maharashtra.')}
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <span className="pb-pill rounded-full px-3 py-1 text-[11px] font-semibold">{t('hero.pill1', 'Nagpur MIDC Verified')}</span>
                <span className="pb-pill rounded-full px-3 py-1 text-[11px] font-semibold text-[#06B6D4]">{t('hero.pill2', '9-Language AI Voice')}</span>
                <span className="pb-pill rounded-full px-3 py-1 text-[11px] font-semibold text-[#22C98A]">{t('hero.pill3', 'Same-Day Dispatch')}</span>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => handleBuyerEntry()}
                  className="inline-flex items-center gap-2 rounded-full bg-[#F97316] hover:bg-[#EA580C] px-6 py-3 text-sm font-bold text-white shadow-xl shadow-orange-500/25 transition cursor-pointer"
                >
                  <span>{t('hero.ctaPrimary', 'Start Sourcing')}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => focusFactoryBay(0, true)}
                  className="pb-pill inline-flex items-center gap-2 rounded-full border-cyan-500/40 bg-cyan-500/12 hover:bg-cyan-500/22 px-5 py-3 text-sm font-semibold text-[#06B6D4] transition cursor-pointer"
                >
                  <ScanLine className="w-4 h-4" />
                  <span>{t('hero.ctaSecondary', 'Inspect 3D Bay')}</span>
                </button>
              </div>
            </div>

            {/* 3 Quick-Jump 3D Factory Bay Cards */}
            <div id="bay-strip" className="mt-14 grid grid-cols-1 md:grid-cols-3 gap-3 max-w-4xl">
              {BAY_CARDS.map((bay, idx) => (
                <button
                  key={bay.tag}
                  type="button"
                  onClick={() => focusFactoryBay(bay.chapter, bay.xray)}
                  className={`glass-card rounded-2xl p-3.5 text-left flex items-center justify-between gap-3 cursor-pointer ${bay.accent}`}
                >
                  <div>
                    <p className="font-mono-tech text-[10px] font-bold">{t(`bay.${idx + 1}.tag`, bay.tag)}</p>
                    <p className={`text-xs sm:text-sm font-bold mt-0.5 ${isDay ? 'text-slate-900' : 'text-white'}`}>{t(`bay.${idx + 1}.label`, bay.label)}</p>
                  </div>
                  <ArrowUpRight className="w-4 h-4 shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* 4 UNIFORM KEY METRICS */}
        <section id="how-it-works" className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="glass-card rounded-2xl p-6">
              <p className="font-mono-tech text-3xl sm:text-4xl font-bold text-[#F97316]">240+</p>
              <p className="mt-1.5 text-xs sm:text-sm font-medium text-slate-300">{t('kpi.1.label', 'Verified Maharashtra Suppliers')}</p>
            </div>
            <div className="glass-card rounded-2xl p-6">
              <p className="font-mono-tech text-3xl sm:text-4xl font-bold text-[#06B6D4]">&lt; 4 min</p>
              <p className="mt-1.5 text-xs sm:text-sm font-medium text-slate-300">{t('kpi.2.label', 'Avg. Voice Quote Time')}</p>
            </div>
            <div className="glass-card rounded-2xl p-6">
              <p className="font-mono-tech text-3xl sm:text-4xl font-bold">9</p>
              <p className="mt-1.5 text-xs sm:text-sm font-medium text-slate-300">{t('kpi.3.label', 'Indian Languages Supported')}</p>
            </div>
            <div className="glass-card rounded-2xl p-6">
              <p className="font-mono-tech text-3xl sm:text-4xl font-bold text-[#22C98A]">Nagpur</p>
              <p className="mt-1.5 text-xs sm:text-sm font-medium text-slate-300">{t('kpi.4.label', 'Hingna & Butibori MIDC Hub')}</p>
            </div>
          </div>
        </section>

        {/* 5-COLUMN INDUSTRIAL CATEGORIES */}
        <section id="categories" className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="mb-6 flex items-center justify-between gap-3">
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold">{t('cat.heading', 'Industrial Categories')}</h2>
            <span className="font-mono-tech text-[11px] text-[#06B6D4]">{t('cat.hint', 'CLICK TO SOURCE')}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {CATEGORIES.map((cat, idx) => {
              const Icon = cat.icon;
              const catKeys = ['cat.motors', 'cat.pumps', 'cat.valves', 'cat.gears', 'cat.plc'];
              const iconBg =
                cat.tone === 'amber'
                  ? 'bg-[#F97316]/15 text-[#F97316]'
                  : cat.tone === 'cyan'
                    ? 'bg-cyan-500/15 text-[#06B6D4]'
                    : 'bg-emerald-500/15 text-[#22C98A]';
              return (
                <button
                  key={cat.title}
                  type="button"
                  onClick={() => handleBuyerEntry(cat.query)}
                  className="glass-card rounded-2xl p-5 text-left hover:-translate-y-1 hover:border-[#F97316]/50 cursor-pointer space-y-3"
                >
                  <div className={`inline-flex rounded-xl p-2.5 ${iconBg}`}>
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="font-display text-sm font-bold">{t(catKeys[idx], cat.title)}</h3>
                  <p className="font-mono-tech text-[11px] text-[#06B6D4]">{cat.meta}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* BUYER VS SUPPLIER ROLES */}
        <section id="buyer-supplier" className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="glass-card rounded-3xl p-6 sm:p-7 flex flex-col justify-between gap-5">
              <div className="space-y-3">
                <span className="inline-flex items-center rounded-full bg-[#F97316]/15 border border-[#F97316]/30 px-3 py-1 font-mono-tech text-[10px] font-bold text-[#F97316]">
                  {t('roles.buyerBadge', 'BUYER WORKSPACE')}
                </span>
                <h3 className="font-display text-2xl font-bold">{t('roles.buyerTitle', 'For Plant & Fleet Buyers')}</h3>
                <ul className="space-y-2 text-xs sm:text-sm text-slate-300">
                  <li className="flex items-center gap-2"><Check className="w-4 h-4 text-[#F97316]" />{t('roles.buyerF1', 'OEM search & photo inspection')}</li>
                  <li className="flex items-center gap-2"><Check className="w-4 h-4 text-[#F97316]" />{t('roles.buyerF2', 'Authorized AI supplier calling workflow')}</li>
                  <li className="flex items-center gap-2"><Check className="w-4 h-4 text-[#F97316]" />{t('roles.buyerF3', 'Side-by-side quote comparison')}</li>
                </ul>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => handleBuyerEntry()}
                  className="inline-flex items-center gap-2 rounded-full bg-[#F97316] hover:bg-[#EA580C] px-5 py-2.5 text-xs font-bold text-white transition cursor-pointer"
                >
                  <span>{t('roles.buyerCta', 'Buyer Console')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="glass-card rounded-3xl p-6 sm:p-7 flex flex-col justify-between gap-5">
              <div className="space-y-3">
                <span className="inline-flex items-center rounded-full bg-[#06B6D4]/15 border border-[#06B6D4]/30 px-3 py-1 font-mono-tech text-[10px] font-bold text-[#06B6D4]">
                  {t('roles.supplierBadge', 'SUPPLIER WORKSPACE')}
                </span>
                <h3 className="font-display text-2xl font-bold">{t('roles.supplierTitle', 'For Industrial Suppliers')}</h3>
                <ul className="space-y-2 text-xs sm:text-sm text-slate-300">
                  <li className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-[#06B6D4]" />{t('roles.supplierF1', 'Private rack inventory & catalogue sync')}</li>
                  <li className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-[#06B6D4]" />{t('roles.supplierF2', 'Explicit opt-in AI voice consent controls')}</li>
                  <li className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-[#06B6D4]" />{t('roles.supplierF3', 'Direct RFQ & order acceptance')}</li>
                </ul>
              </div>
              <div>
                <button
                  type="button"
                  onClick={handleSupplierEntry}
                  className="inline-flex items-center gap-2 rounded-full bg-[#06B6D4] hover:bg-cyan-400 px-5 py-2.5 text-xs font-bold text-slate-950 transition cursor-pointer"
                >
                  <span>{t('roles.supplierCta', 'Supplier Console')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* LIVE NAGPUR & MAHARASHTRA HUB RADAR */}
        <section id="live-network" className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="glass-card rounded-3xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-cyan-500/20 bg-[#060A14]/90 p-4">
                <svg viewBox="0 0 320 220" className="w-full h-52" fill="none" role="img" aria-label="Maharashtra industrial hub map">
                  <path d="M0 55 H320 M0 110 H320 M0 165 H320 M80 0 V220 M160 0 V220 M240 0 V220" stroke="rgba(6,182,212,0.08)" />
                  <path d="M168 106 Q128 98 92 124" stroke="#06B6D4" strokeWidth="1.5" strokeDasharray="4 4" strokeOpacity="0.75" />
                  <path d="M168 106 Q196 140 228 164" stroke="#F97316" strokeWidth="1.5" strokeDasharray="4 4" strokeOpacity="0.8" />
                  <path d="M168 106 Q114 78 66 86" stroke="#22C98A" strokeWidth="1.5" strokeDasharray="4 4" strokeOpacity="0.75" />
                  <path d="M92 124 Q64 134 44 148" stroke="#06B6D4" strokeWidth="1.5" strokeDasharray="4 4" strokeOpacity="0.7" />
                  <g onClick={() => setSelectedHubKey('Hingna MIDC')} className="cursor-pointer"><circle cx="168" cy="106" r="7" fill="#F97316" /><text x="178" y="102" fill="#F8FAFC" fontSize="9" fontFamily="JetBrains Mono">Nagpur • Hingna</text></g>
                  <g onClick={() => setSelectedHubKey('Butibori MIDC')} className="cursor-pointer"><circle cx="228" cy="164" r="6" fill="#06B6D4" /><text x="174" y="182" fill="#94A3B8" fontSize="9" fontFamily="JetBrains Mono">Butibori MIDC</text></g>
                  <g onClick={() => setSelectedHubKey('MIHAN SEZ')} className="cursor-pointer"><circle cx="212" cy="128" r="5" fill="#22C98A" /><text x="220" y="131" fill="#94A3B8" fontSize="9" fontFamily="JetBrains Mono">MIHAN SEZ</text></g>
                  <g onClick={() => setSelectedHubKey('Kalmeshwar')} className="cursor-pointer"><circle cx="136" cy="70" r="5" fill="#06B6D4" /><text x="145" y="73" fill="#94A3B8" fontSize="9" fontFamily="JetBrains Mono">Kalmeshwar</text></g>
                  <g onClick={() => setSelectedHubKey('Pune Chakan')} className="cursor-pointer"><circle cx="92" cy="124" r="5" fill="#F97316" /><text x="64" y="142" fill="#94A3B8" fontSize="9" fontFamily="JetBrains Mono">Pune Chakan</text></g>
                  <g onClick={() => setSelectedHubKey('Mumbai / Navi Mumbai')} className="cursor-pointer"><circle cx="44" cy="148" r="5" fill="#06B6D4" /><text x="12" y="168" fill="#94A3B8" fontSize="9" fontFamily="JetBrains Mono">Mumbai MH</text></g>
                </svg>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div>
                <span className="font-mono-tech text-[11px] font-bold tracking-widest text-[#06B6D4] uppercase">
                  {t('radar.eyebrow', 'MAHARASHTRA CORRIDOR')}
                </span>
                <h2 className="font-display text-2xl sm:text-3xl font-extrabold mt-1">
                  {t('radar.heading', 'Regional Supplier Hubs')}
                </h2>
              </div>

              <div className="flex flex-wrap gap-2">
                {MAHARASHTRA_HUBS.map((hub) => {
                  const active = hub.key === selectedHub.key;
                  return (
                    <button
                      key={hub.key}
                      type="button"
                      onClick={() => setSelectedHubKey(hub.key)}
                      className={`rounded-full px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                        active
                          ? 'bg-[#F97316] text-white shadow-lg shadow-orange-500/25'
                          : 'pb-pill text-slate-300 hover:border-[#F97316]/50'
                      }`}
                    >
                      {hub.key}
                    </button>
                  );
                })}
              </div>

              <div className="pb-subcard grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-2xl p-4">
                <div>
                  <p className="font-mono-tech text-[10px] text-slate-400 uppercase">Selected Hub</p>
                  <p className="mt-1 font-display text-sm sm:text-base font-bold">{selectedHub.display}</p>
                </div>
                <div>
                  <p className="font-mono-tech text-[10px] text-slate-400 uppercase">Active Suppliers</p>
                  <p className="mt-1 font-mono-tech text-sm sm:text-base font-bold text-[#06B6D4]">{selectedHub.suppliers}</p>
                </div>
                <div>
                  <p className="font-mono-tech text-[10px] text-slate-400 uppercase">Distance / ETA</p>
                  <p className="mt-1 font-mono-tech text-sm sm:text-base font-bold text-[#22C98A]">{selectedHub.response}</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* CLEAN 3-COLUMN GLASS FOOTER */}
        <footer className="mx-auto max-w-7xl px-4 pt-4 pb-24 sm:px-6 lg:px-8">
          <div className="glass-card rounded-3xl p-6 sm:p-7 grid grid-cols-1 md:grid-cols-3 gap-6 text-xs">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#F97316] text-white">
                  <Cpu className="w-3.5 h-3.5" />
                </div>
                <span className="font-display text-base font-extrabold">
                  PARTBRIDGE <span className="text-[#F97316]">AI</span>
                </span>
              </div>
              <p className="text-slate-400">Nagpur, Maharashtra, India • Hingna &amp; Butibori MIDC</p>
            </div>

            <div className="space-y-1.5">
              <p className="font-bold uppercase tracking-wider text-[#F97316]">Platform</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-400">
                <Link to="/login" className="hover:text-[#F97316]">Sign In</Link>
                <Link to="/register?role=buyer" className="hover:text-[#F97316]">Buyer Account</Link>
                <Link to="/register?role=supplier" className="hover:text-[#06B6D4]">Supplier Account</Link>
              </div>
            </div>

            <div className="flex flex-wrap items-center md:justify-end gap-2">
              <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 font-mono-tech text-[10px] text-[#06B6D4]">
                NAGPUR, MAHARASHTRA
              </span>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono-tech text-[10px] text-[#22C98A]">
                MIDC CORRIDORS
              </span>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
};
