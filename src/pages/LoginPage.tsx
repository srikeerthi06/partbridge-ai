import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Cpu,
  ArrowRight,
  ShieldCheck,
  Info,
  Loader2,
} from 'lucide-react';

import { signInWithEmailAndPassword } from 'firebase/auth';

import { auth } from '../firebase/firebase';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  AuthTopBar,
  LAMP_ACCENT_STYLES,
  LampStageControls,
  emitLampControl,
  type LampAccentKey,
} from '../components/LampStageControls';

export const LoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loginRequested, setLoginRequested] = useState(false);
  const [lampOn, setLampOn] = useState(true);
  const [lampColor, setLampColor] = useState<LampAccentKey>('amber');
  const { firebaseUser, profile, loading: profileLoading, error: profileError } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const accent = LAMP_ACCENT_STYLES[lampColor];

  useEffect(() => {
    if (!loginRequested) return;

    if (firebaseUser && profile && !profileLoading) {
      setLoginRequested(false);
      setLoading(false);
      navigate(profile.role === 'buyer' ? '/buyer' : '/supplier', { replace: true });
      return;
    }

    if (!profileLoading && profileError) {
      setLoginRequested(false);
      setLoading(false);
      setError(profileError);
    }
  }, [loginRequested, firebaseUser, profile, profileLoading, profileError, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (loading) return;

    setLoading(true);
    setError('');

    try {
      await signInWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );
      // AuthContext observes this Firebase session and loads the one trusted profile.
      setLoginRequested(true);
    } catch (err: unknown) {
      console.error('Login error:', err);

      const errorCode =
        typeof err === 'object' &&
        err !== null &&
        'code' in err
          ? String((err as { code: string }).code)
          : '';

      if (errorCode === 'auth/invalid-credential') {
        setError('Incorrect email or password.');
      } else if (errorCode === 'auth/too-many-requests') {
        setError('Too many attempts. Please try again later.');
      } else if (errorCode === 'auth/network-request-failed') {
        setError('Network error. Check your internet connection.');
      } else if (
        errorCode === 'permission-denied' ||
        errorCode === 'firestore/permission-denied'
      ) {
        setError(
          'Account profile access is not configured yet. Please try again after account setup is completed.'
        );
      } else {
        setError('Unable to sign in. Please check your details and try again.');
      }
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen relative z-10 flex items-center justify-center px-4 py-20 pb-24 bg-transparent">
      <AuthTopBar />

      <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-8 lg:grid-cols-2 lg:gap-14">
        <LampStageControls
          lampOn={lampOn}
          lampColor={lampColor}
          onToggleLamp={() => {
            setLampOn((v) => !v);
            emitLampControl('toggle');
          }}
          onSelectColor={(color) => {
            setLampColor(color);
            setLampOn(true);
            emitLampControl('color', color);
          }}
        />

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className="relative z-10 w-full max-w-md mx-auto lg:mx-0 lg:justify-self-end"
        >
          <div
            className="pb-lamp-card rounded-3xl p-7 sm:p-8 transition-all duration-500"
            style={{
              opacity: lampOn ? 1 : 0.72,
              borderColor: lampOn ? `rgba(${accent.rgb}, 0.45)` : 'rgba(255, 255, 255, 0.1)',
              boxShadow: lampOn ? `0 0 56px rgba(${accent.rgb}, 0.18)` : 'none',
            }}
          >
            <div className="flex items-center justify-center gap-2.5 mb-5">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center text-white transition-colors"
                style={{ backgroundColor: accent.css }}
              >
                <Cpu className="w-5 h-5" />
              </div>
              <span className="pb-brand-text font-display font-extrabold text-xl text-white">
                PARTBRIDGE <span style={{ color: accent.css }}>AI</span>
              </span>
            </div>

            <div className="text-center mb-6">
              <h1 className="text-xl sm:text-2xl font-bold font-display text-white">
                {t('auth.signInTitle', 'Sign In to Your Account')}
              </h1>

              <p className="text-xs text-slate-400 mt-1">
                {t('auth.signInSubtitle', 'Access your PARTBRIDGE AI buyer or supplier workspace')}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  {t('auth.workEmail', 'Work Email')}
                </label>

                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your work email"
                  className="input-slate w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  {t('auth.password', 'Password')}
                </label>

                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="input-slate w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading || loginRequested}
                style={{ background: accent.gradient }}
                className="glow-button w-full inline-flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold text-white cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading || loginRequested ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {t('auth.signingIn', 'Signing in…')}
                  </>
                ) : (
                  <>
                    {t('auth.signInBtn', 'Sign In')}
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-5 rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-3 flex items-start gap-2.5 text-xs text-slate-300">
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#06B6D4]" />
              <p>
                Your workspace and permissions are determined by your
                verified account profile. Buyer and Supplier access
                cannot be selected manually during login.
              </p>
            </div>

            <div className="mt-5 flex items-center justify-between text-xs text-slate-400">
              <span>{t('auth.noAccount', "Don't have an account?")}</span>

              <Link
                to="/register"
                className="font-semibold hover:underline"
                style={{ color: accent.css }}
              >
                {t('auth.createAccount', 'Create account')}
              </Link>
            </div>

            <div className="mt-4 flex justify-center">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-300">
                <ShieldCheck className="w-3.5 h-3.5" />
                Protected Account Sign-In
              </span>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
};


