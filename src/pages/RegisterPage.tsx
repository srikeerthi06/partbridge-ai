import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Cpu, Bot, Factory, ArrowRight, Info } from 'lucide-react';
import { UserRole } from '../types';
import { useApp } from '../context/AppContext';
import { GlassCard } from '../components/GlassCard';

export const RegisterPage: React.FC = () => {
  const [params] = useSearchParams();
  const initialRole: UserRole = params.get('role') === 'supplier' ? 'supplier' : 'buyer';

  const [role, setRole] = useState<UserRole>(initialRole);
  const [companyName, setCompanyName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [industry, setIndustry] = useState('');
  const [location, setLocation] = useState('');
  const [productCategories, setProductCategories] = useState('Bearings, Pneumatics, Sensors');
  const [password, setPassword] = useState('');

  const { registerDemo } = useApp();
  const navigate = useNavigate();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    registerDemo(role, {
      name: contactPerson || 'Demo Operator',
      companyName:
        companyName || (role === 'buyer' ? 'Precision Plant Demo' : 'Industrial Spares Co.'),
      email: email || `${role}@partbridge.demo`,
      phone: phone || '+91 98000 00000',
      industry: industry || 'Industrial Manufacturing',
      location: location || 'Pune, India',
      productCategories:
        role === 'supplier'
          ? productCategories
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
    });
    navigate(role === 'buyer' ? '/buyer' : '/supplier');
  };

  return (
    <div className="min-h-screen bg-[#070B16] bg-cyber-grid flex flex-col justify-center items-center py-10 px-4">
      <Link to="/" className="flex items-center gap-2.5 mb-6">
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#397BFF] to-[#00D5FF] flex items-center justify-center">
          <Cpu className="w-5 h-5 text-white" />
        </div>
        <span className="font-display font-bold text-xl text-[#F5F7FF]">
          PARTBRIDGE <span className="text-[#00D5FF]">AI</span>
        </span>
      </Link>

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-xl"
      >
        <GlassCard glowColor={role === 'buyer' ? 'cyan' : 'violet'} className="p-7">
          <div className="text-center mb-6">
            <h1 className="text-2xl font-bold font-display text-[#F5F7FF]">
              Onboard to PARTBRIDGE AI
            </h1>
            <p className="text-xs text-[#9AA9C2] mt-1">
              Provision a simulated Buyer or Supplier AI Agent workspace
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#0C1324] border border-white/10 mb-6">
            <button
              type="button"
              onClick={() => setRole('buyer')}
              className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                role === 'buyer'
                  ? 'bg-[#397BFF] text-white'
                  : 'text-[#9AA9C2] hover:text-white'
              }`}
            >
              <Bot className="w-4 h-4" />
              Register as Buyer
            </button>
            <button
              type="button"
              onClick={() => setRole('supplier')}
              className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                role === 'supplier'
                  ? 'bg-[#875BFF] text-white'
                  : 'text-[#9AA9C2] hover:text-white'
              }`}
            >
              <Factory className="w-4 h-4" />
              Register as Supplier
            </button>
          </div>

          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                {role === 'buyer' ? 'Factory / Company Name' : 'Supplier Company Name'}
              </label>
              <input
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder={
                  role === 'buyer' ? 'e.g. Apex Precision Manufacturing' : 'e.g. Bharat Industrial Spares'
                }
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                Contact Person
              </label>
              <input
                type="text"
                required
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                placeholder="Full name"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ops@company.com"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">Phone</label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98xxx xxxxx"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                {role === 'buyer' ? 'Industry' : 'Industry Category'}
              </label>
              <input
                type="text"
                required
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="e.g. Automotive / Automation"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div className={role === 'supplier' ? 'sm:col-span-2' : 'sm:col-span-2'}>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                {role === 'buyer' ? 'Plant Location' : 'Business Address'}
              </label>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder={
                  role === 'buyer' ? 'City, State' : 'Industrial Estate, Plot No., City'
                }
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            {role === 'supplier' && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                  Product Categories (comma separated)
                </label>
                <input
                  type="text"
                  required
                  value={productCategories}
                  onChange={(e) => setProductCategories(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                />
              </div>
            )}

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Create demo password"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2 pt-2">
              <button
                type="submit"
                className="glow-button w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] py-3 text-sm font-semibold text-white cursor-pointer"
              >
                Create {role === 'buyer' ? 'Buyer' : 'Supplier'} Demo Account
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </form>

          <div className="mt-5 rounded-xl border border-[#FFB547]/30 bg-[#FFB547]/10 p-3 flex items-start gap-2.5 text-xs text-[#FFB547]">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <p>
              <strong>Demo Onboarding Limitation:</strong> Registration simulates account creation
              locally in your browser and redirects directly to the corresponding dashboard.
            </p>
          </div>

          <div className="mt-4 flex items-center justify-between text-xs text-[#9AA9C2]">
            <span>Already registered?</span>
            <Link to="/login" className="text-[#00D5FF] font-semibold hover:underline">
              Sign in here
            </Link>
          </div>
        </GlassCard>
      </motion.div>
    </div>
  );
};
