import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RotateCcw, Layers, ShieldAlert } from 'lucide-react';
import {
  checkReducedMotionPreference,
  createExplodedBearingAssembly,
  createIndustrialMotor,
  createIndustrialPalette,
  createPrecisionGear,
  disposeThreeHierarchy,
  getAdaptiveThreeQuality,
} from './industrialParts3D';

export type ExplorerPartKey = 'bearing' | 'gear' | 'motor';

interface SubPartSpec {
  id: string;
  label: string;
  spec: string;
}

interface PartSpecConfig {
  key: ExplorerPartKey;
  title: string;
  code: string;
  summary: string;
  subParts: SubPartSpec[];
}

const PART_SPECS: Record<ExplorerPartKey, PartSpecConfig> = {
  bearing: {
    key: 'bearing',
    title: 'Precision Deep-Groove Ball Bearing',
    code: 'REF-6205-2RS',
    summary: 'Chrome alloy raceways, 12 hardened steel rolling elements, copper retainer cage, and shaft seal.',
    subParts: [
      { id: 'outer', label: 'Outer Raceway Ring', spec: 'Precision ground bearing steel outer track' },
      { id: 'balls', label: 'Rolling Balls & Cage', spec: '12 chrome spheres in copper-bronze retainer' },
      { id: 'inner', label: 'Inner Bore & Seal', spec: 'Machined inner raceway with cyan seal lip' },
    ],
  },
  gear: {
    key: 'gear',
    title: 'Matched Spur & Pinion Gear Drive',
    code: 'REF-SPUR-18T',
    summary: '18-tooth machined steel drive wheel meshing with 12-tooth secondary spur gear and bolted collar.',
    subParts: [
      { id: 'primary', label: '18T Primary Drive Gear', spec: 'Weight-relieved steel gear with bolted collar hub' },
      { id: 'secondary', label: '12T Secondary Gear', spec: 'Counter-rotating aluminum alloy driven wheel' },
    ],
  },
  motor: {
    key: 'motor',
    title: 'Three-Phase Industrial AC Motor',
    code: 'REF-AC3P-7.5KW',
    summary: 'Finned die-cast stator body, orange junction cap, front flange mount, keyed output shaft, and copper coupling.',
    subParts: [
      { id: 'housing', label: 'Finned Stator Housing', spec: '10 radial cooling fins + top terminal enclosure' },
      { id: 'shaft', label: 'Keyed Output Shaft', spec: 'Chrome precision spindle with cyan keyway' },
      { id: 'coupling', label: 'Copper Drive Collar', spec: 'Axial shaft coupling sleeve' },
    ],
  },
};

