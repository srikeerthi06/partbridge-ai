import React, { FormEvent, useEffect, useState } from 'react';
import { User, PhoneCall, ShieldCheck, CheckCircle2, AlertCircle, Globe, MapPin, Crosshair, Loader2 } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { GlassCard } from '../components/GlassCard';
import { NagpurMap } from '../components/NagpurMap';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { AppLanguage, DEFAULT_LANGUAGE, LANGUAGE_OPTIONS, normalizeAppLanguage } from '../utils/languages';
import {
  DEFAULT_SUPPLIER_CITY,
  DEFAULT_SUPPLIER_STATE,
  NAGPUR_AREA_PRESETS,
  parseCoordinateInputs,
} from '../utils/distance';
import { reverseGeocodeCoordinates } from '../utils/reverseGeocode';
import {
  getSupplierCallConsent,
  updateMySupplierLocation,
  updateSupplierCallConsent,
  type SupplierCallConsentRecord,
} from '../firebase/functions';

const POLICY_VERSION = '2026-stage10-v1';

export const SettingsPage: React.FC = () => {
  const { profile, refreshProfile } = useAuth();
  const { language, savingLanguage, languageError, setLanguage, t } = useLanguage();
  const [consent, setConsent] = useState<SupplierCallConsentRecord | null>(null);
  const [optedIn, setOptedIn] = useState(false);
  const [preferredLanguage, setPreferredLanguage] = useState<AppLanguage>(DEFAULT_LANGUAGE);
  const [recordingConsent, setRecordingConsent] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [shopAddress, setShopAddress] = useState('');
  const [shopCity, setShopCity] = useState(DEFAULT_SUPPLIER_CITY);
  const [shopState, setShopState] = useState(DEFAULT_SUPPLIER_STATE);
  const [shopLat, setShopLat] = useState('');
  const [shopLng, setShopLng] = useState('');
  const [savingLocation, setSavingLocation] = useState(false);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const [locationError, setLocationError] = useState('');

  useEffect(() => {
    if (profile?.role !== 'supplier') return;
    setShopAddress(profile.shopAddress || profile.location || '');
    setShopCity(profile.city || DEFAULT_SUPPLIER_CITY);
    setShopState(profile.state || DEFAULT_SUPPLIER_STATE);
    setShopLat(typeof profile.latitude === 'number' ? String(profile.latitude) : '');
    setShopLng(typeof profile.longitude === 'number' ? String(profile.longitude) : '');
    if (typeof window !== 'undefined' && window.location.hash === '#shop-location') {
      window.setTimeout(() => {
        document.getElementById('shop-location')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
    }
  }, [profile?.role, profile?.shopAddress, profile?.location, profile?.city, profile?.state, profile?.latitude, profile?.longitude]);

  useEffect(() => {
    if (profile?.role !== 'supplier') return;
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const res = await getSupplierCallConsent();
        if (!active) return;
        setConsent(res.consent);
        setOptedIn(res.consent.optedIn);
        setPreferredLanguage(normalizeAppLanguage(res.consent.preferredLanguage, DEFAULT_LANGUAGE));
        setRecordingConsent(res.consent.recordingConsent === true);
        setPhoneInput(res.consent.ownPhone || '');
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load call consent status.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [profile?.role]);

  const handleSaveConsent = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const cleanPhone = phoneInput.trim().replace(/[\s()-]/g, '');
      const res = await updateSupplierCallConsent({
        optedIn,
        preferredLanguage,
        policyVersion: POLICY_VERSION,
        recordingConsent,
        ...(cleanPhone ? { phone: cleanPhone } : {}),
      });
      setConsent(res.consent);
      setMessage(
        res.consent.optedIn
          ? `Opted in for AI availability calls (${res.consent.preferredLanguage}) on verified number ${res.consent.maskedPhone}.`
          : 'AI voice call consent withdrawn. No automated calls will be placed to your number.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update call consent.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveShopLocation = async (e: FormEvent) => {
    e.preventDefault();
    if (savingLocation) return;
    setLocationError('');
    setLocationMessage('');
    const cleanAddr = shopAddress.trim();
    if (!cleanAddr) {
      setLocationError('Please enter your shop or business street address.');
      return;
    }
    const parsed = parseCoordinateInputs(shopLat, shopLng);
    if (parsed.error) {
      setLocationError(parsed.error);
      return;
    }
    setSavingLocation(true);
    try {
      const res = await updateMySupplierLocation({
        shopAddress: cleanAddr,
        city: shopCity.trim() || DEFAULT_SUPPLIER_CITY,
        state: shopState.trim() || DEFAULT_SUPPLIER_STATE,
        latitude: parsed.coordinates ? parsed.coordinates.latitude : null,
        longitude: parsed.coordinates ? parsed.coordinates.longitude : null,
      });
      await refreshProfile();
      setLocationMessage(
        res.location.latitude !== null && res.location.longitude !== null
          ? `Shop location saved (${res.location.location} • ${res.location.latitude.toFixed(4)}, ${res.location.longitude.toFixed(4)}) and synced to your active catalogue listings.`
          : `Shop address saved (${res.location.location}). Coordinates were cleared.`,
      );
    } catch (err) {
      setLocationError(err instanceof Error ? err.message : 'Unable to save shop location.');
    } finally {
      setSavingLocation(false);
    }
  };

  const applyGeoLookup = async (lat: number, lng: number) => {
    try {
      const addr = await reverseGeocodeCoordinates(lat, lng);
      const assembled = [addr.place, addr.mandal].filter(Boolean).join(', ') || addr.formattedAddress;
      if (assembled) setShopAddress(assembled);
      if (addr.district) setShopCity(addr.district);
      if (addr.state) setShopState(addr.state);
    } catch {
      // Keep coordinates even if reverse-geocoding fails.
    }
  };

  const handleDetectShopLocation = () => {
    setLocationError('');
    setLocationMessage('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationError('Browser geolocation is not supported on this device. Enter coordinates manually or pick on the map.');
      return;
    }
    setDetectingLocation(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Math.round(pos.coords.latitude * 1_000_000) / 1_000_000;
        const lng = Math.round(pos.coords.longitude * 1_000_000) / 1_000_000;
        setShopLat(String(lat));
        setShopLng(String(lng));
        setDetectingLocation(false);
        void applyGeoLookup(lat, lng);
      },
      (err) => {
        setLocationError(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission was denied. Drop a pin on the map or enter coordinates manually.'
            : 'Unable to detect your location right now. Please pick a pin on the map or enter manually.',
        );
        setDetectingLocation(false);
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  };

  return (
    <DashboardLayout title={t('settings.title', 'Account Settings')}>
      <div>
        <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">{t('settings.title', 'Account Settings')}</span>
        <h2 className="mt-0.5 text-2xl font-bold font-display text-[#F5F7FF]">{t('settings.title', 'Account Settings')}</h2>
      </div>

      <GlassCard className="max-w-2xl space-y-4 p-6">
        <h3 className="flex items-center gap-2 text-base font-bold text-[#F5F7FF]">
          <User className="h-4 w-4 text-[#00D5FF]" /> {t('settings.profileHeading', 'Verified account profile')}
        </h3>
        <div className="space-y-3 rounded-xl border border-white/10 bg-[#0C1324] p-4 text-xs">
          <p><span className="text-[#9AA9C2]">Name:</span> {profile?.name || '—'}</p>
          <p><span className="text-[#9AA9C2]">Company:</span> {profile?.companyName || '—'}</p>
          <p><span className="text-[#9AA9C2]">Role:</span> <span className="uppercase text-[#00D5FF]">{profile?.role || '—'}</span></p>
          <p><span className="text-[#9AA9C2]">Email:</span> {profile?.email || '—'}</p>
          <p><span className="text-[#9AA9C2]">Verification:</span> Verified Active Account</p>
        </div>
      </GlassCard>

      <GlassCard className="max-w-2xl space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-base font-bold text-[#F5F7FF]">
            <Globe className="h-4 w-4 text-[#00D5FF]" /> {t('settings.languageHeading', 'Preferred Language')}
          </h3>
          {savingLanguage && <span className="text-[11px] text-[#00D5FF]">{t('supplier.saving', 'Saving…')}</span>}
        </div>
        <p className="text-xs leading-5 text-[#9AA9C2]">
          {t('settings.languageSub', 'Choose the language used across the interface, AI agents, and voice controls. Saved automatically in your browser.')}
        </p>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {LANGUAGE_OPTIONS.map((opt) => {
            const active = language === opt.code;
            return (
              <button
                key={opt.code}
                type="button"
                disabled={savingLanguage}
                onClick={() => void setLanguage(opt.code)}
                className={`rounded-xl border px-3 py-2.5 text-left text-xs transition ${
                  active
                    ? 'border-[#00D5FF]/60 bg-[#00D5FF]/15 text-white'
                    : 'border-white/10 bg-[#0C1324] text-[#9AA9C2] hover:border-white/25 hover:text-white'
                }`}
              >
                <span className="block font-semibold text-sm">{opt.nativeLabel}</span>
                <span className="block text-[10px] opacity-80">
                  {opt.englishLabel}{opt.isPrimary ? ' · Primary' : ''}
                </span>
              </button>
            );
          })}
        </div>
        {languageError && (
          <p role="alert" className="flex items-center gap-1.5 text-xs text-rose-300">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {languageError}
          </p>
        )}
      </GlassCard>

      {profile?.role === 'supplier' && (
        <div id="shop-location">
          <GlassCard className="max-w-2xl space-y-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-bold text-[#F5F7FF]">
              <MapPin className="h-4 w-4 text-[#00D5FF]" /> Shop & Business Location (Nagpur Discovery)
            </h3>
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              typeof profile?.latitude === 'number' && typeof profile?.longitude === 'number'
                ? 'border border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                : 'border border-amber-400/30 bg-amber-500/15 text-amber-200'
            }`}>
              {typeof profile?.latitude === 'number' && typeof profile?.longitude === 'number'
                ? 'Coordinates Saved'
                : 'Coordinates Not Set'}
            </span>
          </div>

          <p className="text-xs leading-5 text-[#9AA9C2]">
            Set your fixed shop or warehouse location in Nagpur so buyers can see how far your spare parts are from their plant. Your live device GPS is never used automatically as your shop location.
          </p>

          <form onSubmit={handleSaveShopLocation} className="space-y-4 text-xs">
            <div>
              <label className="block text-[#9AA9C2] mb-1">Shop / Business Address *</label>
              <input
                type="text"
                required
                maxLength={250}
                value={shopAddress}
                disabled={savingLocation}
                onChange={(e) => setShopAddress(e.target.value)}
                placeholder="e.g. Plot B-14, Hingna MIDC"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2.5 text-[#F5F7FF]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[#9AA9C2] mb-1">City</label>
                <input
                  type="text"
                  maxLength={80}
                  value={shopCity}
                  disabled={savingLocation}
                  onChange={(e) => setShopCity(e.target.value)}
                  placeholder="Nagpur"
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2.5 text-[#F5F7FF]"
                />
              </div>
              <div>
                <label className="block text-[#9AA9C2] mb-1">State</label>
                <input
                  type="text"
                  maxLength={80}
                  value={shopState}
                  disabled={savingLocation}
                  onChange={(e) => setShopState(e.target.value)}
                  placeholder="Maharashtra"
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2.5 text-[#F5F7FF]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[#9AA9C2] mb-1">Shop Latitude (-90 to 90)</label>
                <input
                  type="number"
                  step="any"
                  value={shopLat}
                  disabled={savingLocation}
                  onChange={(e) => setShopLat(e.target.value)}
                  placeholder="e.g. 21.1068"
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2.5 text-[#F5F7FF]"
                />
              </div>
              <div>
                <label className="block text-[#9AA9C2] mb-1">Shop Longitude (-180 to 180)</label>
                <input
                  type="number"
                  step="any"
                  value={shopLng}
                  disabled={savingLocation}
                  onChange={(e) => setShopLng(e.target.value)}
                  placeholder="e.g. 78.9830"
                  className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2.5 text-[#F5F7FF]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#9AA9C2]">
              <button
                type="button"
                onClick={handleDetectShopLocation}
                disabled={detectingLocation || savingLocation}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#06B6D4] px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50 cursor-pointer"
              >
                {detectingLocation ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>Detecting…</span>
                  </>
                ) : (
                  <>
                    <Crosshair className="h-3 w-3" />
                    <span>Use My Location</span>
                  </>
                )}
              </button>
              <span>Nagpur areas:</span>
              {NAGPUR_AREA_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setShopLat(String(preset.latitude));
                    setShopLng(String(preset.longitude));
                  }}
                  className="rounded-lg border border-white/10 bg-[#0C1324] px-2 py-1 text-[10px] text-[#00D5FF] hover:border-[#00D5FF]/40 cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
              {(shopLat || shopLng) && (
                <button
                  type="button"
                  onClick={() => {
                    setShopLat('');
                    setShopLng('');
                  }}
                  className="rounded-lg border border-white/10 px-2 py-1 text-[10px] text-rose-300 cursor-pointer"
                >
                  Clear coordinates
                </button>
              )}
            </div>

            <NagpurMap
              mode="picker"
              heightClassName="h-64"
              pickedLocation={parseCoordinateInputs(shopLat, shopLng).coordinates}
              onPickLocation={(coords) => {
                setShopLat(String(coords.latitude));
                setShopLng(String(coords.longitude));
                void applyGeoLookup(coords.latitude, coords.longitude);
              }}
            />

            {locationError && (
              <p role="alert" className="flex items-center gap-1.5 text-rose-300">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {locationError}
              </p>
            )}
            {locationMessage && (
              <p role="status" className="flex items-center gap-1.5 text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {locationMessage}
              </p>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingLocation}
                className="rounded-xl bg-[#00D5FF] px-4 py-2 font-semibold text-[#06121F] hover:bg-[#33e0ff] disabled:opacity-50 cursor-pointer"
              >
                {savingLocation ? 'Saving Shop Location…' : 'Save Shop Location'}
              </button>
            </div>
          </form>
          </GlassCard>
        </div>
      )}

      {profile?.role === 'supplier' && (
        <GlassCard className="max-w-2xl space-y-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-bold text-[#F5F7FF]">
              <PhoneCall className="h-4 w-4 text-[#00D5FF]" /> AI Voice Call Consent & Contact Verification
            </h3>
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              consent?.optedIn
                ? 'border border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
                : 'border border-amber-400/30 bg-amber-500/15 text-amber-200'
            }`}>
              {loading ? 'Loading…' : consent?.optedIn ? 'Opted In' : 'Not Opted In'}
            </span>
          </div>

          <p className="text-xs leading-5 text-[#9AA9C2]">
            Buyers can only trigger AI voice verification calls to suppliers who explicitly opt in here with a verified E.164 business phone number. You may withdraw consent at any time.
          </p>

          <form onSubmit={handleSaveConsent} className="space-y-4 text-xs">
            <div>
              <label className="block text-[#9AA9C2] mb-1">Verified Business Phone (E.164 format, e.g. +919876543210)</label>
              <input
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                disabled={saving || loading}
                placeholder="+919876543210"
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2.5 text-[#F5F7FF]"
              />
              <p className="mt-1 text-[11px] text-[#9AA9C2]">Buyers never see your raw phone number — only masked tail digits during call authorization.</p>
            </div>

            <div>
              <label className="block text-[#9AA9C2] mb-1">Preferred AI Call Language</label>
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value as AppLanguage)}
                disabled={saving || loading}
                className="w-full rounded-xl border border-white/15 bg-[#0C1324] px-3 py-2.5 text-[#F5F7FF]"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.nativeLabel} ({opt.englishLabel} · {opt.code}){opt.isPrimary ? ' — Primary Default' : ''}
                  </option>
                ))}
              </select>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-[#0C1324] p-3 text-[#F5F7FF]">
              <input
                type="checkbox"
                checked={optedIn}
                disabled={saving || loading}
                onChange={(e) => setOptedIn(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <strong>Opt in to buyer-authorized AI availability calls</strong> (Policy {POLICY_VERSION}). Calls clearly identify PARTBRIDGE AI, never place orders or commit prices automatically, and honor verbal opt-out immediately.
              </span>
            </label>

            <label className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-[#0C1324] p-3 text-[#9AA9C2]">
              <input
                type="checkbox"
                checked={recordingConsent}
                disabled={saving || loading || !optedIn}
                onChange={(e) => setRecordingConsent(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Optional: Allow call transcription/summary sharing with the requesting buyer (disabled by default for privacy).
              </span>
            </label>

            {error && (
              <p role="alert" className="flex items-center gap-1.5 text-rose-300">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {error}
              </p>
            )}
            {message && (
              <p role="status" className="flex items-center gap-1.5 text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {message}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] text-slate-400">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                {consent?.optedInAtMs ? `Opted in: ${new Date(consent.optedInAtMs).toLocaleString()}` : consent?.withdrawnAtMs ? `Withdrawn: ${new Date(consent.withdrawnAtMs).toLocaleString()}` : 'Saved to your account'}
              </span>
              <button
                type="submit"
                disabled={saving || loading}
                className="rounded-xl bg-[#397BFF] px-4 py-2 font-semibold text-white hover:bg-[#2a6ae8] disabled:opacity-50"
              >
                {saving ? 'Saving…' : optedIn ? 'Save Opt-In Consent' : 'Save / Withdraw Consent'}
              </button>
            </div>
          </form>
        </GlassCard>
      )}
    </DashboardLayout>
  );
};
