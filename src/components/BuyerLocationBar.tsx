import React, { useEffect, useState } from 'react';
import {
  Crosshair,
  MapPin,
  Edit3,
  Trash2,
  AlertCircle,
  Info,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { useBuyerLocation } from '../context/BuyerLocationContext';
import { useLanguage } from '../context/LanguageContext';
import { NAGPUR_AREA_PRESETS, parseCoordinateInputs } from '../utils/distance';
import { formatStructuredAddress } from '../utils/reverseGeocode';
import { SITE_UI_STRINGS } from '../utils/siteTranslations';
import { NagpurMap } from './NagpurMap';

interface BuyerLocationBarProps {
  compact?: boolean;
}

export const BuyerLocationBar: React.FC<BuyerLocationBarProps> = ({ compact = false }) => {
  const {
    buyerLocation,
    geoLoading,
    geoError,
    addressLoading,
    addressError,
    resolvedAddress,
    confirmedAddress,
    savingAddress,
    addressSavedMessage,
    requestCurrentLocation,
    setManualLocation,
    saveConfirmedAddress,
    clearBuyerLocation,
  } = useBuyerLocation();

  const { language, t: tr } = useLanguage();
  const t = SITE_UI_STRINGS[language] ?? SITE_UI_STRINGS['en-IN'];

  const [manualOpen, setManualOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [addressEditorOpen, setAddressEditorOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [selectedPresetId, setSelectedPresetId] = useState('sitabuldi');
  const [manualLabel, setManualLabel] = useState('');
  const [latInput, setLatInput] = useState('21.1458');
  const [lngInput, setLngInput] = useState('79.0882');
  const [manualError, setManualError] = useState('');

  const [place, setPlace] = useState('');
  const [mandal, setMandal] = useState('');
  const [district, setDistrict] = useState('');
  const [stateName, setStateName] = useState('');
  const [pincode, setPincode] = useState('');
  const [country, setCountry] = useState('');

  useEffect(() => {
    const src = resolvedAddress || confirmedAddress;
    if (src) {
      setPlace(src.place || '');
      setMandal(src.mandal || '');
      setDistrict(src.district || '');
      setStateName(src.state || '');
      setPincode(src.pincode || '');
      setCountry(src.country || '');
      if (resolvedAddress) {
        setAddressEditorOpen(true);
      }
    }
  }, [resolvedAddress, confirmedAddress]);

  const handlePresetChange = (presetId: string) => {
    setSelectedPresetId(presetId);
    const preset = NAGPUR_AREA_PRESETS.find((item) => item.id === presetId);
    if (preset) {
      setManualLabel(preset.label);
      setLatInput(String(preset.latitude));
      setLngInput(String(preset.longitude));
      setManualError('');
    }
  };

  const handleApplyManual = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseCoordinateInputs(latInput, lngInput);
    if (parsed.error || !parsed.coordinates) {
      setManualError(parsed.error || 'Enter both latitude and longitude to apply manual location.');
      return;
    }
    setManualError('');
    setManualLocation({
      latitude: parsed.coordinates.latitude,
      longitude: parsed.coordinates.longitude,
      label:
        manualLabel.trim() ||
        `${parsed.coordinates.latitude.toFixed(4)}, ${parsed.coordinates.longitude.toFixed(4)}`,
    });
    setManualOpen(false);
  };

  const handleConfirmAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveConfirmedAddress({
        place,
        mandal,
        district,
        state: stateName,
        pincode,
        country,
      });
    } catch {
      // Error surfaced via addressError in context.
    }
  };

  const activeAddressPreview = formatStructuredAddress({
    place,
    mandal,
    district,
    state: stateName,
    pincode,
    country,
  });

  const selectedLocationSummary = confirmedAddress?.formattedAddress
    ? confirmedAddress.formattedAddress
    : buyerLocation
      ? `${buyerLocation.label} (${buyerLocation.latitude.toFixed(4)}, ${buyerLocation.longitude.toFixed(4)})`
      : t.locationBar.notSelected;

  return (
    <div className="surface-card px-4 py-3 space-y-3">
      {/* Slim Responsive Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <MapPin className="h-4 w-4 text-[#38BDF8] shrink-0" />
          <span className="text-xs font-medium text-[#64748B] shrink-0">
            {t.locationBar.locationLabel}
          </span>
          <span
            className={`text-xs font-medium truncate max-w-full sm:max-w-md ${
              buyerLocation || confirmedAddress?.formattedAddress
                ? 'text-[#F8FAFC]'
                : 'text-[#94A3B8]'
            }`}
            title={selectedLocationSummary}
          >
            {selectedLocationSummary}
          </span>

          {/* Privacy Information Icon + Tooltip/Popover */}
          {!compact && (
            <div className="relative inline-flex items-center">
              <button
                type="button"
                aria-label={t.locationBar.privacyInfoAria}
                aria-expanded={privacyOpen}
                onClick={() => setPrivacyOpen((prev) => !prev)}
                onMouseEnter={() => setPrivacyOpen(true)}
                onMouseLeave={() => setPrivacyOpen(false)}
                className="rounded-full p-1 text-[#64748B] hover:text-[#F8FAFC] transition-colors cursor-pointer"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
              {privacyOpen && (
                <div
                  role="tooltip"
                  className="absolute left-0 top-7 z-40 w-72 rounded-lg border border-white/[0.1] bg-[#0B1220] p-3 text-[11px] leading-relaxed text-[#94A3B8] shadow-xl"
                >
                  Your device coordinates stay in this browser session to calculate supplier distance. Only your confirmed delivery address is saved and shared when you request quotations.
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={requestCurrentLocation}
            disabled={geoLoading || addressLoading}
            className="btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer disabled:opacity-60"
          >
            {geoLoading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{t.locationBar.detecting}</span>
              </>
            ) : (
              <>
                <Crosshair className="h-3.5 w-3.5" />
                <span>{t.locationBar.useCurrentLocation}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setMapOpen((prev) => !prev);
              setManualOpen(false);
            }}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
          >
            <MapPin className="h-3.5 w-3.5 text-[#F97316]" />
            <span>{mapOpen ? tr('loc.hideMap', 'Hide Map') : tr('loc.pickOnMap', 'Pick on Map')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setManualOpen((prev) => !prev);
              setMapOpen(false);
              setAddressEditorOpen(false);
            }}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
          >
            <Edit3 className="h-3.5 w-3.5 text-[#94A3B8]" />
            <span>{manualOpen ? t.locationBar.hideCoordinates : t.locationBar.setCoordinates}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAddressEditorOpen((prev) => !prev);
              setManualOpen(false);
            }}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
          >
            <span>{addressEditorOpen ? t.locationBar.hideAddress : t.locationBar.deliveryAddress}</span>
          </button>

          {buyerLocation && (
            <button
              type="button"
              onClick={clearBuyerLocation}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] px-2.5 py-1.5 text-xs text-[#64748B] hover:text-rose-400 cursor-pointer"
              title="Clear buyer coordinates from browser session"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.locationBar.clear}</span>
            </button>
          )}
        </div>
      </div>

      {addressLoading && (
        <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#0B1220] px-3 py-2 text-xs text-[#38BDF8]">
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
          <span>Looking up your street, district, state, and PIN code…</span>
        </div>
      )}

      {geoError && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{geoError}</span>
        </div>
      )}

      {addressError && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{addressError}</span>
        </div>
      )}

      {addressSavedMessage && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{addressSavedMessage}</span>
        </div>
      )}

      {mapOpen && (
        <div className="pb-subcard rounded-xl p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
            <span>Click on the OpenStreetMap map or drag the pin to set your delivery location.</span>
            {buyerLocation && (
              <span className="font-mono-tech text-[#F97316]">
                {buyerLocation.latitude.toFixed(4)}, {buyerLocation.longitude.toFixed(4)}
              </span>
            )}
          </div>
          <NagpurMap
            mode="picker"
            heightClassName="h-60"
            pickedLocation={buyerLocation ? { latitude: buyerLocation.latitude, longitude: buyerLocation.longitude } : null}
            onPickLocation={(coords) => {
              setLatInput(String(coords.latitude));
              setLngInput(String(coords.longitude));
              setManualLocation({
                latitude: coords.latitude,
                longitude: coords.longitude,
                label: `Map Pin (${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)})`,
                lookupAddress: true,
              });
              setAddressEditorOpen(true);
            }}
          />
        </div>
      )}

      {(addressEditorOpen || Boolean(resolvedAddress)) && (
        <form onSubmit={handleConfirmAddress} className="rounded-lg border border-white/[0.08] bg-[#0B1220] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-[#F8FAFC]">Review &amp; Confirm Delivery Address</p>
              <p className="text-[11px] text-[#94A3B8]">
                Review or edit any field below before saving.
              </p>
            </div>
            <span className="text-[10px] text-[#64748B]">© OpenStreetMap contributors</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-[#94A3B8] mb-1">Place / Village / Area</label>
              <input type="text" maxLength={120} value={place} onChange={(e) => setPlace(e.target.value)} placeholder="Locality or industrial area" className="input-slate w-full px-3 py-2 text-xs" />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Mandal / Taluk / Subdistrict</label>
              <input type="text" maxLength={120} value={mandal} onChange={(e) => setMandal(e.target.value)} placeholder="Optional if unavailable" className="input-slate w-full px-3 py-2 text-xs" />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">District</label>
              <input type="text" maxLength={120} value={district} onChange={(e) => setDistrict(e.target.value)} placeholder="District name" className="input-slate w-full px-3 py-2 text-xs" />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">State</label>
              <input type="text" maxLength={80} value={stateName} onChange={(e) => setStateName(e.target.value)} placeholder="State" className="input-slate w-full px-3 py-2 text-xs" />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">PIN Code</label>
              <input type="text" maxLength={16} value={pincode} onChange={(e) => setPincode(e.target.value)} placeholder="6-digit postal code" className="input-slate w-full px-3 py-2 text-xs" />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Country</label>
              <input type="text" maxLength={80} value={country} onChange={(e) => setCountry(e.target.value)} placeholder="Country" className="input-slate w-full px-3 py-2 text-xs" />
            </div>
          </div>

          {activeAddressPreview && (
            <p className="text-[11px] text-[#94A3B8]">
              Preview: <strong className="text-[#F8FAFC]">{activeAddressPreview}</strong>
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAddressEditorOpen(false)}
              className="btn-secondary px-3 py-1.5 text-xs"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={savingAddress || !activeAddressPreview}
              className="btn-primary px-4 py-1.5 text-xs disabled:opacity-40"
            >
              {savingAddress ? 'Saving…' : 'Confirm & Save Delivery Address'}
            </button>
          </div>
        </form>
      )}

      {manualOpen && (
        <form onSubmit={handleApplyManual} className="rounded-lg border border-white/[0.08] bg-[#0B1220] p-4 space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[#94A3B8] mb-1">Area Preset (Optional)</label>
              <select
                value={selectedPresetId}
                onChange={(e) => handlePresetChange(e.target.value)}
                className="input-slate w-full px-3 py-2 text-xs"
              >
                {NAGPUR_AREA_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id} className="bg-[#111827]">
                    {preset.label} ({preset.latitude.toFixed(4)}, {preset.longitude.toFixed(4)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Location Label</label>
              <input
                type="text"
                maxLength={120}
                value={manualLabel}
                onChange={(e) => setManualLabel(e.target.value)}
                placeholder="Enter industrial area or plant label"
                className="input-slate w-full px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Latitude (-90 to 90)</label>
              <input
                type="number"
                step="any"
                required
                value={latInput}
                onChange={(e) => setLatInput(e.target.value)}
                placeholder="Latitude"
                className="input-slate w-full px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Longitude (-180 to 180)</label>
              <input
                type="number"
                step="any"
                required
                value={lngInput}
                onChange={(e) => setLngInput(e.target.value)}
                placeholder="Longitude"
                className="input-slate w-full px-3 py-2 text-xs"
              />
            </div>
          </div>
          {manualError && <p role="alert" className="text-rose-400">{manualError}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setManualOpen(false)}
              className="btn-secondary px-3 py-1.5 text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary px-4 py-1.5 text-xs"
            >
              Apply Buyer Location
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
