import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Compass,
  Layers,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  checkReducedMotionPreference,
  createAxialPumpAssembly,
  createExplodedBearingAssembly,
  createIndustrialMotor,
  createIndustrialPalette,
  createPrecisionGear,
  createSolenoidValveAssembly,
  disposeThreeHierarchy,
  getAdaptiveThreeQuality,
} from './three/industrialParts3D';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { SITE_UI_STRINGS } from '../utils/siteTranslations';

export type OrbitalCategoryKey = 'bearings' | 'motors' | 'hydraulics' | 'gears' | 'valves';

export interface OrbitalPartConfig {
  id: OrbitalCategoryKey;
  editorialWord: string;
  productName: string;
  specHeadlineLine1: string;
  specHeadlineLine2: string;
  partCode: string;
  brandHint: string;
  machineHint: string;
  bgColor: string;
  accentColor: string;
  techSpecs: string[];
}

export const ORBITAL_PARTS: readonly OrbitalPartConfig[] = [
  {
    id: 'bearings',
    editorialWord: 'BEARINGS',
    productName: 'SKF-6205 Deep Groove',
    specHeadlineLine1: 'Precision radial & axial',
    specHeadlineLine2: 'high-RPM bearing assembly',
    partCode: 'SKF-6205-2RS',
    brandHint: 'SKF',
    machineHint: 'HAAS-VF2 Spindle',
    bgColor: '#0B2822',
    accentColor: '#10B981',
    techSpecs: [
      '25 mm inner bore · 52 mm OD reference',
      'Dual-lip nitrile contact seal geometry',
      'Chrome steel rolling elements & cage',
    ],
  },
  {
    id: 'motors',
    editorialWord: 'MOTORS',
    productName: '3-Phase AC Induction 15kW',
    specHeadlineLine1: 'Industrial continuous-duty',
    specHeadlineLine2: 'finned stator induction drive',
    partCode: 'IEC-3P-15KW',
    brandHint: 'Siemens / ABB Class',
    machineHint: 'Conveyor & Pump Drive',
    bgColor: '#0F172A',
    accentColor: '#06B6D4',
    techSpecs: [
      'TEFC aluminum-finned cooling enclosure',
      'Flange mount + keyed chrome drive shaft',
      'Top terminal junction box & collar',
    ],
  },
  {
    id: 'hydraulics',
    editorialWord: 'HYDRAULICS',
    productName: 'High-Pressure Axial Pump',
    specHeadlineLine1: 'Heavy-duty variable displacement',
    specHeadlineLine2: 'hydraulic axial piston unit',
    partCode: 'AXP-350-HD',
    brandHint: 'Bosch Rexroth Class',
    machineHint: 'CNC Press & Hydraulic Power Pack',
    bgColor: '#431407',
    accentColor: '#F97316',
    techSpecs: [
      '7 hardened chrome axial pistons',
      'Cast steel flange mounting collar',
      'Twin high-pressure manifold ports',
    ],
  },
  {
    id: 'gears',
    editorialWord: 'GEARS',
    productName: 'CNC Helical Gearbox Assembly',
    specHeadlineLine1: 'Matched high-torque spur',
    specHeadlineLine2: '& pinion reduction transmission',
    partCode: 'GHG-18T-12P',
    brandHint: 'Bonfiglioli Class',
    machineHint: 'Rotary Indexer & Milling Head',
    bgColor: '#3B0A16',
    accentColor: '#F43F5E',
    techSpecs: [
      '18-tooth primary + 12-tooth meshing pinion',
      'Weight-relieved bolted collar hub',
      'Coupled alloy transmission housing',
    ],
  },
  {
    id: 'valves',
    editorialWord: 'VALVES',
    productName: 'Pneumatic Solenoid Actuator',
    specHeadlineLine1: 'Fast-response directional',
    specHeadlineLine2: 'pneumatic solenoid valve block',
    partCode: 'PSV-5/2-24V',
    brandHint: 'Festo / SMC Class',
    machineHint: 'Robotic Cell & Air Manifold',
    bgColor: '#0C1E3E',
    accentColor: '#38BDF8',
    techSpecs: [
      'Machined multi-port pneumatic manifold',
      'Electromagnetic 24V solenoid coil tower',
      'Manual override plunger & regulator dial',
    ],
  },
];

