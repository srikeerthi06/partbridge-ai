import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Cpu,
  Bot,
  Factory,
  ArrowRight,
  Info,
  Loader2,
  ShieldCheck,
} from 'lucide-react';

import {
  createUserWithEmailAndPassword,
  signOut,
} from 'firebase/auth';

import { auth } from '../firebase/firebase';
import { requestAccountRegistration } from '../firebase/functions';
import { UserRole } from '../types';
import { GlassCard } from '../components/GlassCard';

export const RegisterPage: React.FC = () => {
  const [params] = useSearchParams();
  const initialRole: UserRole =
    params.get('role') === 'supplier' ? 'supplier' : 'buyer';

  const [role, setRole] = useState<UserRole>(initialRole);
  const [companyName, setCompanyName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [industry, setIndustry] = useState('');
  const [location, setLocation] = useState('');
  const [productCategories, setProductCategories] = useState(
    'Bearings, Pneumatics, Sensors'
  );
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (loading) return;

    setError('');
    setSuccess('');

    if (password.length < 12) {
      setError('Please use a password containing at least 12 characters.');
      return;
    }

    const categories =
      role === 'supplier'
        ? productCategories
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
        : [];

    if (role === 'supplier' && categories.length === 0) {
      setError('Please enter at least one product category.');
      return;
    }

    setLoading(true);

    let accountCreated = false;

    try {
      const credential = await createUserWithEmailAndPassword(
        auth,
        email.trim().toLowerCase(),
        password
      );

      accountCreated = true;

      const user = credential.user;

      // Submit the profile through the trusted backend.
      await requestAccountRegistration({
        role,
        name: contactPerson.trim(),
        companyName: companyName.trim(),
        phone: phone.trim(),
        industry: industry.trim(),
        location: location.trim(),
        productCategories: categories,
      });

      // End the registration session.
      await signOut(auth);

      setSuccess(
        'Registration successful. Your account is active. Sign in with your email and password to continue.'
      );

      setTimeout(() => {
        navigate('/login', { replace: true });
      }, 5000);
    } catch (err: unknown) {
      console.error('Registration error:', err);

      const errorCode =
        typeof err === 'object' &&
        err !== null &&
        'code' in err
          ? String((err as { code: string }).code)
          : '';

      if (errorCode === 'auth/email-already-in-use') {
        setError(
          'An account with this email already exists. Please sign in instead.'
        );
      } else if (errorCode === 'auth/invalid-email') {
        setError('Please enter a valid email address.');
      } else if (errorCode === 'auth/weak-password') {
        setError('Your password does not meet Firebase password requirements.');
      } else if (errorCode === 'functions/unauthenticated') {
        setError('Authentication failed. Please try registering again.');
      } else if (errorCode === 'functions/invalid-argument') {
        setError('Some registration details are invalid. Please check them.');
      } else if (errorCode === 'functions/already-exists') {
        setError(
          'An account profile already exists. Please sign in or contact support.'
        );
      } else if (accountCreated) {
        setError(
          'Your login account was created, but profile registration did not finish. Do not register again with another email. Contact support so the existing account can be completed safely.'
        );
      } else {
        setError(
          'Unable to complete registration. Please check your internet connection and try again.'
        );
      }
    } finally {
      setLoading(false);
    }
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
        <GlassCard
          glowColor={role === 'buyer' ? 'cyan' : 'violet'}
          className="p-7"
        >
          <div className="text-center mb-6">
            <h1 className="text-2xl font-bold font-display text-[#F5F7FF]">
              Onboard to PARTBRIDGE AI
            </h1>

            <p className="text-xs text-[#9AA9C2] mt-1">
              Create your Buyer or Supplier account
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#0C1324] border border-white/10 mb-6">
            <button
              type="button"
              disabled={loading}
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
              disabled={loading}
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

          <form
            onSubmit={handleSubmit}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                {role === 'buyer'
                  ? 'Factory / Company Name'
                  : 'Supplier Company Name'}
              </label>

              <input
                type="text"
                required
                maxLength={150}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder={
                  role === 'buyer'
                    ? 'e.g. Apex Precision Manufacturing'
                    : 'e.g. Bharat Industrial Spares'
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
                maxLength={150}
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                placeholder="Full name"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                Email
              </label>

              <input
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ops@company.com"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                Phone
              </label>

              <input
                type="tel"
                required
                maxLength={30}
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
                maxLength={150}
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="e.g. Automotive / Automation"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                {role === 'buyer' ? 'Plant Location' : 'Business Address'}
              </label>

              <input
                type="text"
                required
                maxLength={150}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder={
                  role === 'buyer'
                    ? 'City, State'
                    : 'Industrial Estate, Plot No., City'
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
                  maxLength={1000}
                  value={productCategories}
                  onChange={(e) => setProductCategories(e.target.value)}
                  placeholder="Bearings, Pneumatics, Sensors"
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                />
              </div>
            )}

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                Password
              </label>

              <input
                type="password"
                required
                minLength={12}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 12 characters"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
              />

              <p className="text-[10px] text-[#9AA9C2] mt-1">
                Use a long, unique password.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="sm:col-span-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300"
              >
                {error}
              </div>
            )}

            {success && (
              <div
                role="status"
                className="sm:col-span-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300"
              >
                {success}
              </div>
            )}

            <div className="sm:col-span-2 pt-2">
              <button
                type="submit"
                disabled={loading || !!success}
                className="glow-button w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] py-3 text-sm font-semibold text-white cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Creating Secure Account...
                  </>
                ) : (
                  <>
                    Submit {role === 'buyer' ? 'Buyer' : 'Supplier'} Registration
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </form>

          <div className="mt-5 rounded-xl border border-[#00D5FF]/20 bg-[#00D5FF]/5 p-3 flex items-start gap-2.5 text-xs text-[#9AA9C2]">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#00D5FF]" />
            <p>
              Your account profile is created by our secure backend.
              Eligible accounts are activated by the secure registration service. Your workspace permissions are checked at sign-in.
            </p>
          </div>

          <div className="mt-4 flex items-center justify-between text-xs text-[#9AA9C2]">
            <span>Already registered?</span>

            <Link
              to="/login"
              className="text-[#00D5FF] font-semibold hover:underline"
            >
              Sign in here
            </Link>
          </div>
        </GlassCard>
      </motion.div>
    </div>
  );
};


