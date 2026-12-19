import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useAuth } from './AuthContext';
import { updateMyBuyerAddress } from '../firebase/functions';
import { isValidCoordinatePair, type Coordinates } from '../utils/distance';
import {
  formatStructuredAddress,
  reverseGeocodeCoordinates,
  type StructuredAddress,
} from '../utils/reverseGeocode';

export interface BuyerLocationState extends Coordinates {
  label: string;
  source: 'gps' | 'manual';
  updatedAtMs: number;
}

interface BuyerLocationContextValue {
  buyerLocation: BuyerLocationState | null;
  geoLoading: boolean;
  geoError: string;
  addressLoading: boolean;
  addressError: string;
  resolvedAddress: StructuredAddress | null;
  confirmedAddress: StructuredAddress | null;
  savingAddress: boolean;
  addressSavedMessage: string;
  requestCurrentLocation: () => void;
  setManualLocation: (input: { latitude: number; longitude: number; label: string; lookupAddress?: boolean }) => void;
  saveConfirmedAddress: (draft: Omit<StructuredAddress, 'formattedAddress'> & { formattedAddress?: string; latitude?: number | null; longitude?: number | null }) => Promise<StructuredAddress>;
  clearBuyerLocation: () => void;
}

const BuyerLocationContext = createContext<BuyerLocationContextValue | undefined>(undefined);

function mapGeolocationError(err: GeolocationPositionError): string {
  switch (err.code) {
    case err.PERMISSION_DENIED:
      return 'Location permission was denied. Allow browser location access or enter your Nagpur area / coordinates manually below.';
    case err.POSITION_UNAVAILABLE:
      return 'Your current device position is unavailable right now. Please select a Nagpur area or enter coordinates manually.';
    case err.TIMEOUT:
      return 'Location lookup timed out. Please try again or enter your Nagpur area / coordinates manually.';
    default:
      return 'Could not detect your current location. Use manual location entry instead.';
  }
}

