import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Cpu, ArrowRight, Bot, Factory, ShieldCheck, Info } from 'lucide-react';
import { UserRole } from '../types';
import { useApp } from '../context/AppContext';
import { GlassCard } from '../components/GlassCard';
import { DEMO_BUYER_USER, DEMO_SUPPLIER_USER } from '../data/demoData';

export const LoginPage: React.FC = () => {
  const [role, setRole] = useState<UserRole>('buyer');
  const [email, setEmail] = useState(DEMO_BUYER_USER.email);
  const [password, setPassword] = useState('demo-pass-2026');
  const { loginDemo } = useApp();
  const navigate = useNavigate();

  const handleRoleSwitch = (nextRole: UserRole) => {
    setRole(nextRole);
    setEmail(nextRole === 'buyer' ? DEMO_BUYER_USER.email : DEMO_SUPPLIER_USER.email);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loginDemo(role, { email });
    navigate(role === 'buyer' ? '/buyer' : '/supplier');
  };

  return (
    <div className="min-h-screen bg-[#070B16] bg-cyber-grid flex flex-col justify-center items-center p-4 relative overflow-hidden">
      <div className="pointer-events-none absolute -top-28 left-1/3 w-96 h-96 rounded-full bg-[#397BFF]/20 blur-[120px]" />

      <Link to="/" className="flex items-center gap-2.5 mb-8">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#397BFF] to-[#00D5FF] flex items-center justify-center shadow-[0_0_20px_rgba(0,213,255,0.4)]">
          <Cpu className="w-5 h-5 text-white" />
        </div>
        <span className="font-display font-bold text-xl text-[#F5F7FF]">
          PARTBRIDGE <span className="text-[#00D5FF]">AI</span>
        </span>
      </Link>

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md"
      >
        <GlassCard glowColor={role === 'buyer' ? 'cyan' : 'violet'} className="p-7">
          <div className="text-center mb-6">
            <h1 className="text-2xl font-bold font-display text-[#F5F7FF]">
              Sign In to Command Center
            </h1>
            <p className="text-xs text-[#9AA9C2] mt-1">
              Select Buyer or Supplier portal to enter the interactive workspace
            </p>
          </div>

          {/* Role Toggle */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#0C1324] border border-white/10 mb-6">
            <button
              type="button"
              onClick={() => handleRoleSwitch('buyer')}
              className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                role === 'buyer'
                  ? 'bg-[#397BFF] text-white shadow-[0_0_20px_rgba(57,123,255,0.4)]'
                  : 'text-[#9AA9C2] hover:text-white'
              }`}
            >
              <Bot className="w-4 h-4" />
              Buyer Login
            </button>
            <button
              type="button"
              onClick={() => handleRoleSwitch('supplier')}
              className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                role === 'supplier'
                  ? 'bg-[#875BFF] text-white shadow-[0_0_20px_rgba(135,91,255,0.4)]'
                  : 'text-[#9AA9C2] hover:text-white'
              }`}
            >
              <Factory className="w-4 h-4" />
              Supplier Login
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1.5">
                Work Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              className="glow-button w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] py-3 text-sm font-semibold text-white cursor-pointer"
            >
              Enter {role === 'buyer' ? 'Buyer' : 'Supplier'} Dashboard
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-5 rounded-xl border border-[#FFB547]/30 bg-[#FFB547]/10 p-3 flex items-start gap-2.5 text-xs text-[#FFB547]">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <p>
              <strong>Simulated Authentication:</strong> Demo credentials are prefilled and stored
              only in browser localStorage. No external identity server is used.
            </p>
          </div>

          <div className="mt-5 flex items-center justify-between text-xs text-[#9AA9C2]">
            <span>New to PARTBRIDGE AI?</span>
            <Link to={`/register?role=${role}`} className="text-[#00D5FF] font-semibold hover:underline">
              Create Demo Account
            </Link>
          </div>
        </GlassCard>

        <div className="mt-4 flex items-center justify-center gap-2 text-[11px] text-[#9AA9C2]">
          <ShieldCheck className="w-3.5 h-3.5 text-[#22C98A]" />
          <span>Agent Security Gateway Demo Active</span>
        </div>
      </motion.div>
    </div>
  );
};
