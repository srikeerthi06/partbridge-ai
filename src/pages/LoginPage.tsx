import React, { Suspense, lazy, useEffect, useState } from 'react';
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
import { GlassCard } from '../components/GlassCard';

const LazyAmbientIndustrialBackground3D = lazy(() =>
  import('../components/three/AmbientIndustrialBackground3D').then((m) => ({
    default: m.AmbientIndustrialBackground3D,
  })),
);

export const LoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loginRequested, setLoginRequested] = useState(false);
  const { firebaseUser, profile, loading: profileLoading, error: profileError } = useAuth();
  const navigate = useNavigate();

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
    <div className="min-h-screen bg-[#070B16] bg-cyber-grid flex flex-col justify-center items-center p-4 relative overflow-hidden">
      <Suspense fallback={null}>
        <LazyAmbientIndustrialBackground3D variant="auth" />
      </Suspense>
      <div className="pointer-events-none absolute -top-28 left-1/3 w-96 h-96 rounded-full bg-[#397BFF]/20 blur-[120px]" />

      <Link to="/" className="relative z-10 flex items-center gap-2.5 mb-8">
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
        className="relative z-10 w-full max-w-md"
      >
        <GlassCard glowColor="cyan" className="p-7">
          <div className="text-center mb-6">
            <h1 className="text-2xl font-bold font-display text-[#F5F7FF]">
              Sign In to Your Account
            </h1>

            <p className="text-xs text-[#9AA9C2] mt-1">
              Access your PARTBRIDGE AI buyer or supplier workspace
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#9AA9C2] mb-1.5">
                Work Email
              </label>

              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your work email"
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
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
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
              className="glow-button w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] py-3 text-sm font-semibold text-white cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading || loginRequested ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Verifying Account...
                </>
              ) : (
                <>
                  Sign In Securely
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <div className="mt-5 rounded-xl border border-[#00D5FF]/20 bg-[#00D5FF]/5 p-3 flex items-start gap-2.5 text-xs text-[#9AA9C2]">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#00D5FF]" />
            <p>
              Your workspace and permissions are determined by your
              verified account profile. Buyer and Supplier access
              cannot be selected manually during login.
            </p>
          </div>

          <div className="mt-5 flex items-center justify-between text-xs text-[#9AA9C2]">
            <span>New to PARTBRIDGE AI?</span>

            <Link
              to="/register"
              className="text-[#00D5FF] font-semibold hover:underline"
            >
              Create Account
            </Link>
          </div>
        </GlassCard>

        <div className="mt-4 flex items-center justify-center gap-2 text-[11px] text-[#9AA9C2]">
          <ShieldCheck className="w-3.5 h-3.5 text-[#22C98A]" />
          <span>Protected Account Sign-In</span>
        </div>
      </motion.div>
    </div>
  );
};