export const OrbitalPartsShowcase: React.FC = () => {
  const navigate = useNavigate();
  const { language } = useLanguage();
  const { isDay } = useTheme();
  const t = SITE_UI_STRINGS[language] ?? SITE_UI_STRINGS['en-IN'];

  const [activeIndex, setActiveIndex] = useState(0);
  const [overviewMode, setOverviewMode] = useState(false);
  const [specsExpanded, setSpecsExpanded] = useState(false);
  const [webglError, setWebglError] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const activeIdxRef = useRef(activeIndex);
  const overviewRef = useRef(overviewMode);
  const isVisibleRef = useRef(true);
  const dragDeltaRef = useRef({ active: false, startX: 0, rotOffset: 0 });
  const targetAngleRef = useRef(0);
  const clickablesRef = useRef<Array<{ index: number; object: THREE.Object3D }>>([]);

  activeIdxRef.current = activeIndex;
  overviewRef.current = overviewMode;

  const currentPart = ORBITAL_PARTS[activeIndex];

  const selectCategory = (idx: number) => {
    const normalized = ((idx % ORBITAL_PARTS.length) + ORBITAL_PARTS.length) % ORBITAL_PARTS.length;
    setActiveIndex(normalized);
  };

  useEffect(() => {
    const sectionEl = sectionRef.current;
    if (!sectionEl || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        isVisibleRef.current = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 },
    );
    obs.observe(sectionEl);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;

    const quality = getAdaptiveThreeQuality(window.innerWidth);
    let reducedMotion = checkReducedMotionPreference();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !quality.isMobile,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(true);
      return;
    }

    const width = container.clientWidth || 680;
    const height = container.clientHeight || 520;
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(quality.pixelRatio, 1.8));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 60);
    camera.position.set(0, 1.15, 5.2);
    camera.lookAt(0, 0, 0);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 1.1;
    roomEnv.dispose();
    pmrem.dispose();

    const palette = createIndustrialPalette();
    scene.add(new THREE.AmbientLight(0xe2e8f0, 0.72));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.8);
    keyLight.position.set(4.5, 6.5, 5.5);
    const amberRim = new THREE.PointLight(0xf97316, 10, 18, 1.4);
    amberRim.position.set(-4.0, 2.0, 3.2);
    const cyanFill = new THREE.PointLight(0x06b6d4, 9, 18, 1.4);
    cyanFill.position.set(4.2, -1.6, 2.8);
    scene.add(keyLight, amberRim, cyanFill);

    const carouselDisc = new THREE.Group();
    scene.add(carouselDisc);

    // Subtle concentric orbital base disc visible clearly in Overview mode
    const discRing = new THREE.Mesh(
      new THREE.RingGeometry(2.3, 2.38, 84),
      new THREE.MeshBasicMaterial({
        color: 0xf97316,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.35,
      }),
    );
    discRing.rotation.x = Math.PI / 2;
    discRing.position.y = -0.85;
    carouselDisc.add(discRing);

    const bearingRig = createExplodedBearingAssembly(palette, 1.35);
    const motorRig = createIndustrialMotor(palette, 1.05);
    const pumpRig = createAxialPumpAssembly(palette, 1.05);
    const gearGroup = new THREE.Group();
    const bigGear = createPrecisionGear({
      teeth: 18,
      outerRadius: 0.96,
      rootRadius: 0.8,
      boreRadius: 0.26,
      thickness: 0.2,
      material: palette.brushedSteel,
      hubMaterial: palette.darkGunmetal,
    });
    const smallPinion = createPrecisionGear({
      teeth: 11,
      outerRadius: 0.6,
      rootRadius: 0.48,
      boreRadius: 0.16,
      thickness: 0.18,
      material: palette.machinedAlum,
      hubMaterial: palette.darkGunmetal,
      cutouts: 4,
    });
    smallPinion.position.set(1.22, 0.32, 0.06);
    gearGroup.add(bigGear, smallPinion);
    gearGroup.position.set(-0.35, -0.1, 0);

    const gearWrapper = new THREE.Group();
    gearWrapper.add(gearGroup);

    const valveRig = createSolenoidValveAssembly(palette, 1.05);

    const modelRoots: THREE.Group[] = [
      bearingRig.group,
      motorRig.group,
      pumpRig.group,
      gearWrapper,
      valveRig.group,
    ];

    clickablesRef.current = modelRoots.map((obj, index) => ({ index, object: obj }));
    modelRoots.forEach((root) => carouselDisc.add(root));

    // Raycaster for clicking any part inside 3D Orbital Overview mode
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const onPointerDown = (e: PointerEvent) => {
      dragDeltaRef.current = { active: true, startX: e.clientX, rotOffset: targetAngleRef.current };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragDeltaRef.current.active) return;
      const dx = e.clientX - dragDeltaRef.current.startX;
      targetAngleRef.current = dragDeltaRef.current.rotOffset + dx * 0.008;
    };
    const onPointerUp = (e: PointerEvent) => {
      const moved = Math.abs(e.clientX - dragDeltaRef.current.startX);
      if (dragDeltaRef.current.active && moved > 55 && !overviewRef.current) {
        const dir = e.clientX < dragDeltaRef.current.startX ? 1 : -1;
        setActiveIndex(
          (prev) => (prev + dir + ORBITAL_PARTS.length) % ORBITAL_PARTS.length,
        );
      } else if (moved <= 6 && overviewRef.current) {
        const rect = renderer.domElement.getBoundingClientRect();
        ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(modelRoots, true);
        if (hits.length > 0) {
          let node: THREE.Object3D | null = hits[0].object;
          while (node) {
            const match = clickablesRef.current.find((c) => c.object === node);
            if (match) {
              setActiveIndex(match.index);
              setOverviewMode(false);
              break;
            }
            node = node.parent;
          }
        }
      }
      dragDeltaRef.current.active = false;
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || 640;
      const h = container.clientHeight || 480;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    ro?.observe(container);

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => {
      reducedMotion = checkReducedMotionPreference();
    };
    motionQuery.addEventListener('change', onMotion);

    let hidden = typeof document !== 'undefined' && document.hidden;
    const onVis = () => {
      hidden = document.hidden;
    };
    document.addEventListener('visibilitychange', onVis);

    let frameId = 0;
    let clock = 0;
    const orbitRadius = 2.45;
    let overviewBlend = 0;
    let smoothSpin = 0;

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      if (hidden || !isVisibleRef.current) return;

      if (!reducedMotion) {
        clock += 0.016;
      }

      const isOv = overviewRef.current;
      const idx = activeIdxRef.current;
      overviewBlend += ((isOv ? 1 : 0) - overviewBlend) * 0.1;

      // Camera glides smoothly upward & wider for Orbital Overview disc
      const targetCamY = THREE.MathUtils.lerp(0.85, 3.35, overviewBlend);
      const targetCamZ = THREE.MathUtils.lerp(4.9, 6.8, overviewBlend);
      camera.position.y += (targetCamY - camera.position.y) * 0.09;
      camera.position.z += (targetCamZ - camera.position.z) * 0.09;
      camera.lookAt(0, -0.05, 0);

      discRing.material.opacity = 0.14 + overviewBlend * 0.42;

      if (isOv && !reducedMotion) {
        targetAngleRef.current += 0.004;
      }
      smoothSpin += (targetAngleRef.current - smoothSpin) * 0.09;

      // Arrange all 5 models along orbital ring in Overview or spring-focus active part in Single view
      const stepAngle = (Math.PI * 2) / modelRoots.length;
      modelRoots.forEach((root, i) => {
        const isActive = i === idx;
        const orbitAngle = i * stepAngle + smoothSpin - idx * stepAngle;
        const ox = Math.sin(orbitAngle) * orbitRadius * overviewBlend;
        const oz = Math.cos(orbitAngle) * orbitRadius * overviewBlend - orbitRadius * 0.15 * overviewBlend;
        const oy = isActive ? Math.sin(clock * 1.1) * 0.06 : 0;

        root.position.x += (ox - root.position.x) * 0.12;
        root.position.z += (oz - root.position.z) * 0.12;
        root.position.y += (oy - root.position.y) * 0.12;

        const targetScale = isOv
          ? isActive
            ? 0.62
            : 0.48
          : isActive
            ? 1.0
            : 0.001;
        const curScale = root.scale.x + (targetScale - root.scale.x) * 0.14;
        root.scale.setScalar(curScale);
        root.visible = curScale > 0.02;

        if (!reducedMotion && !dragDeltaRef.current.active) {
          root.rotation.y = isOv ? clock * 0.55 + i : smoothSpin * 0.5 + clock * 0.35;
        } else if (dragDeltaRef.current.active) {
          root.rotation.y = smoothSpin;
        }
      });

      if (!reducedMotion) {
        // Live mechanical sub-animations per part
        const explodePulse = 0.16 + 0.18 * (0.5 - 0.5 * Math.cos(clock * 0.9));
        bearingRig.outerRace.position.z = -explodePulse;
        bearingRig.innerRace.position.z = explodePulse;
        bearingRig.ballRing.rotation.z += 0.018;

        motorRig.shaft.rotation.x += 0.05;

        pumpRig.rotorGroup.rotation.x += 0.032;
        pumpRig.pistons.forEach((p, k) => {
          p.position.x = 0.66 + Math.sin(clock * 3.0 + k) * 0.07;
        });

        bigGear.rotation.z += 0.012;
        smallPinion.rotation.z -= 0.012 * (18 / 11);

        valveRig.plunger.position.y = 0.78 + Math.max(0, Math.sin(clock * 2.2)) * 0.08;
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(frameId);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
      motionQuery.removeEventListener('change', onMotion);
      document.removeEventListener('visibilitychange', onVis);
      disposeThreeHierarchy(scene);
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const handleAskBuyerAi = () => {
    const specPayload = {
      modelNumber: currentPart.machineHint,
      partNumber: currentPart.partCode,
      brand: currentPart.brandHint,
      description: `${currentPart.productName} (${currentPart.editorialWord}) — Demo Specification selected from Showcase for user confirmation.`,
    };
    try {
      window.sessionStorage.setItem('partbridge.buyerAiPrefill.v1', JSON.stringify(specPayload));
    } catch {
      // Ignore storage errors.
    }
    const qs = new URLSearchParams({
      q: specPayload.modelNumber,
      part: specPayload.partNumber,
      brand: specPayload.brand,
      desc: specPayload.description,
    }).toString();

    navigate(`/buyer/agent?${qs}`, { state: { prefillSpec: specPayload } });
  };

  const handleWheelStep = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaX) > 25 && !overviewMode) {
      selectCategory(e.deltaX > 0 ? activeIndex + 1 : activeIndex - 1);
    }
  };

  return (
    <section
      ref={sectionRef}
      id="orbital-showcase"
      onWheel={handleWheelStep}
      className="relative min-h-[90vh] w-full overflow-hidden py-16 sm:py-20 px-4 sm:px-6 lg:px-8 flex flex-col justify-between transition-[background] duration-700"
      style={{
        background: `radial-gradient(circle at 55% 48%, ${currentPart.bgColor} 0%, ${
          isDay ? '#CBD5E1' : '#080E1A'
        } 85%)`,
      }}
    >
      {/* Top Bar: Category Pills + Orbital Overview Toggle */}
      <div className="relative z-20 mx-auto w-full max-w-7xl flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {ORBITAL_PARTS.map((part, idx) => {
            const active = idx === activeIndex;
            return (
              <button
                key={part.id}
                type="button"
                onClick={() => selectCategory(idx)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold tracking-wider transition cursor-pointer ${
                  active
                    ? 'bg-[#F97316] text-white shadow-sm'
                    : isDay
                      ? 'bg-white/75 text-slate-800 hover:bg-white border border-slate-900/10'
                      : 'bg-slate-900/65 text-slate-300 hover:text-white border border-white/10'
                }`}
              >
                {part.editorialWord}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setOverviewMode((v) => !v)}
          className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
            overviewMode
              ? 'border-[#06B6D4] bg-[#06B6D4]/20 text-white'
              : isDay
                ? 'border-slate-900/15 bg-white/85 text-slate-900 hover:bg-white'
                : 'border-white/15 bg-slate-900/75 text-slate-200 hover:text-white'
          }`}
        >
          <Compass className="h-3.5 w-3.5 text-[#06B6D4]" />
          <span>{overviewMode ? t.orbital.overviewOff : t.orbital.overviewOn}</span>
        </button>
      </div>

      {/* Massive Editorial Background Typography Behind Floating 3D Assembly */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-20 sm:top-16 flex justify-center overflow-hidden select-none z-0"
      >
        <AnimatePresence mode="wait">
          <motion.span
            key={currentPart.editorialWord}
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: isDay ? 0.16 : 0.12, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -14 }}
            transition={{ duration: 0.45 }}
            className={`font-display font-extrabold tracking-tighter leading-none whitespace-nowrap text-[20vw] sm:text-[15vw] lg:text-[12.5rem] ${
              isDay ? 'text-slate-950' : 'text-white'
            }`}
          >
            {currentPart.editorialWord}
          </motion.span>
        </AnimatePresence>
      </div>

      {/* Center Concentric Orbital Blueprint Stage (Desktop/Tablet Interactive 3D + SVG Rings) */}
      <div className="relative z-10 mx-auto w-full max-w-7xl flex-1 flex flex-col lg:grid lg:grid-cols-12 items-center gap-8 my-6">
        {/* Bottom-Left Editorial Specification Overlay */}
        <div className="lg:col-span-5 order-2 lg:order-1 w-full">
          <div
            className={`rounded-3xl border backdrop-blur-md p-6 sm:p-7 space-y-5 shadow-xl ${
              isDay
                ? 'bg-white/82 border-slate-900/12 text-slate-900'
                : 'bg-slate-900/72 border-white/10 text-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-white"
                style={{ backgroundColor: currentPart.accentColor }}
              >
                <Layers className="h-3 w-3" />
                {currentPart.editorialWord}
              </span>
              <span className="font-mono-tech text-xs text-[#06B6D4]">
                0{activeIndex + 1} / 0{ORBITAL_PARTS.length}
              </span>
            </div>

            <div>
              <h2 className="text-2xl sm:text-3xl font-extrabold font-display tracking-tight leading-tight">
                {currentPart.productName}
              </h2>
              <p className={`mt-1.5 text-sm leading-snug ${isDay ? 'text-slate-700' : 'text-slate-300'}`}>
                {currentPart.specHeadlineLine1}
                <br />
                {currentPart.specHeadlineLine2}
              </p>
            </div>

            {/* Honest Telemetry Grid (Never fabricates stock or delivery guarantees) */}
            <div
              className={`grid grid-cols-3 gap-2 rounded-2xl border p-3 text-xs ${
                isDay ? 'border-slate-900/10 bg-slate-100/80' : 'border-white/10 bg-slate-950/60'
              }`}
            >
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                  {t.orbital.partCodeLabel}
                </span>
                <span className="font-mono-tech font-semibold text-[#F97316]">
                  {currentPart.partCode}
                </span>
              </div>
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                  {t.orbital.leadTimeLabel}
                </span>
                <span className="font-medium">{t.orbital.demoNote}</span>
              </div>
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                  {t.orbital.verifiedStockLabel}
                </span>
                <span className="font-medium">{t.orbital.notAvailable}</span>
              </div>
            </div>

            {specsExpanded && (
              <ul
                className={`space-y-1.5 rounded-2xl border p-3.5 text-xs ${
                  isDay ? 'border-slate-900/10 bg-white/80 text-slate-700' : 'border-white/10 bg-slate-950/50 text-slate-300'
                }`}
              >
                {currentPart.techSpecs.map((line) => (
                  <li key={line} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#06B6D4] shrink-0" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleAskBuyerAi}
                className="inline-flex items-center gap-2 rounded-full bg-[#F97316] hover:bg-[#EA580C] px-5 py-2.5 text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                <Sparkles className="h-4 w-4" />
                <span>{t.orbital.askBuyerAi}</span>
              </button>

              <button
                type="button"
                onClick={() => setSpecsExpanded((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2.5 text-xs font-semibold transition cursor-pointer ${
                  isDay
                    ? 'border-slate-900/15 bg-white/85 text-slate-900 hover:bg-white'
                    : 'border-white/15 bg-white/5 text-white hover:bg-white/10'
                }`}
              >
                <span>{specsExpanded ? t.orbital.hideSpecs : t.orbital.inspectSpecs}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Center/Right Concentric Blueprint Orbit + 3D Stage */}
        <div className="lg:col-span-7 order-1 lg:order-2 relative w-full h-[360px] sm:h-[460px] lg:h-[520px] flex items-center justify-center">
          {/* Concentric SVG Blueprint Rings & Radial Degree Ticks */}
          <svg
            aria-hidden="true"
            viewBox="0 0 500 500"
            className="hidden md:block pointer-events-none absolute inset-0 m-auto w-[430px] h-[430px] lg:w-[490px] lg:h-[490px] opacity-65"
          >
            <circle cx="250" cy="250" r="225" fill="none" stroke="rgba(255,255,255,0.14)" strokeDasharray="4 6" />
            <circle cx="250" cy="250" r="175" fill="none" stroke="rgba(6,182,212,0.28)" strokeWidth="1.2" />
            <circle cx="250" cy="250" r="118" fill="none" stroke="rgba(249,115,22,0.22)" strokeWidth="1" />
            {Array.from({ length: 36 }).map((_, idx) => {
              const angle = (idx / 36) * Math.PI * 2;
              const r1 = idx % 3 === 0 ? 212 : 219;
              const r2 = 225;
              return (
                <line
                  key={idx}
                  x1={250 + Math.cos(angle) * r1}
                  y1={250 + Math.sin(angle) * r1}
                  x2={250 + Math.cos(angle) * r2}
                  y2={250 + Math.sin(angle) * r2}
                  stroke="rgba(255,255,255,0.28)"
                  strokeWidth={idx % 3 === 0 ? 1.5 : 0.8}
                />
              );
            })}
          </svg>

          {/* Clickable Orbital Miniature Part Nodes (Desktop/Tablet) */}
          <div className="hidden md:block pointer-events-none absolute inset-0 m-auto w-[430px] h-[430px] lg:w-[490px] lg:h-[490px] z-20">
            {ORBITAL_PARTS.map((part, idx) => {
              const angleDeg = -90 + idx * (360 / ORBITAL_PARTS.length);
              const rad = (angleDeg * Math.PI) / 180;
              const r = 45;
              const leftPct = 50 + Math.cos(rad) * r;
              const topPct = 50 + Math.sin(rad) * r;
              const active = idx === activeIndex;
              return (
                <button
                  key={part.id}
                  type="button"
                  onClick={() => selectCategory(idx)}
                  aria-label={`Select ${part.editorialWord} (${part.productName})`}
                  style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                  className={`pointer-events-auto -translate-x-1/2 -translate-y-1/2 absolute rounded-full border px-2.5 py-1 text-[10px] font-bold tracking-wider transition cursor-pointer ${
                    active
                      ? 'border-[#F97316] bg-[#F97316] text-white scale-110 shadow-lg'
                      : 'border-white/20 bg-slate-950/75 text-slate-300 hover:border-[#06B6D4] hover:text-white'
                  }`}
                >
                  {part.editorialWord.slice(0, 4)}
                </button>
              );
            })}
          </div>

          {/* 3D Procedural Assembly Canvas */}
          {webglError ? (
            <div className="flex flex-col items-center justify-center rounded-3xl border border-white/15 bg-slate-900/75 p-6 text-center text-xs text-slate-300">
              <ShieldAlert className="h-7 w-7 text-[#F97316] mb-2" />
              <p className="font-semibold text-white">{currentPart.productName}</p>
              <p className="mt-1 text-slate-400">3D WebGL preview is unavailable on this browser.</p>
            </div>
          ) : (
            <div
              ref={stageRef}
              className="h-full w-full cursor-grab active:cursor-grabbing touch-pan-y"
              aria-label={`3D interactive ${currentPart.productName} showcase`}
            />
          )}

          {/* Left / Right Arrow Carousel Controls */}
          <button
            type="button"
            onClick={() => selectCategory(activeIndex - 1)}
            aria-label="Previous spare part"
            className="absolute left-1 sm:left-3 top-1/2 -translate-y-1/2 z-20 rounded-full border border-white/20 bg-slate-950/70 p-2.5 text-white hover:border-[#F97316] hover:text-[#F97316] transition cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => selectCategory(activeIndex + 1)}
            aria-label="Next spare part"
            className="absolute right-1 sm:right-3 top-1/2 -translate-y-1/2 z-20 rounded-full border border-white/20 bg-slate-950/70 p-2.5 text-white hover:border-[#F97316] hover:text-[#F97316] transition cursor-pointer"
          >
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Bottom Indicator Cue */}
      <div className="relative z-20 mx-auto w-full max-w-7xl flex items-center justify-center">
        <p className="font-mono-tech text-[11px] uppercase tracking-[0.22em] text-slate-300/80">
          {t.orbital.exploreCue}
        </p>
      </div>
    </section>
  );
};
