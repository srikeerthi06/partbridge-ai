import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, Cpu, ArrowRight } from 'lucide-react';
import { useApp } from '../context/AppContext';

export const Navbar: React.FC = () => {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const navItems = [
    { label: 'Home', href: '#hero' },
    { label: 'How It Works', href: '#how-it-works' },
    { label: 'AI Agents', href: '#solution' },
    { label: 'Security', href: '#security' },
    { label: 'Suppliers', href: '#network-preview' },
    { label: 'About', href: '#footer' },
  ];

  const handleAnchor = (href: string) => {
    setMobileOpen(false);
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

  return (
    <header
      className={`fixed top-0 inset-x-0 z-40 transition-all duration-300 ${
        scrolled
          ? 'bg-[#070B16]/85 backdrop-blur-xl border-b border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.45)]'
          : 'bg-transparent border-b border-transparent'
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-18 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-2.5 group">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#397BFF] to-[#00D5FF] flex items-center justify-center shadow-[0_0_20px_rgba(0,213,255,0.4)]">
            <Cpu className="w-5 h-5 text-white" />
          </div>
          <div>
            <span className="font-display font-bold tracking-tight text-lg text-[#F5F7FF]">
              PARTBRIDGE <span className="text-[#00D5FF]">AI</span>
            </span>
          </div>
        </Link>

        <nav className="hidden lg:flex items-center gap-7">
          {navItems.map((item) => (
            <button
              key={item.label}
              onClick={() => handleAnchor(item.href)}
              className="text-sm font-medium text-[#9AA9C2] hover:text-[#F5F7FF] transition-colors cursor-pointer"
            >
              {item.label}
            </button>
          ))}
          <Link
            to="/playground"
            className="text-sm font-medium text-[#00D5FF] hover:text-white transition-colors"
          >
            Agent Demo
          </Link>
        </nav>

        <div className="hidden lg:flex items-center gap-3">
          {user ? (
            <Link
              to={user.role === 'buyer' ? '/buyer' : '/supplier'}
              className="glow-button inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-4 py-2 text-sm font-semibold text-white"
            >
              Open {user.role === 'buyer' ? 'Buyer' : 'Supplier'} Console
              <ArrowRight className="w-4 h-4" />
            </Link>
          ) : (
            <>
              <Link
                to="/login"
                className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-[#F5F7FF] hover:bg-white/10 transition-colors"
              >
                Login
              </Link>
              <Link
                to="/register"
                className="glow-button inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-4 py-2 text-sm font-semibold text-white"
              >
                Get Started
                <ArrowRight className="w-4 h-4" />
              </Link>
            </>
          )}
        </div>

        <button
          onClick={() => setMobileOpen(!mobileOpen)}
          aria-label="Toggle navigation menu"
          className="lg:hidden rounded-xl border border-white/10 bg-white/5 p-2 text-[#F5F7FF]"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="lg:hidden border-t border-white/10 bg-[#0C1324]/95 backdrop-blur-xl px-4 py-4 space-y-3">
          {navItems.map((item) => (
            <button
              key={item.label}
              onClick={() => handleAnchor(item.href)}
              className="block w-full text-left py-2 text-sm font-medium text-[#9AA9C2] hover:text-white"
            >
              {item.label}
            </button>
          ))}
          <Link
            to="/playground"
            onClick={() => setMobileOpen(false)}
            className="block py-2 text-sm font-medium text-[#00D5FF]"
          >
            Live Agent Playground
          </Link>
          <div className="pt-2 flex gap-3">
            <Link
              to="/login"
              onClick={() => setMobileOpen(false)}
              className="flex-1 text-center rounded-xl border border-white/15 py-2.5 text-sm font-medium text-white"
            >
              Login
            </Link>
            <Link
              to="/register"
              onClick={() => setMobileOpen(false)}
              className="flex-1 text-center rounded-xl bg-[#397BFF] py-2.5 text-sm font-semibold text-white"
            >
              Get Started
            </Link>
          </div>
        </div>
      )}
    </header>
  );
};