export const PartExplorer3D: React.FC = () => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [selectedModel, setSelectedModel] = useState<ExplorerPartKey>('bearing');
  const [selectedSubPart, setSelectedSubPart] = useState<string | null>(null);
  const [exploded, setExploded] = useState(true);
  const [webglError, setWebglError] = useState(false);

  const selectedModelRef = useRef<ExplorerPartKey>(selectedModel);
  const selectedSubPartRef = useRef<string | null>(selectedSubPart);
  const explodedRef = useRef<boolean>(exploded);
  const resetCamFnRef = useRef<(() => void) | null>(null);

  selectedModelRef.current = selectedModel;
  selectedSubPartRef.current = selectedSubPart;
  explodedRef.current = exploded;

  useEffect(() => {
    const container = mountRef.current;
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

    const w = container.clientWidth || 540;
    const h = container.clientHeight || 400;
    renderer.setSize(w, h);
    renderer.setPixelRatio(quality.pixelRatio);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 60);
    camera.position.set(2.4, 1.5, 4.1);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 1.1;
    roomEnv.dispose();
    pmrem.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 2.2;
    controls.maxDistance = 7.2;

    resetCamFnRef.current = () => {
      camera.position.set(2.4, 1.5, 4.1);
      controls.target.set(0, 0, 0);
      controls.update();
    };

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.7));
    const key = new THREE.DirectionalLight(0xffffff, 2.8);
    key.position.set(5, 7, 6);
    const cyanRim = new THREE.PointLight(0x00d5ff, 12, 16, 1.4);
    cyanRim.position.set(-3.5, 1.8, 3);
    const orangeRim = new THREE.PointLight(0xff7a2f, 6, 14, 1.5);
    orangeRim.position.set(3.2, -1.6, -2.5);
    scene.add(key, cyanRim, orangeRim);

    // Subtle CAD turntable ring below component
    const turntable = new THREE.Mesh(
      new THREE.RingGeometry(1.45, 1.52, 64),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, side: THREE.DoubleSide, transparent: true, opacity: 0.32 }),
    );
    turntable.rotation.x = Math.PI / 2;
    turntable.position.y = -1.25;
    scene.add(turntable);

    const palette = createIndustrialPalette();

    // Bearing model
    const bearingPalette = {
      ...palette,
      chrome: palette.chrome.clone(),
      copperAccent: palette.copperAccent.clone(),
      machinedAlum: palette.machinedAlum.clone(),
    };
    const bearing = createExplodedBearingAssembly(bearingPalette, 1.45);
    scene.add(bearing.group);

    // Gear model
    const gearGroup = new THREE.Group();
    const gearMat1 = palette.brushedSteel.clone();
    const gearMat2 = palette.machinedAlum.clone();
    const primaryGear = createPrecisionGear({
      teeth: 18,
      outerRadius: 1.05,
      rootRadius: 0.87,
      boreRadius: 0.27,
      thickness: 0.24,
      material: gearMat1,
      hubMaterial: palette.darkGunmetal,
    });
    primaryGear.position.x = -0.45;
    const secondaryGear = createPrecisionGear({
      teeth: 12,
      outerRadius: 0.72,
      rootRadius: 0.56,
      boreRadius: 0.18,
      thickness: 0.22,
      material: gearMat2,
      hubMaterial: palette.darkGunmetal,
      cutouts: 4,
    });
    secondaryGear.position.set(1.08, 0.35, 0.08);
    gearGroup.add(primaryGear, secondaryGear);
    scene.add(gearGroup);

    // Motor model
    const motorPalette = {
      ...palette,
      darkGunmetal: palette.darkGunmetal.clone(),
      chrome: palette.chrome.clone(),
      copperAccent: palette.copperAccent.clone(),
    };
    const motor = createIndustrialMotor(motorPalette, 1.15);
    motor.group.position.x = -0.25;
    scene.add(motor.group);

    // Raycaster to click sub-parts directly on canvas
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const onPointerDown = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);

      const mode = selectedModelRef.current;
      if (mode === 'bearing') {
        if (raycaster.intersectObject(bearing.outerRace, true).length) setSelectedSubPart('outer');
        else if (raycaster.intersectObject(bearing.ballRing, true).length) setSelectedSubPart('balls');
        else if (raycaster.intersectObject(bearing.innerRace, true).length) setSelectedSubPart('inner');
      } else if (mode === 'gear') {
        if (raycaster.intersectObject(primaryGear, true).length) setSelectedSubPart('primary');
        else if (raycaster.intersectObject(secondaryGear, true).length) setSelectedSubPart('secondary');
      } else if (mode === 'motor') {
        if (raycaster.intersectObject(motor.coupling, true).length) setSelectedSubPart('coupling');
        else if (raycaster.intersectObject(motor.shaft, true).length) setSelectedSubPart('shaft');
        else if (raycaster.intersectObject(motor.group, true).length) setSelectedSubPart('housing');
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);

    const onResize = () => {
      if (!container) return;
      const nw = container.clientWidth || 540;
      const nh = container.clientHeight || 400;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    ro?.observe(container);
    window.addEventListener('resize', onResize);

    let isHidden = typeof document !== 'undefined' && document.hidden;
    const onVis = () => {
      isHidden = document.hidden;
    };
    document.addEventListener('visibilitychange', onVis);

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => {
      reducedMotion = checkReducedMotionPreference();
    };
    motionQuery.addEventListener('change', onMotion);

    let frameId = 0;
    let explodeTarget = 0;

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      if (isHidden) return;

      const mode = selectedModelRef.current;
      const sub = selectedSubPartRef.current;
      const wantExplode = explodedRef.current ? 1 : 0;
      explodeTarget += (wantExplode - explodeTarget) * 0.1;

      bearing.group.visible = mode === 'bearing';
      gearGroup.visible = mode === 'gear';
      motor.group.visible = mode === 'motor';

      if (mode === 'bearing') {
        bearing.outerRace.position.z = -explodeTarget * 0.55;
        bearing.innerRace.position.z = explodeTarget * 0.55;
        if (!reducedMotion) {
          bearing.ballRing.rotation.z += 0.014;
          bearing.group.rotation.y += 0.003;
        }
        bearingPalette.chrome.emissive.setHex(sub === 'outer' || sub === 'balls' ? 0x00a8cc : 0x0f2544);
        bearingPalette.chrome.emissiveIntensity = sub === 'outer' || sub === 'balls' ? 0.65 : 0.1;
        bearingPalette.copperAccent.emissive.setHex(sub === 'balls' ? 0xff7a2f : 0x2a1a05);
        bearingPalette.copperAccent.emissiveIntensity = sub === 'balls' ? 0.7 : 0.14;
        bearingPalette.machinedAlum.emissive.setHex(sub === 'inner' ? 0x00d5ff : 0x10284a);
        bearingPalette.machinedAlum.emissiveIntensity = sub === 'inner' ? 0.7 : 0.14;
      } else if (mode === 'gear') {
        secondaryGear.position.z = 0.08 + explodeTarget * 0.45;
        if (!reducedMotion) {
          primaryGear.rotation.z += 0.012;
          secondaryGear.rotation.z -= 0.018;
        }
        gearMat1.emissive.setHex(sub === 'primary' ? 0x00d5ff : 0x0d2142);
        gearMat1.emissiveIntensity = sub === 'primary' ? 0.72 : 0.16;
        gearMat2.emissive.setHex(sub === 'secondary' ? 0xff7a2f : 0x10284a);
        gearMat2.emissiveIntensity = sub === 'secondary' ? 0.72 : 0.14;
      } else {
        motor.coupling.position.x = 0.42 + explodeTarget * 0.32;
        if (!reducedMotion) {
          motor.shaft.rotation.x += 0.05;
        }
        motorPalette.darkGunmetal.emissive.setHex(sub === 'housing' ? 0x00d5ff : 0x091326);
        motorPalette.darkGunmetal.emissiveIntensity = sub === 'housing' ? 0.65 : 0.22;
        motorPalette.chrome.emissive.setHex(sub === 'shaft' ? 0x00d5ff : 0x0f2544);
        motorPalette.chrome.emissiveIntensity = sub === 'shaft' ? 0.75 : 0.08;
        motorPalette.copperAccent.emissive.setHex(sub === 'coupling' ? 0xff7a2f : 0x2a1a05);
        motorPalette.copperAccent.emissiveIntensity = sub === 'coupling' ? 0.75 : 0.14;
      }

      controls.update();
      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(frameId);
      resetCamFnRef.current = null;
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVis);
      motionQuery.removeEventListener('change', onMotion);
      controls.dispose();
      disposeThreeHierarchy(scene);
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const spec = PART_SPECS[selectedModel];
  const activeSubSpec = spec.subParts.find((s) => s.id === selectedSubPart) || null;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#111827] overflow-hidden shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5 bg-[#0B1220]">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#38BDF8]" />
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">
              Interactive 3D Preview · Reference Model Only
            </span>
          </div>
          <h3 className="text-base font-bold text-[#F8FAFC] mt-0.5">{spec.title}</h3>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['bearing', 'gear', 'motor'] as ExplorerPartKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setSelectedModel(key);
                setSelectedSubPart(null);
              }}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold capitalize transition cursor-pointer ${
                selectedModel === key
                  ? 'bg-[#2563EB] text-[#F8FAFC]'
                  : 'border border-white/[0.08] bg-[#111827] text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              {key}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_0.85fr]">
        <div className="relative h-80 sm:h-96 bg-[radial-gradient(circle_at_center,rgba(56,189,248,0.08),rgba(9,13,22,0.98))]">
          {webglError ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center text-xs text-[#94A3B8]">
              <ShieldAlert className="h-7 w-7 text-[#38BDF8] mb-2" />
              <p className="font-semibold text-[#F8FAFC]">{spec.title} ({spec.code})</p>
              <p className="mt-1 text-[#94A3B8]">3D preview is unavailable on this device. Component details remain available on the right.</p>
            </div>
          ) : (
            <div
              ref={mountRef}
              className="h-full w-full cursor-grab active:cursor-grabbing touch-none"
              aria-label={`Interactive 3D ${spec.title} demonstration viewer`}
            />
          )}

          <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
            <span className="rounded-lg border border-white/[0.08] bg-[#090D16]/90 px-2.5 py-1 text-[11px] text-[#94A3B8]">
              Drag or swipe to orbit · Scroll/pinch to zoom · Tap part to inspect
            </span>
            <div className="flex gap-2 pointer-events-auto">
              <button
                type="button"
                onClick={() => setExploded((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                  exploded
                    ? 'border-[#38BDF8]/40 bg-[#2563EB]/20 text-[#38BDF8]'
                    : 'border-white/[0.08] bg-[#090D16]/90 text-[#94A3B8]'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                {exploded ? 'Exploded' : 'Assembled'}
              </button>
              <button
                type="button"
                onClick={() => resetCamFnRef.current?.()}
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#090D16]/90 px-2.5 py-1 text-[11px] font-medium text-[#F8FAFC] hover:bg-[#1E293B] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset Camera
              </button>
            </div>
          </div>
        </div>

        <div className="border-t lg:border-t-0 lg:border-l border-white/[0.08] p-5 space-y-4">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#38BDF8]">{spec.code}</span>
            <p className="mt-1.5 text-xs leading-6 text-[#94A3B8]">{spec.summary}</p>
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">
              Inspect Sub-Assemblies
            </p>
            {spec.subParts.map((sp) => {
              const active = sp.id === selectedSubPart;
              return (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => setSelectedSubPart(active ? null : sp.id)}
                  className={`w-full text-left rounded-lg border p-3 transition cursor-pointer ${
                    active
                      ? 'border-[#2563EB] bg-[#2563EB]/15 text-[#F8FAFC]'
                      : 'border-white/[0.08] bg-[#0B1220] text-[#94A3B8] hover:border-white/20'
                  }`}
                >
                  <p className="text-xs font-semibold text-[#F8FAFC]">{sp.label}</p>
                  <p className="mt-0.5 text-[11px] text-[#94A3B8]">{sp.spec}</p>
                </button>
              );
            })}
          </div>

          {activeSubSpec && (
            <div className="rounded-lg border border-[#38BDF8]/30 bg-[#0B1220] p-3 text-xs text-[#F8FAFC]">
              <strong className="text-[#38BDF8]">Highlighted:</strong> {activeSubSpec.label} — {activeSubSpec.spec}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
