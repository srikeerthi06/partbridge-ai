import React, { useEffect, useMemo, useState } from 'react';
import { Activity, Clock, MapPin, Radio, ShieldCheck } from 'lucide-react';
import { haversineDistanceKm, NAGPUR_CENTER } from '../utils/distance';
import { searchCatalogue, type CatalogueResult } from '../firebase/functions';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { SITE_UI_STRINGS } from '../utils/siteTranslations';

interface CorridorHub {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  svgX: number;
  svgY: number;
  demoPreviewMin: number;
  zoneTag: string;
}

const NAGPUR_HUBS: readonly CorridorHub[] = [
  {
    id: 'hingna-midc',
    name: 'Hingna MIDC',
    latitude: 21.1068,
    longitude: 78.9830,
    svgX: 255,
    svgY: 225,
    demoPreviewMin: 18,
    zoneTag: 'Precision Engineering & Bearings',
  },
  {
    id: 'wadi',
    name: 'Wadi Industrial',
    latitude: 21.1497,
    longitude: 79.0022,
    svgX: 270,
    svgY: 165,
    demoPreviewMin: 26,
    zoneTag: 'Machinery & Hydraulics Hub',
  },
  {
    id: 'kalmeshwar',
    name: 'Kalmeshwar',
    latitude: 21.2314,
    longitude: 78.9182,
    svgX: 160,
    svgY: 96,
    demoPreviewMin: 35,
    zoneTag: 'Motors & Industrial Drives',
  },
  {
    id: 'butibori-midc',
    name: 'Butibori MIDC',
    latitude: 20.9225,
    longitude: 78.9997,
    svgX: 275,
    svgY: 345,
    demoPreviewMin: 42,
    zoneTag: 'Heavy Fabrication & Assemblies',
  },
  {
    id: 'kamptee-road',
    name: 'Kamptee Road',
    latitude: 21.1965,
    longitude: 79.1398,
    svgX: 465,
    svgY: 120,
    demoPreviewMin: 24,
    zoneTag: 'Valves, Logistics & Warehouse',
  },
];

const CENTER_SVG = { x: 375, y: 175 };

