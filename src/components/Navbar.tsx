import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, Cpu, ArrowRight, Globe } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { ThemeToggle } from './ThemeToggle';
import { AppLanguage, LANGUAGE_OPTIONS } from '../utils/languages';
import { SITE_UI_STRINGS } from '../utils/siteTranslations';

export const Navbar: React.FC = () => {
  const [scrolled, setScrolled] = useState(false);
  const [activeHref, setActiveHref] = useState('#hero');
  const [mobileOpen, setMobileOpen] = useState(false);
  const { profile } = useAuth();
  const { language, savingLanguage, setLanguage } = useLanguage();
  const { isDay } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();

  const t = SITE_UI_STRINGS[language] ?? SITE_UI_STRINGS['en-IN'];

  const navItems = [
    { label: t.nav.howItWorks, href: '#how-it-works' },
    { label: t.nav.parts3d, href: '#orbital-showcase' },
    { label: t.nav.categories, href: '#categories' },
    { label: t.nav.liveNetwork, href: '#live-network' },
    { label: t.nav.buyerSupplier, href: '#buyer-supplier' },
  ];

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 20);
      if (location.pathname !== '/') return;
      const anchorIds = ['hero', 'how-it-works', 'orbital-showcase', 'categories', 'buyer-supplier', 'live-network'];
      let current = '#hero';
      const offset = window.scrollY + 180;
      for (const id of anchorIds) {
        const el = document.getElementById(id);
        if (el && el.offsetTop <= offset) {
          current = `#${id}`;
        }
      }
      setActiveHref(current);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [location.pathname]);

  const handleAnchor = (href: string) => {
    setMobileOpen(false);
    setActiveHref(href);
    if (location.pathname !== '/') {
      navigate('/');
      setTimeout(() => {
        const el = document.querySelector(href);
        el?.scrollIntoView({ behavior: 'smooth' });
      }, 120);
      return;
    }
    const el = document.querySelector(href);
    el?.scrollIntoView({ behavior: 'smooth' });
  };

  const pillSurface = isDay
    ? scrolled
      ? 'bg-white/88 border-slate-900/12 text-slate-900 shadow-lg'
      : 'bg-white/78 border-slate-900/10 text-slate-900 shadow-md'
    : scrolled
      ? 'bg-slate-900/82 border-white/12 text-white shadow-[0_14px_38px_rgba(0,0,0,0.55)]'
      : 'bg-slate-900/68 border-white/10 text-white shadow-[0_8px_28px_rgba(0,0,0,0.35)]';

  return (
    <header className="fixed top-0 inset-x-0 z-40 px-3 sm:px-6 pointer-events-none">
      <div
        className={`pointer-events-auto mx-auto max-w-6xl mt-4 rounded-full border backdrop-blur-xl transition-all duration-300 ${pillSurface}`}
      >
        <div className="px-4 sm:px-5 h-14 flex items-center justify-between gap-2">
          {/* Left: Logo Mark + Wordmark */}
          <Link to="/" className="flex items-center gap-2 shrink-0">
            <div className="w-8 h-8 rounded-full bg-[#F97316] flex items-center justify-center shadow-sm">
              <Cpu className="w-4 h-4 text-white" />
            </div>
            <span
              className={`font-display font-bold tracking-tight text-sm sm:text-base ${
                isDay ? 'text-slate-900' : 'text-white'
              }`}
            >
              PARTBRIDGE <span className="text-[#F97316]">AI</span>
            </span>
          </Link>

          {/* Center: Section Links */}
          <nav className="hidden xl:flex items-center gap-1" aria-label="Primary navigation">
            {navItems.map((item) => {
              const isActive = location.pathname === '/' && activeHref === item.href;
              return (
                <button
                  key={item.href}
                  type="button"
                  onClick={() => handleAnchor(item.href)}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? isDay
                        ? 'bg-slate-900 text-white'
                        : 'bg-white/12 text-white'
                      : isDay
                        ? 'text-slate-700 hover:text-slate-950 hover:bg-slate-900/5'
                        : 'text-slate-300 hover:text-white hover:bg-white/8'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Right: Language Switcher + Theme Toggle + Log In + Get Started */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <div
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1.5 ${
                isDay
                  ? 'border-slate-900/12 bg-white/85 text-slate-800'
                  : 'border-white/12 bg-slate-900/70 text-slate-200'
              }`}
              title="Select language"
            >
              <Globe className="h-3.5 w-3.5 text-[#06B6D4]" />
              <select
                aria-label="Application language"
                value={language}
                disabled={savingLanguage}
                onChange={(e) => void setLanguage(e.target.value as AppLanguage)}
                className="bg-transparent text-xs font-medium outline-none cursor-pointer"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option
                    key={opt.code}
                    value={opt.code}
                    className={isDay ? 'bg-white text-slate-900' : 'bg-slate-900 text-white'}
                  >
                    {opt.shortTag === 'EN' ? 'EN' : opt.nativeLabel}
                  </option>
                ))}
              </select>
            </div>

            <ThemeToggle />

            {profile ? (
              <Link
                to={profile.role === 'buyer' ? '/buyer' : '/supplier'}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#F97316] hover:bg-[#EA580C] px-4 py-1.5 text-xs font-semibold text-white transition-colors whitespace-nowrap"
              >
                <span>{t.nav.openConsole}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className={`px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    isDay ? 'text-slate-700 hover:text-slate-950' : 'text-slate-200 hover:text-white'
                  }`}
                >
                  {t.nav.logIn}
                </Link>
                <Link
                  to="/register"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#F97316] hover:bg-[#EA580C] px-4 py-1.5 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                >
                  <span>{t.nav.getStarted}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </>
            )}
          </div>

          {/* Mobile Controls */}
          <div className="flex xl:hidden items-center gap-1.5">
            <div className="lg:hidden flex items-center gap-1.5">
              <ThemeToggle compact />
            </div>
            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-expanded={mobileOpen}
              aria-label="Toggle navigation menu"
              className={`rounded-full border p-2 transition-colors ${
                isDay
                  ? 'border-slate-900/12 bg-white/85 text-slate-800'
                  : 'border-white/12 bg-slate-900/75 text-white'
              }`}
            >
              {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div
            className={`xl:hidden border-t rounded-b-3xl px-4 py-4 space-y-3 ${
              isDay
                ? 'border-slate-900/10 bg-white/95 text-slate-900'
                : 'border-white/10 bg-slate-900/95 text-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-current/10">
              <div className="flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-[#06B6D4]" />
                <select
                  aria-label="Application language mobile"
                  value={language}
                  disabled={savingLanguage}
                  onChange={(e) => void setLanguage(e.target.value as AppLanguage)}
                  className="bg-transparent text-xs font-medium outline-none"
                >
                  {LANGUAGE_OPTIONS.map((opt) => (
                    <option
                      key={opt.code}
                      value={opt.code}
                      className={isDay ? 'bg-white text-slate-900' : 'bg-slate-900 text-white'}
                    >
                      {opt.nativeLabel}
                    </option>
                  ))}
                </select>
              </div>
              <ThemeToggle />
            </div>

            <nav className="grid grid-cols-2 gap-1.5" aria-label="Mobile navigation">
              {navItems.map((item) => (
                <button
                  key={item.href}
                  type="button"
                  onClick={() => handleAnchor(item.href)}
                  className={`rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                    activeHref === item.href
                      ? 'bg-[#F97316]/15 text-[#F97316]'
                      : isDay
                        ? 'text-slate-700 hover:bg-slate-900/5'
                        : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="pt-2 flex gap-2 lg:hidden">
              {profile ? (
                <Link
                  to={profile.role === 'buyer' ? '/buyer' : '/supplier'}
                  onClick={() => setMobileOpen(false)}
                  className="flex-1 text-center rounded-full bg-[#F97316] py-2 text-xs font-semibold text-white"
                >
                  {t.nav.openConsole}
                </Link>
              ) : (
                <>
                  <Link
                    to="/login"
                    onClick={() => setMobileOpen(false)}
                    className={`flex-1 text-center rounded-full border py-2 text-xs font-medium ${
                      isDay ? 'border-slate-900/15 text-slate-900' : 'border-white/15 text-white'
                    }`}
                  >
                    {t.nav.logIn}
                  </Link>
                  <Link
                    to="/register"
                    onClick={() => setMobileOpen(false)}
                    className="flex-1 text-center rounded-full bg-[#F97316] py-2 text-xs font-semibold text-white"
                  >
                    {t.nav.getStarted}
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
};
