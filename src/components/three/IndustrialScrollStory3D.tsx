import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  checkReducedMotionPreference,
  createConveyorSystem,
  createExplodedBearingAssembly,
  createGlowSpriteTexture,
  createIndustrialMotor,
  createIndustrialPalette,
  createPrecisionGear,
  createRoboticArm,
  disposeThreeHierarchy,
  getAdaptiveThreeQuality,
  sampleParticleTextPoints,
} from './industrialParts3D';

export interface IndustrialScrollStory3DProps {
  /** Normalized document scroll progress across the 7 storytelling sections (0..1). */
  scrollProgress: number;
  /** Currently focused section index (0..6). */
  activeStage: number;
  /** Render inside a sized container rather than full-viewport backdrop. */
  embedded?: boolean;
  /** Dynamic Day / Night industrial scene lighting mode. */
  theme?: 'night' | 'day';
  /** Drives intro particle morph ("partbridge" -> "ai" -> "complete"). */
  introPhase?: 'partbridge' | 'ai' | 'complete';
}

interface CameraWaypoint {
  pos: [number, number, number];
  look: [number, number, number];
}

const CAMERA_WAYPOINTS: CameraWaypoint[] = [
  // 0: Industrial Introduction (open left composition so hero copy shines directly over 3D bay)
  { pos: [-1.4, 2.25, 10.6], look: [1.1, 0.75, 0] },
  // 1: Discover Spare Parts (closeup on exploded bearing, gear, gearbox, motor)
  { pos: [-0.85, 1.35, 5.1], look: [-0.35, 0.68, 0.4] },
  // 2: Buyer & Supplier Connection (arcing over warehouse grid & conduits)
  { pos: [2.6, 4.4, 9.8], look: [0.2, 0.4, -1.6] },
  // 3: AI Agent Network (two distinct Buyer & Supplier AI cores)
  { pos: [0.0, 2.1, 7.8], look: [0, 1.25, -4.4] },
  // 4: Intelligent Discovery (scanned part + locked supplier node)
  { pos: [-2.8, 1.9, 6.2], look: [-0.4, 0.8, -0.8] },
  // 5: Supply Chain Journey (logistics arc from warehouse to buyer dock)
  { pos: [3.2, 3.3, 8.2], look: [0.4, 0.6, -2.5] },
  // 6: Platform Introduction (elevated horizon transition)
  { pos: [0.0, 5.2, 12.2], look: [0, 0.6, -1.8] },
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export const IndustrialScrollStory3D: React.FC<IndustrialScrollStory3DProps> = ({
  scrollProgress,
  activeStage,
  embedded = false,
  theme = 'night',
  introPhase = 'complete',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef(scrollProgress);
  const stageRef = useRef(activeStage);
  const themeRef = useRef<'night' | 'day'>(theme);
  const introPhaseRef = useRef<'partbridge' | 'ai' | 'complete'>(introPhase);
  const [webglUnsupported, setWebglUnsupported] = useState(false);

  progressRef.current = clamp01(scrollProgress);
  stageRef.current = activeStage;
  themeRef.current = theme;
  introPhaseRef.current = introPhase;

  useEffect(() => {
    const container = containerRef.current;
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
      setWebglUnsupported(true);
      return;
    }

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    renderer.setSize(width, height);
    renderer.setPixelRatio(quality.pixelRatio);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = quality.shadowMapEnabled;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x090d16, 0.042);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 80);
    camera.position.set(...CAMERA_WAYPOINTS[0].pos);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 1.05;
    roomEnv.dispose();
    pmrem.dispose();

    const glowTex = createGlowSpriteTexture();
    const palette = createIndustrialPalette();

    // Lighting — Dark industrial studio + crisp key + subtle sky-blue & silver rim lights
    const ambient = new THREE.AmbientLight(0xdbeafe, 0.6);
    const hemi = new THREE.HemisphereLight(0x94a3b8, 0x090d16, 0.8);
    const keyLight = new THREE.DirectionalLight(0xf8fafc, 2.75);
    keyLight.position.set(6, 9, 7);
    if (quality.shadowMapEnabled) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 30;
      keyLight.shadow.camera.left = -8;
      keyLight.shadow.camera.right = 8;
      keyLight.shadow.camera.top = 8;
      keyLight.shadow.camera.bottom = -8;
    }
    const cyanFill = new THREE.PointLight(0x38bdf8, 12, 24, 1.5);
    cyanFill.position.set(-4.5, 2.6, 3.8);
    const orangeAccent = new THREE.PointLight(0x2563eb, 10, 20, 1.5);
    orangeAccent.position.set(4.8, 1.8, 2.6);
    const deepNetworkLight = new THREE.PointLight(0x38bdf8, 11, 26, 1.4);
    deepNetworkLight.position.set(0, 3.2, -5.5);

    scene.add(ambient, hemi, keyLight, cyanFill, orangeAccent, deepNetworkLight);

    const world = new THREE.Group();
    scene.add(world);

    // -------------------------------------------------------------------------
    // 1. INDUSTRIAL WAREHOUSE BAYS + FLOOR GRID (Instanced architecture)
    // -------------------------------------------------------------------------
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(44, 44),
      new THREE.MeshStandardMaterial({
        color: 0x070c1a,
        metalness: 0.65,
        roughness: 0.58,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.65;
    floor.receiveShadow = true;
    world.add(floor);

    const floorGrid = new THREE.GridHelper(36, 36, 0x164e63, 0x0f1f3d);
    floorGrid.position.y = -1.63;
    const gridMats = Array.isArray(floorGrid.material) ? floorGrid.material : [floorGrid.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.4;
    });
    world.add(floorGrid);

    // Instanced structural pillars & overhead crane trusses
    const bayCount = 6;
    const pillarGeo = new THREE.BoxGeometry(0.28, 7.2, 0.28);
    const pillars = new THREE.InstancedMesh(pillarGeo, palette.darkGunmetal, bayCount * 2);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < bayCount; i++) {
      const z = 4.5 - i * 3.2;
      dummy.position.set(-7.6, 1.9, z);
      dummy.updateMatrix();
      pillars.setMatrixAt(i * 2, dummy.matrix);

      dummy.position.set(7.6, 1.9, z);
      dummy.updateMatrix();
      pillars.setMatrixAt(i * 2 + 1, dummy.matrix);
    }
    world.add(pillars);

    const trussGeo = new THREE.BoxGeometry(15.6, 0.22, 0.26);
    const trusses = new THREE.InstancedMesh(trussGeo, palette.brushedSteel, bayCount);
    for (let i = 0; i < bayCount; i++) {
      dummy.position.set(0, 5.4, 4.5 - i * 3.2);
      dummy.updateMatrix();
      trusses.setMatrixAt(i, dummy.matrix);
    }
    world.add(trusses);

    // -------------------------------------------------------------------------
    // 2. CONVEYOR BELT & TWO ARTICULATED ROBOTIC ARMS
    // -------------------------------------------------------------------------
    const conveyor = createConveyorSystem(palette, 12);
    conveyor.group.position.set(0, -0.88, -0.35);
    world.add(conveyor.group);

    const robotLeft = createRoboticArm(palette);
    robotLeft.group.position.set(-3.3, -1.65, 1.15);
    robotLeft.group.rotation.y = 0.45;
    world.add(robotLeft.group);

    const robotRight = createRoboticArm(palette);
    robotRight.group.position.set(3.4, -1.65, -1.65);
    robotRight.group.rotation.y = -2.45;
    world.add(robotRight.group);

    // -------------------------------------------------------------------------
    // 3. CENTRAL PROCEDURAL SPARE-PARTS MACHINE RIG (Bearing + Gears + Motor)
    // -------------------------------------------------------------------------
    const spareRig = new THREE.Group();
    spareRig.position.set(-0.35, 0.72, 0.35);
    world.add(spareRig);

    const gearTrain = new THREE.Group();
    gearTrain.position.set(-0.55, 0.15, -0.2);
    spareRig.add(gearTrain);

    const primaryGear = createPrecisionGear({
      teeth: 18,
      outerRadius: 0.92,
      rootRadius: 0.76,
      boreRadius: 0.24,
      thickness: 0.2,
      material: palette.brushedSteel,
      hubMaterial: palette.darkGunmetal,
    });
    const secondaryGear = createPrecisionGear({
      teeth: 12,
      outerRadius: 0.62,
      rootRadius: 0.49,
      boreRadius: 0.16,
      thickness: 0.18,
      material: palette.machinedAlum,
      hubMaterial: palette.darkGunmetal,
      cutouts: 4,
    });
    secondaryGear.position.set(1.32, 0.38, 0.08);
    gearTrain.add(primaryGear, secondaryGear);

    const bearingRig = createExplodedBearingAssembly(palette, 0.92);
    bearingRig.group.position.set(0.85, -0.22, 0.95);
    bearingRig.group.rotation.set(0.32, -0.45, 0.1);
    spareRig.add(bearingRig.group);

    const motorRig = createIndustrialMotor(palette, 0.88);
    motorRig.group.position.set(-1.75, 0.65, -0.4);
    motorRig.group.rotation.set(0.15, 0.5, -0.1);
    spareRig.add(motorRig.group);

    // Precision Gearbox & Coupled Drive Shaft connecting motor & gear train
    const gearboxHousing = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.82, 0.72),
      palette.darkGunmetal,
    );
    gearboxHousing.position.set(-0.78, 0.16, -0.42);
    gearboxHousing.castShadow = true;
    gearboxHousing.receiveShadow = true;
    const gearboxCover = new THREE.Mesh(
      new THREE.BoxGeometry(0.98, 0.08, 0.78),
      palette.brushedSteel,
    );
    gearboxCover.position.set(-0.78, 0.59, -0.42);
    const driveShaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.1, 1.55, 20),
      palette.chrome,
    );
    driveShaft.rotation.z = Math.PI / 2;
    driveShaft.position.set(-0.08, 0.16, -0.02);
    driveShaft.castShadow = true;
    const shaftCoupling = new THREE.Mesh(
      new THREE.CylinderGeometry(0.21, 0.21, 0.28, 22),
      palette.machinedAlum,
    );
    shaftCoupling.rotation.z = Math.PI / 2;
    shaftCoupling.position.set(-0.22, 0.16, -0.02);
    spareRig.add(gearboxHousing, gearboxCover, driveShaft, shaftCoupling);

    // Diagnostic scanner ring for Stage 4 (Intelligent Discovery)
    const scannerRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.55, 0.024, 12, 72),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.18 }),
    );
    scannerRing.position.set(-0.35, 0.68, 0.35);
    scannerRing.rotation.x = Math.PI / 2.2;
    world.add(scannerRing);

    // -------------------------------------------------------------------------
    // 4. BUYER <-> SUPPLIER WAREHOUSE NETWORK + TWO AI AGENT CORES + TRANSIT
    // -------------------------------------------------------------------------
    const networkGroup = new THREE.Group();
    networkGroup.position.set(0, 0.25, -4.4);
    world.add(networkGroup);

    // Buyer AI Core (Left, electric cyan)
    const buyerCoreGroup = new THREE.Group();
    buyerCoreGroup.position.set(-2.5, 1.0, 0.4);
    const buyerSphere = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.55, 2),
      new THREE.MeshStandardMaterial({
        color: 0x397bff,
        emissive: 0x00d5ff,
        emissiveIntensity: 0.95,
        metalness: 0.5,
        roughness: 0.18,
        wireframe: true,
      }),
    );
    const buyerInner = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 20, 20),
      palette.cyanEnergy,
    );
    const buyerRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.84, 0.025, 12, 54),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.72 }),
    );
    buyerRing.rotation.x = Math.PI / 2.4;
    buyerCoreGroup.add(buyerSphere, buyerInner, buyerRing);
    networkGroup.add(buyerCoreGroup);

    // Supplier AI Core (Right, silver + indigo + emerald gateway shield)
    const supplierCoreGroup = new THREE.Group();
    supplierCoreGroup.position.set(2.5, 1.0, -0.2);
    const supplierCore = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.56, 1),
      new THREE.MeshStandardMaterial({
        color: 0xcbd8ea,
        emissive: 0x6366f1,
        emissiveIntensity: 0.85,
        metalness: 0.72,
        roughness: 0.2,
        wireframe: true,
      }),
    );
    const supplierInner = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 20, 20),
      palette.orangeSafety,
    );
    const supplierRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.88, 0.025, 12, 54),
      new THREE.MeshBasicMaterial({ color: 0x22c98a, transparent: true, opacity: 0.75 }),
    );
    supplierRing.rotation.y = Math.PI / 3;
    supplierCoreGroup.add(supplierCore, supplierInner, supplierRing);
    networkGroup.add(supplierCoreGroup);

    // Three Warehouse Hubs connected via curved conduits
    const warehouseOffsets = [
      new THREE.Vector3(3.6, -1.3, -1.2),
      new THREE.Vector3(1.2, -1.3, -2.2),
      new THREE.Vector3(-1.4, -1.3, -2.0),
    ];
    const networkPackets: Array<{ mesh: THREE.Mesh; curve: THREE.QuadraticBezierCurve3; t: number; speed: number }> = [];
    const packetGeo = new THREE.SphereGeometry(0.08, 10, 10);

    const agentLinkCurve = new THREE.QuadraticBezierCurve3(
      buyerCoreGroup.position.clone(),
      new THREE.Vector3(0, 2.05, 0.2),
      supplierCoreGroup.position.clone(),
    );
    const agentLinkTube = new THREE.Mesh(
      new THREE.TubeGeometry(agentLinkCurve, 36, 0.022, 8, false),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.65 }),
    );
    networkGroup.add(agentLinkTube);

    for (let k = 0; k < 2; k++) {
      const pkt = new THREE.Mesh(packetGeo, new THREE.MeshBasicMaterial({ color: k === 0 ? 0x00d5ff : 0xff7a2f }));
      networkGroup.add(pkt);
      networkPackets.push({ mesh: pkt, curve: agentLinkCurve, t: k * 0.5, speed: 0.0085 });
    }

    warehouseOffsets.forEach((wPos, idx) => {
      const block = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.72, 0.9), palette.darkGunmetal);
      block.position.copy(wPos);
      const roofLight = new THREE.Mesh(
        new THREE.BoxGeometry(0.95, 0.05, 0.08),
        idx === 0 ? palette.orangeSafety : palette.cyanEnergy,
      );
      roofLight.position.set(wPos.x, wPos.y + 0.39, wPos.z);
      networkGroup.add(block, roofLight);

      const curve = new THREE.QuadraticBezierCurve3(
        buyerCoreGroup.position.clone(),
        new THREE.Vector3((wPos.x - 2.5) * 0.5, 0.35, wPos.z * 0.5),
        wPos.clone().add(new THREE.Vector3(0, 0.4, 0)),
      );
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(curve.getPoints(28)),
        new THREE.LineBasicMaterial({ color: 0x397bff, transparent: true, opacity: 0.45 }),
      );
      networkGroup.add(line);

      const pkt = new THREE.Mesh(packetGeo, new THREE.MeshBasicMaterial({ color: 0x22c98a }));
      networkGroup.add(pkt);
      networkPackets.push({ mesh: pkt, curve, t: idx * 0.3, speed: 0.006 });
    });

    // Dedicated Supply Chain Shipment Pod traveling Supplier Bay -> Buyer Dock (Stage 5)
    const shipmentCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(3.6, -0.5, -5.6),
      new THREE.Vector3(2.2, 0.95, -3.8),
      new THREE.Vector3(0.1, 1.15, -1.5),
      new THREE.Vector3(-2.6, -0.4, 0.9),
    ]);
    const shipmentPathTube = new THREE.Mesh(
      new THREE.TubeGeometry(shipmentCurve, 44, 0.025, 8, false),
      new THREE.MeshBasicMaterial({ color: 0xff7a2f, transparent: true, opacity: 0.55 }),
    );
    world.add(shipmentPathTube);

    const shipmentPod = new THREE.Group();
    const podBody = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.42), palette.machinedAlum);
    const podBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 12), palette.orangeSafety);
    podBeacon.position.y = 0.22;
    shipmentPod.add(podBody, podBeacon);
    world.add(shipmentPod);

    // -------------------------------------------------------------------------
    // 5. PARTICLE-BASED TYPOGRAPHY ("PARTBRIDGE" <-> "AI") + INDUSTRIAL SPARKS
    // -------------------------------------------------------------------------
    const textCount = quality.textParticleCount;
    const textTargets = sampleParticleTextPoints('PARTBRIDGE', textCount);
    const aiTargets = sampleParticleTextPoints('AI', textCount);
    const textDispersed = new Float32Array(textCount * 3);
    const textCurrent = new Float32Array(textCount * 3);
    const textColors = new Float32Array(textCount * 3);

    for (let i = 0; i < textCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const rad = 4.5 + Math.random() * 8.5;
      textDispersed[i * 3] = Math.cos(angle) * rad;
      textDispersed[i * 3 + 1] = (Math.random() - 0.35) * 6.5;
      textDispersed[i * 3 + 2] = (Math.random() - 0.5) * 7.5;

      // Start dispersed so particle assembly animates visibly on mount!
      textCurrent[i * 3] = textDispersed[i * 3];
      textCurrent[i * 3 + 1] = textDispersed[i * 3 + 1];
      textCurrent[i * 3 + 2] = textDispersed[i * 3 + 2];

      const isAccent = i % 5 === 0;
      const isCyan = i % 3 === 0;
      textColors[i * 3] = isAccent ? 0.98 : isCyan ? 0.04 : 0.88;
      textColors[i * 3 + 1] = isAccent ? 0.48 : isCyan ? 0.72 : 0.92;
      textColors[i * 3 + 2] = isAccent ? 0.12 : isCyan ? 0.85 : 0.98;
    }

    const textGeo = new THREE.BufferGeometry();
    const textPosAttr = new THREE.BufferAttribute(textCurrent, 3);
    textGeo.setAttribute('position', textPosAttr);
    textGeo.setAttribute('color', new THREE.BufferAttribute(textColors, 3));

    const textMat = new THREE.PointsMaterial({
      size: quality.isMobile ? 0.085 : 0.072,
      map: glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const textParticles = new THREE.Points(textGeo, textMat);
    textParticles.position.set(0, 2.75, 1.85);
    world.add(textParticles);

    // Ambient floating industrial dust/sparks across factory bay
    const ambCount = quality.ambientParticleCount;
    const ambPos = new Float32Array(ambCount * 3);
    for (let i = 0; i < ambCount; i++) {
      ambPos[i * 3] = (Math.random() - 0.5) * 22;
      ambPos[i * 3 + 1] = -1.2 + Math.random() * 8;
      ambPos[i * 3 + 2] = 4 - Math.random() * 18;
    }
    const ambGeo = new THREE.BufferGeometry();
    ambGeo.setAttribute('position', new THREE.BufferAttribute(ambPos, 3));
    const ambParticles = new THREE.Points(
      ambGeo,
      new THREE.PointsMaterial({
        size: 0.06,
        map: glowTex,
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    world.add(ambParticles);

    // Subtle deep-horizon floating mechanical spare-part satellites & light beams
    const bgSatelliteGroup = new THREE.Group();
    world.add(bgSatelliteGroup);

    const bgMainGear = createPrecisionGear({
      teeth: 22,
      outerRadius: 1.75,
      rootRadius: 1.5,
      boreRadius: 0.45,
      thickness: 0.24,
      material: palette.darkGunmetal,
      hubMaterial: palette.brushedSteel,
      cutouts: 6,
    });
    bgMainGear.position.set(-7.2, 4.4, -10.5);
    bgMainGear.rotation.set(0.32, 0.4, 0);

    const bgPinionGear = createPrecisionGear({
      teeth: 12,
      outerRadius: 1.0,
      rootRadius: 0.82,
      boreRadius: 0.26,
      thickness: 0.22,
      material: palette.brushedSteel,
      hubMaterial: palette.chrome,
      cutouts: 4,
    });
    bgPinionGear.position.set(-4.85, 3.65, -10.3);
    bgPinionGear.rotation.set(0.32, 0.4, 0.22);

    const bgBearingSatellite = createExplodedBearingAssembly(palette, 1.35);
    bgBearingSatellite.group.position.set(7.4, 4.1, -9.8);
    bgBearingSatellite.group.rotation.set(0.45, -0.5, 0.15);

    const bgHorizonRing = new THREE.Mesh(
      new THREE.TorusGeometry(6.8, 0.02, 10, 96),
      new THREE.MeshBasicMaterial({ color: 0x397bff, transparent: true, opacity: 0.14 }),
    );
    bgHorizonRing.position.set(0, 2.2, -11.5);
    bgHorizonRing.rotation.set(0.48, 0.12, 0);

    const beamGeo = new THREE.CylinderGeometry(0.18, 0.95, 11, 16, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.038,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beamLeft = new THREE.Mesh(beamGeo, beamMat);
    beamLeft.position.set(-5.8, 3.4, -8.5);
    const beamRight = new THREE.Mesh(beamGeo, beamMat);
    beamRight.position.set(5.8, 3.4, -8.5);

    bgSatelliteGroup.add(bgMainGear, bgPinionGear, bgBearingSatellite.group, bgHorizonRing, beamLeft, beamRight);

    // -------------------------------------------------------------------------
    // 6. POINTER PARALLAX + RESIZE + TAB VISIBILITY + ANIMATION LOOP
    // -------------------------------------------------------------------------
    const pointer = { x: 0, y: 0 };
    const onPointerMove = (e: PointerEvent) => {
      pointer.x = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      pointer.y = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => onResize())
      : null;
    resizeObserver?.observe(container);

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotionChange = () => {
      reducedMotion = checkReducedMotionPreference();
    };
    motionQuery.addEventListener('change', onMotionChange);

    let isHidden = typeof document !== 'undefined' && document.hidden;
    const onVisibility = () => {
      isHidden = document.hidden;
    };
    document.addEventListener('visibilitychange', onVisibility);

    let frameId = 0;
    let clock = 0;
    let formationTime = 0;
    const camPosCur = new THREE.Vector3(...CAMERA_WAYPOINTS[0].pos);
    const camLookCur = new THREE.Vector3(...CAMERA_WAYPOINTS[0].look);
    const camPosTarget = new THREE.Vector3();
    const camLookTarget = new THREE.Vector3();

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      if (isHidden) return;

      const dt = 0.016;
      if (!reducedMotion) {
        clock += dt;
        formationTime = Math.min(1, formationTime + dt * 0.62);
      } else {
        formationTime = 1;
      }

      const p = progressRef.current;
      const isDayTheme = themeRef.current === 'day';
      const curIntro = introPhaseRef.current;

      // Smooth Day / Night lighting & atmospheric transition
      const targetBgColor = isDayTheme ? 0xe2e8f0 : 0x080e1a;
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.lerp(new THREE.Color(targetBgColor), 0.08);
        scene.fog.density = lerp(scene.fog.density, isDayTheme ? 0.028 : 0.042, 0.08);
      }
      (floor.material as THREE.MeshStandardMaterial).color.lerp(
        new THREE.Color(isDayTheme ? 0xcbd5e1 : 0x070c1a),
        0.08,
      );
      ambient.intensity = lerp(ambient.intensity, isDayTheme ? 1.15 : 0.55, 0.08);
      hemi.intensity = lerp(hemi.intensity, isDayTheme ? 1.25 : 0.72, 0.08);
      keyLight.intensity = lerp(keyLight.intensity, isDayTheme ? 3.2 : 2.6, 0.08);
      scene.environmentIntensity = lerp(scene.environmentIntensity, isDayTheme ? 1.2 : 0.95, 0.08);
      renderer.toneMappingExposure = lerp(renderer.toneMappingExposure, isDayTheme ? 1.24 : 1.06, 0.08);

      // Interpolate camera along 7 storytelling waypoints cleanly
      const segSpan = p * (CAMERA_WAYPOINTS.length - 1);
      const idxA = Math.min(CAMERA_WAYPOINTS.length - 2, Math.floor(segSpan));
      const idxB = idxA + 1;
      const frac = clamp01(segSpan - idxA);
      const smoothFrac = frac * frac * (3 - 2 * frac);

      const wpA = CAMERA_WAYPOINTS[idxA];
      const wpB = CAMERA_WAYPOINTS[idxB];
      camPosTarget.set(
        lerp(wpA.pos[0], wpB.pos[0], smoothFrac) + (reducedMotion ? 0 : pointer.x * 0.45),
        lerp(wpA.pos[1], wpB.pos[1], smoothFrac) - (reducedMotion ? 0 : pointer.y * 0.28),
        lerp(wpA.pos[2], wpB.pos[2], smoothFrac),
      );
      camLookTarget.set(
        lerp(wpA.look[0], wpB.look[0], smoothFrac) + (reducedMotion ? 0 : pointer.x * 0.2),
        lerp(wpA.look[1], wpB.look[1], smoothFrac) - (reducedMotion ? 0 : pointer.y * 0.12),
        lerp(wpA.look[2], wpB.look[2], smoothFrac),
      );

      camPosCur.lerp(camPosTarget, reducedMotion ? 0.25 : 0.075);
      camLookCur.lerp(camLookTarget, reducedMotion ? 0.25 : 0.075);
      camera.position.copy(camPosCur);
      camera.lookAt(camLookCur);

      // Particle Typography morph: Intro ("PARTBRIDGE" -> "AI") then Hero atmospheric dissolve
      const activeTargetBuf = curIntro === 'ai' ? aiTargets : textTargets;
      const dissolve = curIntro === 'complete' ? clamp01(0.45 + p * 0.55) : 0;
      const assembleWeight = curIntro === 'complete'
        ? Math.max(0.15, 1 - dissolve)
        : reducedMotion
          ? 1
          : Math.pow(formationTime, 0.7);
      const tArr = textPosAttr.array as Float32Array;
      for (let i = 0; i < textCount; i++) {
        const i3 = i * 3;
        const tx = lerp(textDispersed[i3], activeTargetBuf[i3], assembleWeight);
        const ty = lerp(textDispersed[i3 + 1], activeTargetBuf[i3 + 1], assembleWeight);
        const tz = lerp(textDispersed[i3 + 2], activeTargetBuf[i3 + 2], assembleWeight);

        const sway = reducedMotion ? 0 : Math.sin(clock * 1.4 + i * 0.05) * 0.018 * (1 - dissolve);
        tArr[i3] += (tx - tArr[i3]) * 0.14;
        tArr[i3 + 1] += (ty + sway - tArr[i3 + 1]) * 0.14;
        tArr[i3 + 2] += (tz - tArr[i3 + 2]) * 0.14;
      }
      textPosAttr.needsUpdate = true;
      textParticles.position.set(curIntro === 'complete' ? 1.25 : 0, curIntro === 'complete' ? 2.55 : 2.15, curIntro === 'complete' ? 1.5 : 3.2);
      textMat.opacity = curIntro === 'complete' ? Math.max(0.08, 0.35 * (1 - p)) : 0.94;

      if (!reducedMotion) {
        cyanFill.color.setHex(0x06b6d4);
        orangeAccent.color.setHex(0xf97316);
        // Mechanical spare-parts animations
        primaryGear.rotation.z += 0.01;
        secondaryGear.rotation.z -= 0.015;
        motorRig.shaft.rotation.x += 0.05;

        // Bearing explodes prominently during Stage 1 (Discover Spare Parts) and gently cycles
        const stage1Boost = Math.max(0, 1 - Math.abs(p - 0.18) / 0.18);
        const explode = 0.25 + 0.45 * (0.5 - 0.5 * Math.cos(clock * 0.7)) + stage1Boost * 0.35;
        bearingRig.outerRace.position.z = -explode * 0.42;
        bearingRig.innerRace.position.z = explode * 0.42;
        bearingRig.ballRing.rotation.z += 0.018;

        // Scanner ring pulse intensifies in Stage 4 (Intelligent Discovery)
        const stage4Focus = Math.max(0, 1 - Math.abs(p - 0.67) / 0.14);
        scannerRing.rotation.z += 0.012;
        scannerRing.scale.setScalar(0.95 + stage4Focus * 0.25 + Math.sin(clock * 2) * 0.03);
        (scannerRing.material as THREE.MeshBasicMaterial).opacity = 0.15 + stage4Focus * 0.65;

        // Conveyor slats & spare parts move smoothly
        const beltOffset = (clock * 1.45) % conveyor.length;
        for (let s = 0; s < conveyor.slatCount; s++) {
          const sx = ((s / conveyor.slatCount) * conveyor.length + beltOffset) % conveyor.length - conveyor.length / 2;
          dummy.position.set(sx, 0.09, 0);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          conveyor.slats.setMatrixAt(s, dummy.matrix);
        }
        conveyor.slats.instanceMatrix.needsUpdate = true;
        conveyor.rollers.forEach((r) => {
          r.rotation.y += 0.06;
        });
        conveyor.movingParts.forEach((mp, idx) => {
          const mx = ((idx / conveyor.movingParts.length) * conveyor.length + beltOffset) % conveyor.length - conveyor.length / 2;
          mp.position.x = mx;
        });

        // Articulated robotic arms perform industrial pick/inspect cycles
        robotLeft.group.rotation.y = 0.45 + Math.sin(clock * 0.55) * 0.3;
        robotLeft.shoulderPivot.rotation.z = -0.25 + Math.sin(clock * 0.85) * 0.18;
        robotLeft.elbowPivot.rotation.z = -0.45 + Math.cos(clock * 0.85) * 0.22;
        robotLeft.wristPivot.rotation.z = Math.sin(clock * 1.6) * 0.25;

        robotRight.group.rotation.y = -2.45 + Math.cos(clock * 0.5) * 0.28;
        robotRight.shoulderPivot.rotation.z = -0.2 + Math.cos(clock * 0.8) * 0.16;
        robotRight.elbowPivot.rotation.z = -0.35 + Math.sin(clock * 0.8) * 0.2;

        // AI Agent network cores + packets
        buyerSphere.rotation.y += 0.01;
        buyerRing.rotation.z -= 0.015;
        supplierCore.rotation.y -= 0.012;
        supplierRing.rotation.z += 0.013;

        networkPackets.forEach((pkt) => {
          pkt.t = (pkt.t + pkt.speed) % 1;
          pkt.mesh.position.copy(pkt.curve.getPoint(pkt.t));
        });

        // Supply chain shipment pod moves along logistics arc (emphasized in Stage 5)
        const journeyBoost = p > 0.65 && p < 0.9 ? clamp01((p - 0.66) / 0.2) : (clock * 0.16) % 1;
        shipmentPod.position.copy(shipmentCurve.getPoint(journeyBoost % 1));
        shipmentPod.rotation.y += 0.025;

        // Subtle industrial lighting pulse & deep background satellites
        cyanFill.intensity = 13 + Math.sin(clock * 1.1) * 2.5;
        orangeAccent.intensity = 8 + Math.cos(clock * 1.3) * 2.0;
        ambParticles.rotation.y += 0.0005;
        ambParticles.rotation.x = pointer.y * 0.015;
        bgMainGear.rotation.z += 0.004;
        bgPinionGear.rotation.z -= 0.004 * (22 / 12);
        bgBearingSatellite.ballRing.rotation.z += 0.009;
        bgBearingSatellite.group.position.y = 4.1 + Math.sin(clock * 0.65) * 0.22;
        bgHorizonRing.rotation.z -= 0.0025;
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);
      resizeObserver?.disconnect();
      motionQuery.removeEventListener('change', onMotionChange);
      document.removeEventListener('visibilitychange', onVisibility);
      disposeThreeHierarchy(scene);
      glowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (webglUnsupported) {
    return (
      <div
        aria-hidden="true"
        className={`${
          embedded ? 'absolute inset-0' : 'fixed inset-0 z-0'
        } pointer-events-none bg-[radial-gradient(ellipse_at_top_right,rgba(56,189,248,0.14),transparent_48%),#090D16]`}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={embedded ? 'relative h-full w-full pointer-events-none' : 'fixed inset-0 z-0 pointer-events-none'}
    />
  );
};
