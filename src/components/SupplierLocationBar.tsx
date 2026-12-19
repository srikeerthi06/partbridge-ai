import React, { useEffect, useState } from 'react';
import {
  Crosshair,
  MapPin,
  Edit3,
  AlertCircle,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { updateMySupplierLocation } from '../firebase/functions';
import { NAGPUR_AREA_PRESETS, parseCoordinateInputs } from '../utils/distance';
import { reverseGeocodeCoordinates } from '../utils/reverseGeocode';
import { NagpurMap } from './NagpurMap';

const DEFAULT_CITY = 'Nagpur';
const DEFAULT_STATE = 'Maharashtra';

export const SupplierLocationBar: React.FC = () => {
  const { profile, refreshProfile } = useAuth();
  const { t } = useLanguage();

  const [editorOpen, setEditorOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saveMessage, setSaveMessage] = useState('');

  const [shopAddress, setShopAddress] = useState('');
  const [city, setCity] = useState(DEFAULT_CITY);
  const [stateName, setStateName] = useState(DEFAULT_STATE);
  const [latInput, setLatInput] = useState('');
  const [lngInput, setLngInput] = useState('');

  useEffect(() => {
    if (!profile) return;
    setShopAddress(profile.shopAddress || profile.location || '');
    setCity(profile.city || DEFAULT_CITY);
    setStateName(profile.state || DEFAULT_STATE);
    setLatInput(typeof profile.latitude === 'number' ? String(profile.latitude) : '');
    setLngInput(typeof profile.longitude === 'number' ? String(profile.longitude) : '');
  }, [profile]);

  const applyReverseGeocode = async (latitude: number, longitude: number) => {
    try {
      const addr = await reverseGeocodeCoordinates(latitude, longitude);
      const assembled = [addr.place, addr.mandal].filter(Boolean).join(', ') || addr.formattedAddress;
      if (assembled) setShopAddress(assembled);
      if (addr.district) setCity(addr.district);
      if (addr.state) setStateName(addr.state);
    } catch {
      // Keep coordinates even if Nominatim is temporarily unreachable.
    }
  };

  const handleUseMyLocation = () => {
    setGeoError('');
    setSaveError('');
    setSaveMessage('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoError('Browser geolocation is not supported on this device. Use manual entry or map pin.');
      return;
    }
    setGeoLoading(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = Math.round(position.coords.latitude * 1_000_000) / 1_000_000;
        const lng = Math.round(position.coords.longitude * 1_000_000) / 1_000_000;
        setLatInput(String(lat));
        setLngInput(String(lng));
        setEditorOpen(true);
        setGeoLoading(false);
        void applyReverseGeocode(lat, lng);
      },
      (err) => {
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission was denied. Enter your shop address or drop a pin on the map.'
            : 'Unable to detect device location. Please enter your shop address manually.',
        );
        setGeoLoading(false);
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');
    setSaveMessage('');
    const cleanAddr = shopAddress.trim();
    if (!cleanAddr) {
      setSaveError('Enter your shop or warehouse address before saving.');
      return;
    }
    const parsed = parseCoordinateInputs(latInput, lngInput);
    if (parsed.error) {
      setSaveError(parsed.error);
      return;
    }
    setSaving(true);
    try {
      const res = await updateMySupplierLocation({
        shopAddress: cleanAddr,
        city: city.trim() || DEFAULT_CITY,
        state: stateName.trim() || DEFAULT_STATE,
        latitude: parsed.coordinates ? parsed.coordinates.latitude : null,
        longitude: parsed.coordinates ? parsed.coordinates.longitude : null,
      });
      await refreshProfile();
      setSaveMessage(
        res.location.latitude !== null && res.location.longitude !== null
          ? `Shop location saved (${res.location.location} • ${res.location.latitude.toFixed(4)}, ${res.location.longitude.toFixed(4)}) and synced to active listings.`
          : `Shop address saved (${res.location.location}).`,
      );
      setEditorOpen(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save shop location.');
    } finally {
      setSaving(false);
    }
  };

  const hasSavedCoords =
    typeof profile?.latitude === 'number' && typeof profile?.longitude === 'number';
  const summary = profile?.shopAddress || profile?.location
    ? `${profile.shopAddress || profile.location}${
        hasSavedCoords
          ? ` (${profile.latitude!.toFixed(4)}, ${profile.longitude!.toFixed(4)})`
          : ''
      }`
    : 'Shop location not set';

  return (
    <div className="surface-card px-4 py-3 space-y-3">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <MapPin className="h-4 w-4 text-[#06B6D4] shrink-0" />
          <span className="text-xs font-medium text-[#64748B] shrink-0">{t('loc.shopLabel', 'Shop Location:')}</span>
          <span
            className={`text-xs font-medium truncate max-w-full sm:max-w-md ${
              hasSavedCoords || profile?.shopAddress ? 'text-[#F8FAFC]' : 'text-[#94A3B8]'
            }`}
            title={summary}
          >
            {hasSavedCoords || profile?.shopAddress ? summary : t('loc.shopNotSet', 'Shop location not set')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleUseMyLocation}
            disabled={geoLoading || saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#06B6D4] hover:bg-cyan-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition cursor-pointer disabled:opacity-60"
          >
            {geoLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{t('loc.detecting', 'Detecting…')}</span>
              </>
            ) : (
              <>
                <Crosshair className="h-3.5 w-3.5" />
                <span>{t('loc.useMyLocation', 'Use My Location')}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setMapOpen((prev) => !prev)}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
          >
            <MapPin className="h-3.5 w-3.5 text-[#06B6D4]" />
            <span>{mapOpen ? t('loc.hideMap', 'Hide Map') : t('loc.pickOnMap', 'Pick on Map')}</span>
          </button>

          <button
            type="button"
            onClick={() => setEditorOpen((prev) => !prev)}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
          >
            <Edit3 className="h-3.5 w-3.5 text-[#94A3B8]" />
            <span>{editorOpen ? t('loc.hideForm', 'Hide Form') : t('loc.editLocation', 'Edit Location')}</span>
          </button>
        </div>
      </div>

      {geoError && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{geoError}</span>
        </div>
      )}

      {saveError && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{saveError}</span>
        </div>
      )}

      {saveMessage && (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{saveMessage}</span>
        </div>
      )}

      {mapOpen && (
        <div className="pb-subcard rounded-xl p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
            <span>Click the map or drag the pin to place your shop / warehouse location.</span>
            {parseCoordinateInputs(latInput, lngInput).coordinates && (
              <span className="font-mono-tech text-[#06B6D4]">
                {parseCoordinateInputs(latInput, lngInput).coordinates!.latitude.toFixed(4)},{' '}
                {parseCoordinateInputs(latInput, lngInput).coordinates!.longitude.toFixed(4)}
              </span>
            )}
          </div>
          <NagpurMap
            mode="picker"
            heightClassName="h-60"
            pickedLocation={parseCoordinateInputs(latInput, lngInput).coordinates}
            onPickLocation={(coords) => {
              setLatInput(String(coords.latitude));
              setLngInput(String(coords.longitude));
              setEditorOpen(true);
              void applyReverseGeocode(coords.latitude, coords.longitude);
            }}
          />
        </div>
      )}

      {editorOpen && (
        <form onSubmit={handleSave} className="pb-subcard rounded-xl p-4 space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-3">
              <label className="block text-[#94A3B8] mb-1">Shop / Warehouse Address *</label>
              <input
                type="text"
                required
                maxLength={250}
                value={shopAddress}
                onChange={(e) => setShopAddress(e.target.value)}
                placeholder="e.g. Plot B-14, Hingna MIDC"
                className="input-slate w-full px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">City</label>
              <input
                type="text"
                maxLength={80}
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Nagpur"
                className="input-slate w-full px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">State</label>
              <input
                type="text"
                maxLength={80}
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
                placeholder="Maharashtra"
                className="input-slate w-full px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[#94A3B8] mb-1">Latitude</label>
                <input
                  type="number"
                  step="any"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  placeholder="21.1068"
                  className="input-slate w-full px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Longitude</label>
                <input
                  type="number"
                  step="any"
                  value={lngInput}
                  onChange={(e) => setLngInput(e.target.value)}
                  placeholder="78.9830"
                  className="input-slate w-full px-2.5 py-2 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#94A3B8]">Quick hubs:</span>
              {NAGPUR_AREA_PRESETS.slice(0, 4).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setLatInput(String(preset.latitude));
                    setLngInput(String(preset.longitude));
                    if (!shopAddress.trim()) setShopAddress(preset.label);
                  }}
                  className="rounded-lg border border-white/10 px-2 py-1 text-[10px] text-[#06B6D4] hover:border-[#06B6D4]/40 cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="btn-secondary px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#06B6D4] hover:bg-cyan-400 px-4 py-1.5 text-xs font-bold text-slate-950 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Saving…' : 'Save Shop Location'}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};