function formatIstTime(date: Date): string {
  return date.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const LiveSupplierRadar: React.FC = () => {
  const { profile } = useAuth();
  const { language } = useLanguage();
  const t = SITE_UI_STRINGS[language] ?? SITE_UI_STRINGS['en-IN'];

  const [selectedHubId, setSelectedHubId] = useState<string>(NAGPUR_HUBS[0].id);
  const [hoveredHubId, setHoveredHubId] = useState<string | null>(null);
  const [radiusKm, setRadiusKm] = useState<number>(25);
  const [mode, setMode] = useState<'simulate' | 'live'>('simulate');
  const [istClock, setIstClock] = useState<string>(() => formatIstTime(new Date()));
  const [liveResults, setLiveResults] = useState<CatalogueResult[] | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setIstClock(formatIstTime(new Date()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const canQueryLive = Boolean(profile && profile.role === 'buyer');

  useEffect(() => {
    if (mode !== 'live' || !canQueryLive) {
      setLiveResults(null);
      return;
    }
    let cancelled = false;
    setLiveLoading(true);
    void searchCatalogue({ keywords: 'bearing', limit: 20 })
      .then((res) => {
        if (!cancelled) {
          setLiveResults(Array.isArray(res.results) ? res.results : []);
        }
      })
      .catch(() => {
        if (!cancelled) setLiveResults([]);
      })
      .finally(() => {
        if (!cancelled) setLiveLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, canQueryLive]);

  const hubsWithDistance = useMemo(() => {
    return NAGPUR_HUBS.map((hub) => {
      const distanceKm = haversineDistanceKm(NAGPUR_CENTER, {
        latitude: hub.latitude,
        longitude: hub.longitude,
      });
      const matchingLiveCount =
        mode === 'live' && liveResults
          ? liveResults.filter((item) => {
              if (typeof item.latitude !== 'number' || typeof item.longitude !== 'number') return false;
              const dToHub = haversineDistanceKm(
                { latitude: hub.latitude, longitude: hub.longitude },
                { latitude: item.latitude, longitude: item.longitude },
              );
              return dToHub <= 12;
            }).length
          : null;

      return {
        ...hub,
        distanceKm,
        inRadius: distanceKm <= radiusKm,
        matchingLiveCount,
      };
    }).sort((a, b) => a.distanceKm - b.distanceKm);
  }, [radiusKm, mode, liveResults]);

  const activeHub =
    hubsWithDistance.find((h) => h.id === (hoveredHubId || selectedHubId)) ||
    hubsWithDistance[0];

  const isLiveDataActive = mode === 'live' && canQueryLive && liveResults !== null;

  return (
    <section
      id="live-network"
      className="relative z-10 py-16 sm:py-20 px-4 sm:px-6 lg:px-8"
    >
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#06B6D4]/30 bg-[#06B6D4]/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#06B6D4]">
              <Radio className="h-3.5 w-3.5" />
              {isLiveDataActive ? 'Verified Buyer Session Query' : 'Demo Simulation • Nagpur Blueprint'}
            </span>
            <h2 className="text-2xl sm:text-4xl font-extrabold font-display tracking-tight">
              {t.radarSection.heading}
            </h2>
            <p className="text-sm text-slate-400">
              {t.radarSection.subtitle}
            </p>
          </div>
        </div>

        {/* Dark Architectural Blueprint Container (#071426) */}
        <div
          className="rounded-3xl border border-[#06B6D4]/25 bg-[#071426] text-white shadow-2xl overflow-hidden flex flex-col lg:flex-row"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(6, 182, 212, 0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(6, 182, 212, 0.06) 1px, transparent 1px)',
            backgroundSize: '36px 36px',
          }}
        >
          {/* Left 65% — Interactive Industrial Corridor Blueprint Map */}
          <div className="lg:w-[65%] relative p-5 sm:p-6 border-b lg:border-b-0 lg:border-r border-[#06B6D4]/20 flex flex-col justify-between gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tech text-[#06B6D4]">
              <span>GRID REF · 21.1458° N, 79.0882° E · NAGPUR CORRIDOR</span>
              <span className="rounded border border-[#F97316]/40 bg-[#F97316]/15 px-2 py-0.5 text-[#F97316]">
                {isLiveDataActive ? 'LIVE BUYER QUERY' : 'DEMO SIMULATION'}
              </span>
            </div>

            <div className="relative w-full aspect-[16/10] min-h-[260px] rounded-2xl border border-[#06B6D4]/20 bg-[#050E1B]/80 overflow-hidden">
              <svg
                viewBox="0 0 600 390"
                className="h-full w-full"
                role="img"
                aria-label="Nagpur industrial corridor blueprint radar map"
              >
                <defs>
                  <radialGradient id="radarSweepGrad" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="rgba(6, 182, 212, 0.22)" />
                    <stop offset="100%" stopColor="rgba(6, 182, 212, 0)" />
                  </radialGradient>
                </defs>

                {/* Coordinate axis ticks along blueprint borders */}
                {[100, 200, 300, 400, 500].map((tx) => (
                  <g key={`tx-${tx}`}>
                    <line x1={tx} y1="0" x2={tx} y2="8" stroke="rgba(6,182,212,0.45)" strokeWidth="1" />
                    <line x1={tx} y1="382" x2={tx} y2="390" stroke="rgba(6,182,212,0.45)" strokeWidth="1" />
                  </g>
                ))}
                {[80, 160, 240, 320].map((ty) => (
                  <g key={`ty-${ty}`}>
                    <line x1="0" y1={ty} x2="8" y2={ty} stroke="rgba(6,182,212,0.45)" strokeWidth="1" />
                    <line x1="592" y1={ty} x2="600" y2={ty} stroke="rgba(6,182,212,0.45)" strokeWidth="1" />
                  </g>
                ))}

                {/* Concentric Radar Sweep Circles centered on Nagpur */}
                {[65, 130, 195].map((r) => (
                  <circle
                    key={`rad-${r}`}
                    cx={CENTER_SVG.x}
                    cy={CENTER_SVG.y}
                    r={r}
                    fill="none"
                    stroke="rgba(6, 182, 212, 0.2)"
                    strokeDasharray="4 6"
                  />
                ))}

                {/* Dynamic radius ring proportional to slider (5-50 km) */}
                <circle
                  cx={CENTER_SVG.x}
                  cy={CENTER_SVG.y}
                  r={Math.max(40, (radiusKm / 50) * 195)}
                  fill="url(#radarSweepGrad)"
                  stroke="#06B6D4"
                  strokeWidth="1.2"
                  strokeOpacity="0.65"
                />

                {/* Glowing Amber & Cyan Supply Corridor Routes */}
                {hubsWithDistance.map((hub) => {
                  const selected = hub.id === activeHub.id;
                  const activeStroke = hub.inRadius
                    ? selected
                      ? '#F97316'
                      : '#06B6D4'
                    : 'rgba(148, 163, 184, 0.25)';
                  return (
                    <path
                      key={`route-${hub.id}`}
                      d={`M ${CENTER_SVG.x} ${CENTER_SVG.y} Q ${(CENTER_SVG.x + hub.svgX) / 2} ${
                        Math.min(CENTER_SVG.y, hub.svgY) - 24
                      } ${hub.svgX} ${hub.svgY}`}
                      fill="none"
                      stroke={activeStroke}
                      strokeWidth={selected ? 2.4 : 1.5}
                      strokeDasharray={hub.inRadius ? 'none' : '4 5'}
                    />
                  );
                })}

                {/* Central Nagpur Buyer Hub */}
                <g transform={`translate(${CENTER_SVG.x}, ${CENTER_SVG.y})`}>
                  <circle r="11" fill="rgba(6, 182, 212, 0.22)" />
                  <circle r="5" fill="#06B6D4" />
                  <text
                    x="12"
                    y="4"
                    fill="#E2E8F0"
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Nagpur Center
                  </text>
                </g>

                {/* Interactive Industrial Hub Nodes */}
                {hubsWithDistance.map((hub) => {
                  const selected = hub.id === activeHub.id;
                  return (
                    <g
                      key={hub.id}
                      transform={`translate(${hub.svgX}, ${hub.svgY})`}
                      onClick={() => setSelectedHubId(hub.id)}
                      onMouseEnter={() => setHoveredHubId(hub.id)}
                      onMouseLeave={() => setHoveredHubId(null)}
                      className="cursor-pointer"
                      role="button"
                      tabIndex={0}
                      aria-label={`${hub.name} corridor hub`}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedHubId(hub.id);
                        }
                      }}
                    >
                      {hub.inRadius && (
                        <circle
                          r={selected ? 18 : 13}
                          fill={selected ? 'rgba(249, 115, 22, 0.24)' : 'rgba(6, 182, 212, 0.16)'}
                        />
                      )}
                      <circle
                        r={selected ? 6.5 : 5}
                        fill={hub.inRadius ? (selected ? '#F97316' : '#06B6D4') : '#475569'}
                        stroke="#071426"
                        strokeWidth="1.5"
                      />
                      <text
                        x={hub.svgX > 360 ? -12 : 11}
                        y="4"
                        textAnchor={hub.svgX > 360 ? 'end' : 'start'}
                        fill={selected ? '#F97316' : hub.inRadius ? '#F8FAFC' : '#64748B'}
                        fontSize="11"
                        fontWeight={selected ? '700' : '500'}
                        fontFamily="Inter, sans-serif"
                      >
                        {hub.name}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Selected Hub Information Panel */}
            <div className="rounded-2xl border border-[#06B6D4]/25 bg-slate-950/75 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[#F97316]" />
                  <span className="font-bold text-sm text-white">{activeHub.name}</span>
                  <span className="font-mono-tech text-[11px] text-[#06B6D4]">
                    ({activeHub.latitude.toFixed(4)}° N, {activeHub.longitude.toFixed(4)}° E)
                  </span>
                </div>
                <p className="mt-1 text-slate-400">
                  {activeHub.zoneTag} · {activeHub.distanceKm.toFixed(1)} km straight-line from Nagpur Center
                </p>
              </div>
              <div className="flex flex-wrap gap-3 shrink-0 font-mono-tech">
                <div className="rounded-lg border border-white/10 bg-[#071426] px-3 py-1.5">
                  <span className="block text-[10px] text-slate-400">{t.radarSection.verifiedCountLabel}</span>
                  <span className="text-white">
                    {isLiveDataActive
                      ? `${activeHub.matchingLiveCount ?? 0} verified match(es)`
                      : 'Data Not Available (Demo)'}
                  </span>
                </div>
                <div className="rounded-lg border border-white/10 bg-[#071426] px-3 py-1.5">
                  <span className="block text-[10px] text-slate-400">{t.radarSection.avgDispatchLabel}</span>
                  <span className="text-[#F97316]">
                    {isLiveDataActive ? 'Data Not Available' : `~${activeHub.demoPreviewMin} min (Demo)`}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right 35% — Live Telemetry Panel */}
          <div className="lg:w-[35%] p-5 sm:p-6 bg-slate-950/60 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              {/* Live IST Clock */}
              <div className="rounded-2xl border border-[#06B6D4]/25 bg-[#071426] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-mono-tech text-[#06B6D4] tracking-wider">
                  <span className="flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" />
                    {t.radarSection.istLabel} — {istClock}
                  </span>
                  <Activity className="h-3.5 w-3.5 text-[#F97316]" />
                </div>
                <p className="text-xs text-slate-300">
                  {isLiveDataActive
                    ? 'Connected to authenticated buyer catalogue search'
                    : t.radarSection.statusSim}
                </p>
              </div>

              {/* Live / Simulate Flow Toggle */}
              <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#071426] p-1">
                <button
                  type="button"
                  onClick={() => setMode('simulate')}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${
                    mode === 'simulate' ? 'bg-[#F97316] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t.radarSection.modeSim}
                </button>
                <button
                  type="button"
                  onClick={() => setMode('live')}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${
                    mode === 'live' ? 'bg-[#06B6D4] text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t.radarSection.modeLive}
                </button>
              </div>

              {mode === 'live' && !canQueryLive && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{t.radarSection.dataNotice}</span>
                </div>
              )}

              {liveLoading && (
                <p className="font-mono-tech text-xs text-[#06B6D4]">Querying verified catalogue…</p>
              )}

              {/* Interactive Radius Scrubber (5 km – 50 km) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="radar-radius-slider" className="font-medium text-slate-300">
                    {t.radarSection.radiusLabel}
                  </label>
                  <span className="font-mono-tech font-bold text-[#F97316]">{radiusKm} km</span>
                </div>
                <input
                  id="radar-radius-slider"
                  type="range"
                  min={5}
                  max={50}
                  step={5}
                  value={radiusKm}
                  onChange={(e) => setRadiusKm(Number(e.target.value))}
                  className="w-full accent-[#F97316] cursor-pointer"
                />
                <div className="flex justify-between font-mono-tech text-[10px] text-slate-500">
                  <span>5 km</span>
                  <span>25 km</span>
                  <span>50 km</span>
                </div>
              </div>

              {/* Nearest Dispatch Hubs List */}
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {t.radarSection.hubsHeading}
                </p>
                <div className="space-y-2">
                  {hubsWithDistance.map((hub) => {
                    const selected = hub.id === activeHub.id;
                    return (
                      <button
                        key={hub.id}
                        type="button"
                        onClick={() => setSelectedHubId(hub.id)}
                        className={`w-full flex items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition cursor-pointer ${
                          selected
                            ? 'border-[#F97316]/60 bg-[#F97316]/15 text-white'
                            : hub.inRadius
                              ? 'border-white/10 bg-[#071426] text-slate-200 hover:border-[#06B6D4]/40'
                              : 'border-white/5 bg-[#071426]/40 text-slate-500'
                        }`}
                      >
                        <div>
                          <span className="font-semibold block">{hub.name}</span>
                          <span className="font-mono-tech text-[10px] text-[#06B6D4]">
                            {hub.distanceKm.toFixed(1)} km · {hub.inRadius ? 'In radius' : 'Outside radius'}
                          </span>
                        </div>
                        <span className="font-mono-tech text-[11px] text-slate-300">
                          {isLiveDataActive ? `${hub.matchingLiveCount ?? 0} match` : `~${hub.demoPreviewMin} min (Demo)`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
