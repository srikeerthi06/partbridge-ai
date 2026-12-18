import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ExternalLink, MapPin } from 'lucide-react';
import {
  NAGPUR_CENTER,
  buildOpenStreetMapDirectionsUrl,
  formatDistanceKm,
  isValidCoordinatePair,
  type Coordinates,
} from '../utils/distance';

export interface MapSupplierPin {
  listingId: string;
  companyName: string;
  address: string;
  partLabel?: string;
  availabilityLabel?: string;
  latitude: number;
  longitude: number;
  distanceKm: number | null;
}

interface NagpurMapProps {
  mode: 'picker' | 'results';
  buyerLocation?: Coordinates & { label?: string } | null;
  pickedLocation?: Coordinates | null;
  onPickLocation?: (coords: Coordinates) => void;
  suppliers?: MapSupplierPin[];
  focusedSupplierId?: string | null;
  heightClassName?: string;
}

function makePinIcon(colorHex: string, ringHex: string, text: string): L.DivIcon {
  return L.divIcon({
    className: 'partbridge-osm-pin',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9999px;background:${colorHex};border:2px solid ${ringHex};color:#fff;font-size:11px;font-weight:700;box-shadow:0 4px 10px rgba(0,0,0,0.45);">${text}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const NagpurMap: React.FC<NagpurMapProps> = ({
  mode,
  buyerLocation = null,
  pickedLocation = null,
  onPickLocation,
  suppliers = [],
  focusedSupplierId = null,
  heightClassName = 'h-72',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const markerByIdRef = useRef<Map<string, L.Marker>>(new Map());
  const onPickRef = useRef(onPickLocation);
  const [tileWarning, setTileWarning] = useState(false);

  onPickRef.current = onPickLocation;

  const validSuppliers = useMemo(
    () => suppliers.filter((s) => isValidCoordinatePair(s.latitude, s.longitude)),
    [suppliers],
  );

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initialCenter: [number, number] =
      pickedLocation && isValidCoordinatePair(pickedLocation.latitude, pickedLocation.longitude)
        ? [pickedLocation.latitude, pickedLocation.longitude]
        : buyerLocation && isValidCoordinatePair(buyerLocation.latitude, buyerLocation.longitude)
          ? [buyerLocation.latitude, buyerLocation.longitude]
          : [NAGPUR_CENTER.latitude, NAGPUR_CENTER.longitude];

    const map = L.map(el, {
      center: initialCenter,
      zoom: 12,
      zoomControl: false,
    });
    // Place zoom controls in bottom-right so centered popups never collide on narrow mobile viewports.
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    });
    tiles.on('tileerror', () => {
      setTileWarning(true);
    });
    tiles.addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    if (mode === 'picker') {
      map.on('click', (ev: L.LeafletMouseEvent) => {
        onPickRef.current?.({
          latitude: Math.round(ev.latlng.lat * 1_000_000) / 1_000_000,
          longitude: Math.round(ev.latlng.lng * 1_000_000) / 1_000_000,
        });
      });
    }

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 150);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      markerByIdRef.current.clear();
    };
  }, [mode]);

  // Render markers and fit bounds whenever locations update
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    markerByIdRef.current.clear();
    map.invalidateSize();

    const points: [number, number][] = [];

    if (mode === 'picker') {
      if (pickedLocation && isValidCoordinatePair(pickedLocation.latitude, pickedLocation.longitude)) {
        const pt: [number, number] = [pickedLocation.latitude, pickedLocation.longitude];
        points.push(pt);
        L.marker(pt, { icon: makePinIcon('#875BFF', '#E9D5FF', 'S') })
          .bindPopup(
            `<div style="color:#0f172a;font-size:12px;max-width:210px;"><strong>Selected Shop Location</strong><br/>${pickedLocation.latitude.toFixed(5)}, ${pickedLocation.longitude.toFixed(5)}</div>`,
            { maxWidth: 220, autoPanPaddingTopLeft: L.point(16, 16), autoPanPaddingBottomRight: L.point(48, 48) },
          )
          .addTo(group)
          .openPopup();
        map.setView(pt, Math.max(map.getZoom(), 13));
      } else {
        map.setView([NAGPUR_CENTER.latitude, NAGPUR_CENTER.longitude], 12);
      }
      return;
    }

    if (buyerLocation && isValidCoordinatePair(buyerLocation.latitude, buyerLocation.longitude)) {
      const bPt: [number, number] = [buyerLocation.latitude, buyerLocation.longitude];
      points.push(bPt);
      L.marker(bPt, { icon: makePinIcon('#2563EB', '#BAE6FD', 'B') })
        .bindPopup(
          `<div style="color:#0f172a;font-size:12px;max-width:210px;"><strong>${escapeHtml(buyerLocation.label || 'Buyer Location')}</strong><br/>${buyerLocation.latitude.toFixed(5)}, ${buyerLocation.longitude.toFixed(5)}</div>`,
          { maxWidth: 220, autoPanPaddingTopLeft: L.point(16, 16), autoPanPaddingBottomRight: L.point(48, 48) },
        )
        .addTo(group);
    }

    validSuppliers.forEach((sup, idx) => {
      const sPt: [number, number] = [sup.latitude, sup.longitude];
      points.push(sPt);
      const isFocused = focusedSupplierId === sup.listingId;
      const directionsUrl = buildOpenStreetMapDirectionsUrl(
        { latitude: sup.latitude, longitude: sup.longitude },
        buyerLocation,
      );
      const distText =
        sup.distanceKm !== null
          ? `${formatDistanceKm(sup.distanceKm)} (approx. straight-line)`
          : buyerLocation
            ? 'Location not available'
            : 'Set buyer location to compute distance';

      const popupHtml = [
        `<div style="color:#0f172a;font-size:12px;line-height:1.45;max-width:220px;">`,
        `<strong>${escapeHtml(sup.companyName)}</strong>`,
        `<div style="color:#334155;margin-top:2px;">${escapeHtml(sup.address)}</div>`,
        sup.partLabel ? `<div style="margin-top:4px;font-weight:600;">${escapeHtml(sup.partLabel)}</div>` : '',
        sup.availabilityLabel ? `<div style="color:#0369A1;">Stock: ${escapeHtml(sup.availabilityLabel)}</div>` : '',
        `<div style="margin-top:3px;color:#0F766E;font-weight:600;">Distance: ${escapeHtml(distText)}</div>`,
        `<a href="${escapeHtml(directionsUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:6px;color:#2563EB;font-weight:600;text-decoration:underline;">Open Directions in OpenStreetMap ↗</a>`,
        `</div>`,
      ].join('');

      const marker = L.marker(sPt, {
        icon: makePinIcon(isFocused ? '#00A8CC' : '#10B981', '#FFFFFF', String(idx + 1)),
      })
        .bindPopup(popupHtml, {
          maxWidth: 230,
          autoPanPaddingTopLeft: L.point(16, 16),
          autoPanPaddingBottomRight: L.point(48, 48),
        })
        .addTo(group);

      markerByIdRef.current.set(sup.listingId, marker);

      if (isFocused && buyerLocation && isValidCoordinatePair(buyerLocation.latitude, buyerLocation.longitude)) {
        L.polyline([[buyerLocation.latitude, buyerLocation.longitude], sPt], {
          color: '#38BDF8',
          weight: 2,
          dashArray: '6 6',
        }).addTo(group);
      }
    });

    if (focusedSupplierId && markerByIdRef.current.has(focusedSupplierId)) {
      const m = markerByIdRef.current.get(focusedSupplierId)!;
      map.setView(m.getLatLng(), 14);
      m.openPopup();
    } else if (points.length === 1) {
      map.setView(points[0], 13);
    } else if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), { padding: [36, 36], maxZoom: 14 });
    } else {
      map.setView([NAGPUR_CENTER.latitude, NAGPUR_CENTER.longitude], 12);
    }
  }, [mode, buyerLocation, pickedLocation, validSuppliers, focusedSupplierId]);

  const focusedSupplier = validSuppliers.find((s) => s.listingId === focusedSupplierId) || null;

  return (
    <div className="space-y-2">
      <div
        className={`relative w-full overflow-hidden rounded-xl border border-white/15 bg-[#0C1324] ${heightClassName}`}
      >
        <div ref={containerRef} className="h-full w-full z-0" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9AA9C2]">
        <span className="inline-flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 text-[#00D5FF]" />
          {mode === 'picker'
            ? 'Click anywhere on the OpenStreetMap Nagpur map to set your shop pin (optional).'
            : 'Map data © OpenStreetMap contributors (ODbL). Blue = Buyer, Green = Suppliers.'}
        </span>
        {focusedSupplier && (
          <a
            href={buildOpenStreetMapDirectionsUrl(
              { latitude: focusedSupplier.latitude, longitude: focusedSupplier.longitude },
              buyerLocation,
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[#00D5FF] hover:underline font-semibold"
          >
            <span>Directions to {focusedSupplier.companyName}</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
      {tileWarning && (
        <p className="text-[11px] text-amber-300">
          OpenStreetMap map tiles could not be loaded (offline or blocked network); markers and coordinates remain active.
        </p>
      )}
    </div>
  );
};