export const BuyerLocationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { profile, refreshProfile } = useAuth();
  // Precise browser coordinates stay in browser memory for the active session.
  // Only the buyer-confirmed structured delivery address is persisted when confirmed.
  const [buyerLocation, setBuyerLocation] = useState<BuyerLocationState | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState('');
  const [addressLoading, setAddressLoading] = useState(false);
  const [addressError, setAddressError] = useState('');
  const [resolvedAddress, setResolvedAddress] = useState<StructuredAddress | null>(null);
  const [confirmedAddress, setConfirmedAddress] = useState<StructuredAddress | null>(null);
  const [savingAddress, setSavingAddress] = useState(false);
  const [addressSavedMessage, setAddressSavedMessage] = useState('');

  useEffect(() => {
    if (!profile) {
      setBuyerLocation(null);
      setGeoError('');
      setGeoLoading(false);
      setResolvedAddress(null);
      setConfirmedAddress(null);
      setAddressError('');
      setAddressLoading(false);
      setAddressSavedMessage('');
      return;
    }
    if (profile.deliveryAddress?.formattedAddress) {
      setConfirmedAddress(profile.deliveryAddress);
    }
    const savedDelivery = profile.deliveryAddress as unknown as
      | { latitude?: unknown; longitude?: unknown }
      | null
      | undefined;
    const savedLat =
      typeof savedDelivery?.latitude === 'number'
        ? savedDelivery.latitude
        : typeof profile.latitude === 'number'
          ? profile.latitude
          : null;
    const savedLng =
      typeof savedDelivery?.longitude === 'number'
        ? savedDelivery.longitude
        : typeof profile.longitude === 'number'
          ? profile.longitude
          : null;
    if (savedLat !== null && savedLng !== null && isValidCoordinatePair(savedLat, savedLng)) {
      setBuyerLocation((prev) =>
        prev ?? {
          latitude: savedLat,
          longitude: savedLng,
          label:
            profile.deliveryAddress?.place ||
            profile.deliveryAddress?.formattedAddress ||
            profile.location ||
            'Saved Buyer Location',
          source: 'manual',
          updatedAtMs: Date.now(),
        },
      );
    }
  }, [profile]);

  const lookupAddressForCoords = useCallback(async (latitude: number, longitude: number) => {
    setAddressLoading(true);
    setAddressError('');
    setAddressSavedMessage('');
    try {
      const address = await reverseGeocodeCoordinates(latitude, longitude);
      setResolvedAddress(address);
      const shortLabel = [address.place, address.district || address.state].filter(Boolean).join(', ');
      if (shortLabel) {
        setBuyerLocation((prev) =>
          prev ? { ...prev, label: shortLabel } : prev,
        );
      }
    } catch (err) {
      setAddressError(
        err instanceof Error
          ? err.message
          : 'Could not look up full address automatically. Please enter your address manually.',
      );
    } finally {
      setAddressLoading(false);
    }
  }, []);

  const requestCurrentLocation = useCallback(() => {
    setGeoError('');
    setAddressError('');
    setAddressSavedMessage('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoError('Browser geolocation is not supported on this device. Please select a Nagpur area or enter coordinates manually.');
      return;
    }
    setGeoLoading(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = Math.round(position.coords.latitude * 1_000_000) / 1_000_000;
        const lng = Math.round(position.coords.longitude * 1_000_000) / 1_000_000;
        if (!isValidCoordinatePair(lat, lng)) {
          setGeoError('Browser returned invalid coordinates. Use manual location entry instead.');
          setGeoLoading(false);
          return;
        }
        setBuyerLocation({
          latitude: lat,
          longitude: lng,
          label: 'Your Current Location (Browser GPS)',
          source: 'gps',
          updatedAtMs: Date.now(),
        });
        setGeoLoading(false);
        void lookupAddressForCoords(lat, lng);
      },
      (err) => {
        setGeoError(mapGeolocationError(err));
        setGeoLoading(false);
      },
      {
        enableHighAccuracy: false,
        timeout: 10_000,
        maximumAge: 60_000,
      },
    );
  }, [lookupAddressForCoords]);

  const setManualLocation = useCallback(
    (input: { latitude: number; longitude: number; label: string; lookupAddress?: boolean }) => {
      if (!isValidCoordinatePair(input.latitude, input.longitude)) {
        setGeoError('Enter valid latitude (-90 to 90) and longitude (-180 to 180).');
        return;
      }
      const lat = Math.round(input.latitude * 1_000_000) / 1_000_000;
      const lng = Math.round(input.longitude * 1_000_000) / 1_000_000;
      setGeoError('');
      setAddressSavedMessage('');
      setBuyerLocation({
        latitude: lat,
        longitude: lng,
        label: input.label.trim() || 'Manual Buyer Location',
        source: 'manual',
        updatedAtMs: Date.now(),
      });
      if (input.lookupAddress) {
        void lookupAddressForCoords(lat, lng);
      }
    },
    [lookupAddressForCoords],
  );

  const saveConfirmedAddress = useCallback(
    async (draft: Omit<StructuredAddress, 'formattedAddress'> & { formattedAddress?: string; latitude?: number | null; longitude?: number | null }) => {
      const clean = {
        place: (draft.place || '').trim(),
        mandal: (draft.mandal || '').trim(),
        district: (draft.district || '').trim(),
        state: (draft.state || '').trim(),
        pincode: (draft.pincode || '').trim(),
        country: (draft.country || '').trim(),
      };
      const formattedAddress =
        formatStructuredAddress(clean) || (draft.formattedAddress || '').trim();
      if (!formattedAddress) {
        throw new Error('Enter at least your Place, District, State, or full address before confirming.');
      }
      const lat =
        typeof draft.latitude === 'number' && Number.isFinite(draft.latitude)
          ? draft.latitude
          : buyerLocation?.latitude ?? null;
      const lng =
        typeof draft.longitude === 'number' && Number.isFinite(draft.longitude)
          ? draft.longitude
          : buyerLocation?.longitude ?? null;
      const fullAddress: StructuredAddress = { ...clean, formattedAddress };
      setSavingAddress(true);
      setAddressError('');
      setAddressSavedMessage('');
      try {
        if (profile?.role === 'buyer') {
          const res = await updateMyBuyerAddress({
            ...fullAddress,
            ...(lat !== null && lng !== null ? { latitude: lat, longitude: lng } : {}),
          });
          setConfirmedAddress(res.deliveryAddress);
          setResolvedAddress(res.deliveryAddress);
          await refreshProfile();
          setAddressSavedMessage('Delivery address & coordinates saved to your buyer profile.');
          return res.deliveryAddress;
        }
        setConfirmedAddress(fullAddress);
        setResolvedAddress(fullAddress);
        setAddressSavedMessage('Delivery address confirmed for this session.');
        return fullAddress;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to save confirmed delivery address.';
        setAddressError(msg);
        throw err;
      } finally {
        setSavingAddress(false);
      }
    },
    [profile?.role, refreshProfile, buyerLocation?.latitude, buyerLocation?.longitude],
  );

  const clearBuyerLocation = useCallback(() => {
    setBuyerLocation(null);
    setGeoError('');
    setResolvedAddress(null);
    setAddressError('');
    setAddressSavedMessage('');
  }, []);

  return (
    <BuyerLocationContext.Provider
      value={{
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
      }}
    >
      {children}
    </BuyerLocationContext.Provider>
  );
};

export function useBuyerLocation(): BuyerLocationContextValue {
  const ctx = useContext(BuyerLocationContext);
  if (!ctx) {
    throw new Error('useBuyerLocation must be used inside BuyerLocationProvider');
  }
  return ctx;
}
