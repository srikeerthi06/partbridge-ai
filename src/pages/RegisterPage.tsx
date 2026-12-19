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
  MapPin,
} from 'lucide-react';

import {
  createUserWithEmailAndPassword,
  signOut,
} from 'firebase/auth';

import { auth } from '../firebase/firebase';
import { requestAccountRegistration } from '../firebase/functions';
import { UserRole } from '../types';
import { NagpurMap } from '../components/NagpurMap';
import { useLanguage } from '../context/LanguageContext';
import {
  AuthTopBar,
  LAMP_ACCENT_STYLES,
  LampStageControls,
  emitLampControl,
  type LampAccentKey,
} from '../components/LampStageControls';
import {
  DEFAULT_SUPPLIER_CITY,
  DEFAULT_SUPPLIER_STATE,
  NAGPUR_AREA_PRESETS,
  parseCoordinateInputs,
} from '../utils/distance';

export const RegisterPage: React.FC = () => {
  const { t } = useLanguage();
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
  const [shopAddress, setShopAddress] = useState('');
  const [city, setCity] = useState(DEFAULT_SUPPLIER_CITY);
  const [stateName, setStateName] = useState(DEFAULT_SUPPLIER_STATE);
  const [latInput, setLatInput] = useState('');
  const [lngInput, setLngInput] = useState('');
  const [showShopMap, setShowShopMap] = useState(false);
  const [productCategories, setProductCategories] = useState(
    'Bearings, Pneumatics, Sensors'
  );
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [lampOn, setLampOn] = useState(true);
  const [lampColor, setLampColor] = useState<LampAccentKey>(initialRole === 'supplier' ? 'cyan' : 'amber');

  const navigate = useNavigate();
  const accent = LAMP_ACCENT_STYLES[lampColor];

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

    const parsedCoords =
      role === 'supplier'
        ? parseCoordinateInputs(latInput, lngInput)
        : { coordinates: null, error: null };

    if (parsedCoords.error) {
      setError(parsedCoords.error);
      return;
    }

    const formattedSupplierLocation = [
      shopAddress.trim(),
      city.trim() || DEFAULT_SUPPLIER_CITY,
      stateName.trim() || DEFAULT_SUPPLIER_STATE,
    ]
      .filter(Boolean)
      .join(', ');

    if (role === 'supplier' && !shopAddress.trim()) {
      setError('Please enter your shop or business street address.');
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
        location: role === 'supplier' ? formattedSupplierLocation : location.trim(),
        ...(role === 'supplier'
          ? {
              shopAddress: shopAddress.trim(),
              city: city.trim() || DEFAULT_SUPPLIER_CITY,
              state: stateName.trim() || DEFAULT_SUPPLIER_STATE,
              latitude: parsedCoords.coordinates ? parsedCoords.coordinates.latitude : null,
              longitude: parsedCoords.coordinates ? parsedCoords.coordinates.longitude : null,
            }
          : {}),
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
        setError('Your password must be at least 12 characters long.');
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
    <div className="min-h-screen relative z-10 flex items-center justify-center py-20 pb-24 px-4 bg-transparent">
      <AuthTopBar />

      <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-5">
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
        </div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className="relative z-10 w-full max-w-xl mx-auto lg:col-span-7 lg:justify-self-end"
        >
          <div
            className="pb-lamp-card rounded-3xl p-6 sm:p-7 transition-all duration-500"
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
                {t('auth.registerTitle', 'Create Your Account')}
              </h1>

              <p className="text-xs text-slate-400 mt-1">
                {t('auth.registerSubtitle', 'Join PARTBRIDGE AI as a buyer or verified supplier')}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#080C16]/75 border border-white/10 mb-6">
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setRole('buyer');
                  setLampColor('amber');
                  emitLampControl('color', 'amber');
                }}
                className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                  role === 'buyer'
                    ? 'bg-[#F97316] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Bot className="w-4 h-4" />
                Register as Buyer
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setRole('supplier');
                  setLampColor('cyan');
                  emitLampControl('color', 'cyan');
                }}
                className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                  role === 'supplier'
                    ? 'bg-[#06B6D4] text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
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

            {role === 'buyer' ? (
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                  Plant Location
                </label>

                <input
                  type="text"
                  required
                  maxLength={150}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="City, State (e.g. Hingna MIDC, Nagpur)"
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                />
              </div>
            ) : (
              <div className="sm:col-span-2 space-y-3 rounded-xl border border-white/10 bg-[#0C1324]/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F5F7FF]">
                    <MapPin className="w-4 h-4 text-[#B197FF]" />
                    Supplier Shop Location (Nagpur Discovery)
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowShopMap((prev) => !prev)}
                    className="text-xs text-[#00D5FF] hover:underline cursor-pointer"
                  >
                    {showShopMap ? 'Hide Map Picker' : 'Pick Location on Map (Optional)'}
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                    Shop / Business Address
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={250}
                    value={shopAddress}
                    onChange={(e) => setShopAddress(e.target.value)}
                    placeholder="Plot / Shop No., Industrial Estate, Road"
                    className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3.5 py-2.5 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                      City
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Nagpur"
                      className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3.5 py-2 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                      State
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={stateName}
                      onChange={(e) => setStateName(e.target.value)}
                      placeholder="Maharashtra"
                      className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3.5 py-2 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                      Shop Latitude (Optional)
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={latInput}
                      onChange={(e) => setLatInput(e.target.value)}
                      placeholder="e.g. 21.1458"
                      className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3.5 py-2 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#9AA9C2] mb-1">
                      Shop Longitude (Optional)
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={lngInput}
                      onChange={(e) => setLngInput(e.target.value)}
                      placeholder="e.g. 79.0882"
                      className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3.5 py-2 text-sm text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#9AA9C2]">
                  <span>Nagpur area quick-fill:</span>
                  {NAGPUR_AREA_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setLatInput(String(preset.latitude));
                        setLngInput(String(preset.longitude));
                      }}
                      className="rounded-lg border border-white/10 bg-[#070B16] px-2 py-1 text-[10px] text-[#00D5FF] hover:border-[#00D5FF]/40 cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {showShopMap && (
                  <NagpurMap
                    mode="picker"
                    heightClassName="h-56"
                    pickedLocation={parseCoordinateInputs(latInput, lngInput).coordinates}
                    onPickLocation={(coords) => {
                      setLatInput(String(coords.latitude));
                      setLngInput(String(coords.longitude));
                    }}
                  />
                )}

                <p className="text-[10px] text-[#9AA9C2]">
                  Enter your fixed shop/warehouse coordinates manually or click on the map. Device GPS is never used automatically for your shop location.
                </p>
              </div>
            )}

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
                style={{ background: accent.gradient }}
                className="glow-button w-full inline-flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold text-white cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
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

          <div className="mt-5 rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-3 flex items-start gap-2.5 text-xs text-slate-300">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#06B6D4]" />
            <p>
              Your account profile is created and verified automatically. Your buyer or supplier access is applied at sign-in.
            </p>
          </div>

          <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
            <span>Already registered?</span>

            <Link
              to="/login"
              className="font-semibold hover:underline"
              style={{ color: accent.css }}
            >
              Sign in here
            </Link>
          </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
};


