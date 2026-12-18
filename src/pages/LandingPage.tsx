import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Bot,
  Check,
  Cog,
  Cpu,
  Disc,
  Factory,
  Gauge,
  Globe,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { Hero3DWorld } from '../components/Hero3DWorld';
import { INTRO_SESSION_KEY, IntroLoader } from '../components/IntroLoader';
import { LiveSupplierRadar } from '../components/LiveSupplierRadar';
import { SecurityGatewayVisual } from '../components/SecurityGatewayVisual';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { SITE_UI_STRINGS } from '../utils/siteTranslations';

const LazyOrbitalPartsShowcase = lazy(() =>
  import('../components/OrbitalPartsShowcase').then((m) => ({
    default: m.OrbitalPartsShowcase,
  })),
);
const LazyAgentNetwork3D = lazy(() =>
  import('../components/AgentNetwork3D').then((m) => ({
    default: m.AgentNetwork3D,
  })),
);

const CATEGORY_ICONS = [Disc, Zap, Gauge, Cog, Cpu];

const FACTORY_GALLERY = [
  {
    title: 'Automated Production Floor',
    image: '/images/step-3-facility.jpg',
    span: 'md:col-span-2',
  },
  {
    title: 'CNC Precision Machining',
    image: '/images/step-1-requirement.jpg',
    span: '',
  },
  {
    title: 'Robotic Assembly Cell',
    image: '/images/step-2-automation.jpg',
    span: '',
  },
  {
    title: 'Spare-Parts Inspection',
    image: '/images/buyer-engineer-inspection.jpg',
    span: '',
  },
  {
    title: 'Regional MIDC Warehousing',
    image: '/images/step-4-warehouse.jpg',
    span: '',
  },
];

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { language } = useLanguage();
  const { theme, isDay } = useTheme();
  const t = SITE_UI_STRINGS[language] ?? SITE_UI_STRINGS['en-IN'];

  const [introActive, setIntroActive] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(INTRO_SESSION_KEY) !== '1';
    } catch {
      return false;
    }
  });
  const [introPhase, setIntroPhase] = useState<'partbridge' | 'ai' | 'complete'>(() =>
    introActive ? 'partbridge' : 'complete',
  );
  const [scrollProgress, setScrollProgress] = useState(0);
  const [activeStage, setActiveStage] = useState(0);

  useEffect(() => {
    let ticking = false;
    const updateScroll = () => {
      ticking = false;
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const ratio = Math.max(0, Math.min(1, window.scrollY / maxScroll));
      setScrollProgress(ratio);
      setActiveStage(Math.min(6, Math.floor(ratio * 7)));
    };
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(updateScroll);
      }
    };
    updateScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  const handleCategoryClick = (item: { title: string; query: string }) => {
    const specPayload = {
      modelNumber: item.query,
      description: `${item.title} sourcing request via PARTBRIDGE AI.`,
    };
    try {
      window.sessionStorage.setItem('partbridge.buyerAiPrefill.v1', JSON.stringify(specPayload));
    } catch {
      // Ignore storage errors.
    }
    const qs = new URLSearchParams({
      q: item.query,
      desc: specPayload.description,
    }).toString();
    navigate(`/buyer/agent?${qs}`, { state: { prefillSpec: specPayload } });
  };

  const glassCardClass = isDay
    ? 'bg-white/82 border-slate-900/10 text-slate-900 shadow-lg backdrop-blur-md'
    : 'bg-slate-900/72 border-white/10 text-white shadow-xl backdrop-blur-md';

  const mutedText = isDay ? 'text-slate-600' : 'text-slate-300';
  const subtlePillClass = isDay
    ? 'border-slate-900/12 bg-white/82 text-slate-900 backdrop-blur-md'
    : 'border-white/12 bg-slate-900/72 text-slate-100 backdrop-blur-md';

  return (
    <div
      className={`relative min-h-screen overflow-x-hidden transition-colors duration-500 ${
        isDay ? 'bg-[#E2E8F0] text-[#0F172A]' : 'bg-[#080E1A] text-[#F8FAFC]'
      }`}
    >
      {/* Full-Screen Scroll-Driven 3D Industrial World + Day/Night Lighting */}
      <Hero3DWorld
        scrollProgress={scrollProgress}
        activeStage={activeStage}
        theme={theme}
        introPhase={introPhase}
      />

      {/* Cinematic 3.5s Particle Intro (Session-Aware & Immediately Skippable) */}
      <IntroLoader
        active={introActive}
        onPhaseChange={setIntroPhase}
        onComplete={() => setIntroActive(false)}
      />

      {/* Fixed Centered Floating Pill Navbar */}
      <Navbar />

      <main className="relative z-10">
        {/* ===================================================================== */}
        {/* HERO SECTION — LEFT-ALIGNED OVER OPEN 3D INDUSTRIAL WORLD              */}
        {/* ===================================================================== */}
        <section
          id="hero"
          className="relative min-h-screen flex items-center pt-28 pb-16 px-4 sm:px-6 lg:px-8"
        >
          {/* Left-edge subtle horizontal gradient scrim for readability without covering 3D scene */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-0 left-0 w-full lg:w-[68%] ${
              isDay
                ? 'bg-gradient-to-r from-[#F8FAFC]/88 via-[#E2E8F0]/55 to-transparent'
                : 'bg-gradient-to-r from-[#080E1A]/90 via-[#080E1A]/55 to-transparent'
            }`}
          />

          <div className="relative mx-auto w-full max-w-7xl">
            <div className="max-w-2xl space-y-6">
              {/* Dual-tone Eyebrow Pill */}
              <div
                className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium ${subtlePillClass}`}
              >
                <span className="font-bold text-[#F97316]">{t.hero.eyebrowBrand}</span>
                <span className="h-3 w-[1px] bg-current opacity-20" />
                <span className="text-[#06B6D4]">{t.hero.eyebrowTag}</span>
              </div>

              {/* Bold Uppercase Amber Sub-label */}
              <p className="font-display text-xs sm:text-sm font-bold uppercase tracking-[0.16em] text-[#F97316]">
                {t.hero.subLabel}
              </p>

              {/* Massive Two-Line Display Headline */}
              <h1 className="font-display font-extrabold tracking-tight leading-[1.04] text-4xl sm:text-6xl lg:text-[4.25rem]">
                <span className={isDay ? 'block text-slate-900' : 'block text-white'}>
                  {t.hero.line1}
                </span>
                <span className="block text-[#F97316]">{t.hero.line2}</span>
              </h1>

              {/* Two-Line Concise Description */}
              <p className={`text-base sm:text-lg leading-relaxed ${mutedText}`}>
                {t.hero.subtitleLine1}
                <br className="hidden sm:inline" /> {t.hero.subtitleLine2}
              </p>

              {/* Three Translucent Information Pills */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                {[
                  { title: t.hero.pill1Title, sub: t.hero.pill1Sub },
                  { title: t.hero.pill2Title, sub: t.hero.pill2Sub },
                  { title: t.hero.pill3Title, sub: t.hero.pill3Sub },
                ].map((pill) => (
                  <div
                    key={pill.title}
                    className={`rounded-2xl border px-3.5 py-2.5 text-xs ${subtlePillClass}`}
                  >
                    <p className="font-semibold">{pill.title}</p>
                    <p className={`mt-0.5 text-[11px] ${mutedText}`}>{pill.sub}</p>
                  </div>
                ))}
              </div>

              {/* Hero CTAs */}
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Link
                  to={profile?.role === 'buyer' ? '/buyer' : '/register'}
                  className="inline-flex items-center gap-2 rounded-full bg-[#F97316] hover:bg-[#EA580C] px-7 py-3.5 text-sm font-semibold text-white shadow-lg shadow-orange-500/20 transition-colors"
                >
                  <span>{t.hero.ctaPrimary}</span>
                </Link>
                <a
                  href="#orbital-showcase"
                  className={`inline-flex items-center gap-2 rounded-full border px-6 py-3.5 text-sm font-semibold transition ${subtlePillClass} hover:border-[#06B6D4]`}
                >
                  <span>{t.hero.ctaSecondary}</span>
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================== */}
        {/* SIGNATURE SECTION — INTERACTIVE ORBITAL SPARE-PARTS SHOWCASE          */}
        {/* ===================================================================== */}
        <Suspense
          fallback={
            <div
              id="orbital-showcase"
              className="min-h-[90vh] flex items-center justify-center text-xs text-slate-400"
            >
              Loading Interactive 3D Spare-Parts Showcase…
            </div>
          }
        >
          <LazyOrbitalPartsShowcase />
        </Suspense>

        {/* ===================================================================== */}
        {/* KEY METRICS BENTO SECTION (HONEST ILLUSTRATIVE PREVIEW)               */}
        {/* ===================================================================== */}
        <section id="how-it-works" className="relative z-10 py-16 sm:py-20 px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-7xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-wider ${subtlePillClass}`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[#F97316]" />
                {t.metrics.badge}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { val: t.metrics.card1Val, label: t.metrics.card1Label },
                { val: t.metrics.card2Val, label: t.metrics.card2Label },
                { val: t.metrics.card3Val, label: t.metrics.card3Label },
                { val: t.metrics.card4Val, label: t.metrics.card4Label },
              ].map((m) => (
                <div
                  key={m.label}
                  className={`rounded-3xl border p-6 transition-transform duration-200 hover:-translate-y-0.5 ${glassCardClass}`}
                >
                  <p className="font-display text-3xl sm:text-4xl font-extrabold text-[#F97316]">
                    {m.val}
                  </p>
                  <p className={`mt-2 text-xs sm:text-sm font-medium ${mutedText}`}>{m.label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ===================================================================== */}
        {/* FIVE-COLUMN INDUSTRIAL CATEGORIES GRID                                */}
        {/* ===================================================================== */}
        <section id="categories" className="relative z-10 py-16 px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-7xl space-y-8">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight">
                {t.categoriesSection.heading}
              </h2>
              <p className={`text-sm sm:text-base ${mutedText}`}>
                {t.categoriesSection.subtitle}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {t.categoriesSection.items.map((cat, idx) => {
                const Icon = CATEGORY_ICONS[idx % CATEGORY_ICONS.length];
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleCategoryClick(cat)}
                    className={`group rounded-3xl border p-5 text-left flex flex-col justify-between gap-4 transition-all duration-200 hover:-translate-y-1 hover:border-[#F97316]/60 cursor-pointer ${glassCardClass}`}
                  >
                    <div className="space-y-3">
                      <div className="inline-flex rounded-2xl border border-[#F97316]/25 bg-[#F97316]/12 p-3 text-[#F97316]">
                        <Icon className="h-5 w-5" />
                      </div>
                      <h3 className="font-display text-base font-bold leading-snug">{cat.title}</h3>
                      <p className={`text-xs leading-relaxed ${mutedText}`}>{cat.subtitle}</p>
                    </div>
                    <span className="text-xs font-semibold text-[#06B6D4] group-hover:text-[#F97316] transition-colors">
                      {t.categoriesSection.actionHint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* ===================================================================== */}
        {/* FACTORY ENVIRONMENTS GALLERY & ROLE-ISOLATED AI GATEWAY               */}
        {/* ===================================================================== */}
        <section id="factory-story" className="relative z-10 py-16 px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-7xl space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight">
                {t.factorySection.heading}
              </h2>
              <p className={`text-sm sm:text-base ${mutedText}`}>
                {t.factorySection.subtitle}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {FACTORY_GALLERY.map((item) => (
                <motion.figure
                  key={item.title}
                  initial={{ opacity: 0, y: 12 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.4 }}
                  className={`rounded-3xl border overflow-hidden flex flex-col ${glassCardClass} ${item.span}`}
                >
                  <div className="h-56 sm:h-64 w-full overflow-hidden">
                    <img
                      src={item.image}
                      alt={item.title}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-700 hover:scale-[1.03]"
                    />
                  </div>
                  <figcaption className="px-4 py-3 text-xs font-semibold">
                    {item.title}
                  </figcaption>
                </motion.figure>
              ))}
            </div>

            <div className={`rounded-3xl border p-5 sm:p-8 grid grid-cols-1 lg:grid-cols-2 gap-6 items-center ${glassCardClass}`}>
              <div className="space-y-4">
                <SecurityGatewayVisual />
              </div>
              <div className="rounded-2xl border border-white/10 overflow-hidden bg-slate-950/80">
                <Suspense
                  fallback={
                    <div className="h-72 flex items-center justify-center text-xs text-slate-400">
                      Loading Agent Network…
                    </div>
                  }
                >
                  <LazyAgentNetwork3D className="h-72 sm:h-80" workflowStage="showcase" />
                </Suspense>
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================== */}
        {/* BUYER VS SUPPLIER SECTION                                             */}
        {/* ===================================================================== */}
        <section id="buyer-supplier" className="relative z-10 py-16 px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-7xl space-y-8">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight">
                {t.rolesSection.heading}
              </h2>
              <p className={`text-sm sm:text-base ${mutedText}`}>
                {t.rolesSection.subtitle}
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Left: Industrial Buyers */}
              <div className={`rounded-3xl border p-7 sm:p-8 flex flex-col justify-between gap-6 ${glassCardClass}`}>
                <div className="space-y-4">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F97316]/15 border border-[#F97316]/30 px-3 py-1 text-[11px] font-bold tracking-wider text-[#F97316]">
                    <Bot className="h-3.5 w-3.5" />
                    {t.rolesSection.buyerBadge}
                  </span>
                  <h3 className="font-display text-2xl font-bold">{t.rolesSection.buyerTitle}</h3>
                  <ul className="space-y-3 text-sm">
                    {t.rolesSection.buyerFeatures.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5">
                        <span className="mt-0.5 rounded-full bg-[#F97316]/20 p-1 text-[#F97316] shrink-0">
                          <Check className="h-3.5 w-3.5" />
                        </span>
                        <span className={mutedText}>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <Link
                    to={profile?.role === 'buyer' ? '/buyer' : '/register?role=buyer'}
                    className="inline-flex items-center gap-2 rounded-full bg-[#F97316] hover:bg-[#EA580C] px-6 py-3 text-sm font-semibold text-white transition-colors"
                  >
                    <span>{t.rolesSection.buyerCta}</span>
                  </Link>
                </div>
              </div>

              {/* Right: Verified Suppliers */}
              <div className={`rounded-3xl border p-7 sm:p-8 flex flex-col justify-between gap-6 ${glassCardClass}`}>
                <div className="space-y-4">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#06B6D4]/15 border border-[#06B6D4]/30 px-3 py-1 text-[11px] font-bold tracking-wider text-[#06B6D4]">
                    <Factory className="h-3.5 w-3.5" />
                    {t.rolesSection.supplierBadge}
                  </span>
                  <h3 className="font-display text-2xl font-bold">{t.rolesSection.supplierTitle}</h3>
                  <ul className="space-y-3 text-sm">
                    {t.rolesSection.supplierFeatures.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5">
                        <span className="mt-0.5 rounded-full bg-[#06B6D4]/20 p-1 text-[#06B6D4] shrink-0">
                          <ShieldCheck className="h-3.5 w-3.5" />
                        </span>
                        <span className={mutedText}>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <Link
                    to={profile?.role === 'supplier' ? '/supplier' : '/register?role=supplier'}
                    className="inline-flex items-center gap-2 rounded-full bg-[#06B6D4] hover:bg-cyan-400 px-6 py-3 text-sm font-semibold text-slate-950 transition-colors"
                  >
                    <span>{t.rolesSection.supplierCta}</span>
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================== */}
        {/* LIVE BLUEPRINT SUPPLIER NETWORK & RADAR MAP                           */}
        {/* ===================================================================== */}
        <LiveSupplierRadar />
      </main>

      {/* ===================================================================== */}
      {/* CLEAN TRANSLUCENT GLASS FOOTER (3 COLUMNS, VERIFIED DATA ONLY)        */}
      {/* ===================================================================== */}
      <footer id="contact" className="relative z-10 px-4 sm:px-6 lg:px-8 pb-10 pt-6">
        <div className={`mx-auto max-w-7xl rounded-3xl border p-7 sm:p-10 space-y-8 ${glassCardClass}`}>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
            <div className="md:col-span-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-[#F97316] flex items-center justify-center">
                  <Cpu className="w-4 h-4 text-white" />
                </div>
                <span className="font-display font-bold text-lg">
                  PARTBRIDGE <span className="text-[#F97316]">AI</span>
                </span>
              </div>
              <p className={`text-xs leading-relaxed max-w-xs ${mutedText}`}>
                {t.footer.tagline}
              </p>
            </div>

            <div className="md:col-span-8 grid grid-cols-1 sm:grid-cols-3 gap-6 text-xs">
              <div className="space-y-2.5">
                <p className="font-bold uppercase tracking-wider text-[#F97316]">
                  {t.footer.colPlatform}
                </p>
                <ul className={`space-y-2 ${mutedText}`}>
                  <li>
                    <a href="#how-it-works" className="hover:text-[#F97316] transition-colors">
                      {t.footer.linkHowItWorks}
                    </a>
                  </li>
                  <li>
                    <Link to="/buyer" className="hover:text-[#F97316] transition-colors">
                      {t.footer.linkBuyerPlatform}
                    </Link>
                  </li>
                  <li>
                    <Link to="/supplier" className="hover:text-[#F97316] transition-colors">
                      {t.footer.linkSupplierPlatform}
                    </Link>
                  </li>
                </ul>
              </div>

              <div className="space-y-2.5">
                <p className="font-bold uppercase tracking-wider text-[#06B6D4]">
                  {t.footer.colCapabilities}
                </p>
                <ul className={`space-y-2 ${mutedText}`}>
                  <li>{t.footer.cap1}</li>
                  <li>{t.footer.cap2}</li>
                  <li>{t.footer.cap3}</li>
                  <li className="inline-flex items-center gap-1.5">
                    <Globe className="h-3.5 w-3.5 text-[#06B6D4]" />
                    <span>{t.footer.cap4}</span>
                  </li>
                </ul>
              </div>

              <div className="space-y-2.5">
                <p className="font-bold uppercase tracking-wider text-slate-400">
                  {t.footer.colContact}
                </p>
                <p className={`font-medium ${isDay ? 'text-slate-800' : 'text-slate-200'}`}>
                  {t.footer.hubCity}
                </p>
                <p className={`leading-relaxed ${mutedText}`}>
                  {t.footer.hubNote}
                </p>
              </div>
            </div>
          </div>

          <div className="border-t border-current/10 pt-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
            <p>{t.footer.copyright}</p>
            <div className="flex items-center gap-4">
              <Link to="/login" className="hover:text-[#F97316] transition-colors">
                {t.nav.logIn}
              </Link>
              <Link to="/register" className="inline-flex items-center gap-1 font-semibold text-[#F97316] hover:underline">
                <span>{t.nav.getStarted}</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};
