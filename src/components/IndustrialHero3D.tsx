import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

interface IndustrialHero3DProps {
  className?: string;
}

interface InteractiveGroup {
  group: THREE.Object3D;
  label: string;
  baseScale: number;
  materials: THREE.MeshStandardMaterial[];
  baseEmissives: number[];
}

function createPrecisionGear(options: {
  teeth: number;
  outerRadius: number;
  rootRadius: number;
  boreRadius: number;
  thickness: number;
  material: THREE.Material;
  hubMaterial: THREE.Material;
  cutouts?: number;
}): THREE.Group {
  const {
    teeth,
    outerRadius,
    rootRadius,
    boreRadius,
    thickness,
    material,
    hubMaterial,
    cutouts = 6,
  } = options;

  const gearGroup = new THREE.Group();
  const shape = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;

  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.18;
    const a2 = a0 + step * 0.34;
    const a3 = a0 + step * 0.62;
    const a4 = a0 + step * 0.78;

    const p0x = Math.cos(a0) * rootRadius;
    const p0y = Math.sin(a0) * rootRadius;
    if (i === 0) {
      shape.moveTo(p0x, p0y);
    } else {
      shape.lineTo(p0x, p0y);
    }
    shape.lineTo(Math.cos(a1) * rootRadius, Math.sin(a1) * rootRadius);
    shape.lineTo(Math.cos(a2) * outerRadius, Math.sin(a2) * outerRadius);
    shape.lineTo(Math.cos(a3) * outerRadius, Math.sin(a3) * outerRadius);
    shape.lineTo(Math.cos(a4) * rootRadius, Math.sin(a4) * rootRadius);
  }
  shape.closePath();

  const bore = new THREE.Path();
  bore.absarc(0, 0, boreRadius, 0, Math.PI * 2, true);
  shape.holes.push(bore);

  if (cutouts > 0 && rootRadius - boreRadius > 0.36) {
    const holeRingR = (rootRadius + boreRadius) * 0.52;
    const holeR = Math.min((rootRadius - boreRadius) * 0.22, 0.14);
    for (let c = 0; c < cutouts; c++) {
      const angle = (c / cutouts) * Math.PI * 2;
      const hole = new THREE.Path();
      hole.absarc(
        Math.cos(angle) * holeRingR,
        Math.sin(angle) * holeRingR,
        holeR,
        0,
        Math.PI * 2,
        true
      );
      shape.holes.push(hole);
    }
  }

  const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 20,
  });
  extrudeGeo.center();

  const bodyMesh = new THREE.Mesh(extrudeGeo, material);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  gearGroup.add(bodyMesh);

  // Machined inner collar hub
  const hubGeo = new THREE.CylinderGeometry(
    boreRadius * 1.48,
    boreRadius * 1.48,
    thickness * 1.45,
    28,
    1,
    false
  );
  hubGeo.rotateX(Math.PI / 2);
  const hubMesh = new THREE.Mesh(hubGeo, hubMaterial);
  hubMesh.castShadow = true;
  gearGroup.add(hubMesh);

  // Retaining bolt ring around collar
  const boltGeo = new THREE.CylinderGeometry(0.028, 0.028, thickness * 1.6, 6);
  boltGeo.rotateX(Math.PI / 2);
  const boltRadius = boreRadius * 1.24;
  for (let b = 0; b < 6; b++) {
    const ba = (b / 6) * Math.PI * 2;
    const bolt = new THREE.Mesh(boltGeo, hubMaterial);
    bolt.position.set(Math.cos(ba) * boltRadius, Math.sin(ba) * boltRadius, 0);
    gearGroup.add(bolt);
  }

  return gearGroup;
}

function createHexNut(
  outerRadius: number,
  boreRadius: number,
  thickness: number,
  material: THREE.Material
): THREE.Mesh {
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const x = Math.cos(a) * outerRadius;
    const y = Math.sin(a) * outerRadius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const hole = new THREE.Path();
  hole.absarc(0, 0, boreRadius, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 2,
  });
  geo.center();
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  return mesh;
}

function createGlowSpriteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.28, 'rgba(0,213,255,0.8)');
    grad.addColorStop(0.65, 'rgba(57,123,255,0.22)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export const IndustrialHero3D: React.FC<IndustrialHero3DProps> = ({ className = '' }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglError, setWebglError] = useState(false);
  const [hoveredPart, setHoveredPart] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const checkReducedMotion = () =>
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.classList.contains('reduced-motion');

    let isReducedMotion = checkReducedMotion();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(true);
      return;
    }

    const initialW = container.clientWidth || 580;
    const initialH = container.clientHeight || 460;
    renderer.setSize(initialW, initialH);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(44, initialW / initialH, 0.1, 100);
    camera.position.set(0, 0.35, 8.35);

    // Studio metallic reflection map (zero external assets)
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 1.05;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const glowTex = createGlowSpriteTexture();

    // Lighting setup: Dark navy ambience + bright metallic key + electric blue/cyan rim lighting
    const ambientLight = new THREE.AmbientLight(0xdbeafe, 0.65);
    scene.add(ambientLight);

    const hemiLight = new THREE.HemisphereLight(0xbae6fd, 0x0b132b, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.8);
    keyLight.position.set(4.5, 6.5, 6.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    scene.add(keyLight);

    const frontFillLight = new THREE.DirectionalLight(0x93c5fd, 1.35);
    frontFillLight.position.set(-4.5, -1.5, 5.5);
    scene.add(frontFillLight);

    const electricBlueRim = new THREE.PointLight(0x397bff, 18, 20, 1.5);
    electricBlueRim.position.set(-4.2, 1.8, 3.8);
    scene.add(electricBlueRim);

    const cyanUnderRim = new THREE.PointLight(0x00d5ff, 16, 20, 1.5);
    cyanUnderRim.position.set(2.6, -2.4, 4.4);
    scene.add(cyanUnderRim);

    const violetSupplierRim = new THREE.PointLight(0x875bff, 12, 18, 1.5);
    violetSupplierRim.position.set(4.6, 2.2, -2.2);
    scene.add(violetSupplierRim);

    // Shared PBR metallic materials (high-contrast silver & machined alloy)
    const brushedSteelMat = new THREE.MeshStandardMaterial({
      color: 0xcbd8ea,
      metalness: 0.88,
      roughness: 0.24,
      emissive: 0x0f254a,
      emissiveIntensity: 0.22,
    });

    const machinedAlumMat = new THREE.MeshStandardMaterial({
      color: 0xe2ecf7,
      metalness: 0.84,
      roughness: 0.18,
      emissive: 0x132c54,
      emissiveIntensity: 0.18,
    });

    const darkGunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x334766,
      metalness: 0.82,
      roughness: 0.32,
      emissive: 0x0c1b38,
      emissiveIntensity: 0.25,
    });

    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      metalness: 0.96,
      roughness: 0.09,
      emissive: 0x10284a,
      emissiveIntensity: 0.1,
    });

    const brassConnectorMat = new THREE.MeshStandardMaterial({
      color: 0xd4a656,
      metalness: 0.88,
      roughness: 0.24,
      emissive: 0x2b1d05,
      emissiveIntensity: 0.18,
    });

    const cyanEnergyMat = new THREE.MeshStandardMaterial({
      color: 0x00d5ff,
      emissive: 0x00d5ff,
      emissiveIntensity: 1.5,
      metalness: 0.3,
      roughness: 0.2,
    });

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const interactiveGroups: InteractiveGroup[] = [];
    const registerInteractive = (
      group: THREE.Object3D,
      label: string,
      mats: THREE.MeshStandardMaterial[]
    ) => {
      interactiveGroups.push({
        group,
        label,
        baseScale: 1,
        materials: mats,
        baseEmissives: mats.map((m) => m.emissiveIntensity),
      });
    };

    // =========================================================================
    // 1. CENTRAL MECHANICAL ASSEMBLY (Gears + Exploded Bearing + Motor + Hydraulics)
    // =========================================================================
    const assemblyAnchor = new THREE.Group();
    assemblyAnchor.position.set(0, -0.05, 0.25);
    assemblyAnchor.scale.setScalar(1.18);
    rootGroup.add(assemblyAnchor);

    // Subtle CAD alignment axis wire running through exploded axis
    const axisLineMat = new THREE.LineBasicMaterial({
      color: 0x00d5ff,
      transparent: true,
      opacity: 0.28,
    });
    const axisLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-1.8, 0.35, -1.6),
        new THREE.Vector3(1.8, -0.35, 1.8),
      ]),
      axisLineMat
    );
    assemblyAnchor.add(axisLine);

    // 1A. Interlocking Counter-Rotating Gear Assembly
    const gearCluster = new THREE.Group();
    gearCluster.position.set(-0.25, 0.22, -0.15);
    gearCluster.rotation.set(0.28, -0.35, 0.1);
    assemblyAnchor.add(gearCluster);

    const primaryGearMat = brushedSteelMat.clone();
    const secondaryGearMat = machinedAlumMat.clone();
    const pinionGearMat = brassConnectorMat.clone();

    const mainGear = createPrecisionGear({
      teeth: 18,
      outerRadius: 0.98,
      rootRadius: 0.82,
      boreRadius: 0.26,
      thickness: 0.22,
      material: primaryGearMat,
      hubMaterial: darkGunmetalMat,
      cutouts: 6,
    });
    gearCluster.add(mainGear);

    const counterGear = createPrecisionGear({
      teeth: 12,
      outerRadius: 0.68,
      rootRadius: 0.54,
      boreRadius: 0.18,
      thickness: 0.2,
      material: secondaryGearMat,
      hubMaterial: darkGunmetalMat,
      cutouts: 4,
    });
    counterGear.position.set(1.42, 0.42, 0.08);
    gearCluster.add(counterGear);

    const pinionGear = createPrecisionGear({
      teeth: 10,
      outerRadius: 0.48,
      rootRadius: 0.36,
      boreRadius: 0.13,
      thickness: 0.24,
      material: pinionGearMat,
      hubMaterial: darkGunmetalMat,
      cutouts: 0,
    });
    pinionGear.position.set(-1.12, -0.58, 0.18);
    gearCluster.add(pinionGear);

    registerInteractive(gearCluster, 'Helical & Spur Gear Drive', [
      primaryGearMat,
      secondaryGearMat,
      pinionGearMat,
    ]);

    // 1B. Exploded Precision Ball Bearing Assembly (front-right, separates & reassembles)
    const bearingAssembly = new THREE.Group();
    bearingAssembly.position.set(0.55, -0.68, 1.05);
    bearingAssembly.rotation.set(0.45, -0.5, 0.15);
    assemblyAnchor.add(bearingAssembly);

    const bearingOuterMat = chromeMat.clone();
    const bearingCageMat = brassConnectorMat.clone();
    const bearingInnerMat = machinedAlumMat.clone();

    // Outer raceway ring
    const outerRaceGroup = new THREE.Group();
    const outerRingMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.52, 0.09, 18, 42),
      bearingOuterMat
    );
    outerRingMesh.castShadow = true;
    outerRaceGroup.add(outerRingMesh);
    bearingAssembly.add(outerRaceGroup);

    // Ball & retainer ring
    const ballRingGroup = new THREE.Group();
    const ballGeo = new THREE.SphereGeometry(0.085, 16, 16);
    const ballCount = 10;
    for (let i = 0; i < ballCount; i++) {
      const a = (i / ballCount) * Math.PI * 2;
      const ball = new THREE.Mesh(ballGeo, chromeMat);
      ball.position.set(Math.cos(a) * 0.37, Math.sin(a) * 0.37, 0);
      ball.castShadow = true;
      ballRingGroup.add(ball);
    }
    const retainerMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.37, 0.028, 10, 36),
      bearingCageMat
    );
    ballRingGroup.add(retainerMesh);
    bearingAssembly.add(ballRingGroup);

    // Inner raceway + seal shield
    const innerRaceGroup = new THREE.Group();
    const innerRaceMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.068, 16, 36),
      bearingInnerMat
    );
    innerRaceMesh.castShadow = true;
    innerRaceGroup.add(innerRaceMesh);
    const bearingSealRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.37, 0.015, 8, 36),
      cyanEnergyMat
    );
    innerRaceGroup.add(bearingSealRing);
    bearingAssembly.add(innerRaceGroup);

    registerInteractive(bearingAssembly, 'Precision Ball Bearing (Exploded)', [
      bearingOuterMat,
      bearingCageMat,
      bearingInnerMat,
    ]);

    // 1C. Industrial Electric Motor with Continuously Rotating Keyed Shaft (top-left)
    const motorAssembly = new THREE.Group();
    motorAssembly.position.set(-1.35, 1.05, -0.35);
    motorAssembly.rotation.set(0.22, 0.58, -0.18);
    assemblyAnchor.add(motorAssembly);

    const motorBodyMat = darkGunmetalMat.clone();
    const motorFinMat = machinedAlumMat.clone();

    const motorBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.46, 1.08, 28),
      motorBodyMat
    );
    motorBody.rotation.z = Math.PI / 2;
    motorBody.castShadow = true;
    motorAssembly.add(motorBody);

    // Cooling fins around motor housing
    for (let f = 0; f < 10; f++) {
      const fin = new THREE.Mesh(
        new THREE.BoxGeometry(0.86, 0.025, 0.98),
        motorFinMat
      );
      fin.rotation.x = (f / 10) * Math.PI;
      motorAssembly.add(fin);
    }

    // Motor terminal junction box & end bell
    const terminalBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.22, 0.34),
      motorFinMat
    );
    terminalBox.position.set(-0.08, 0.52, 0);
    motorAssembly.add(terminalBox);

    const endFlange = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.5, 0.1, 28),
      motorFinMat
    );
    endFlange.rotation.z = Math.PI / 2;
    endFlange.position.set(0.56, 0, 0);
    motorAssembly.add(endFlange);

    // Rotating Motor Shaft + Keyed Energy Coupling
    const motorShaftGroup = new THREE.Group();
    motorShaftGroup.position.set(0.6, 0, 0);
    motorAssembly.add(motorShaftGroup);

    const shaftRod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.95, 20),
      chromeMat
    );
    shaftRod.rotation.z = Math.PI / 2;
    shaftRod.position.set(0.45, 0, 0);
    motorShaftGroup.add(shaftRod);

    const shaftKey = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.045, 0.045),
      cyanEnergyMat
    );
    shaftKey.position.set(0.58, 0.11, 0);
    motorShaftGroup.add(shaftKey);

    const motorCouplingCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.2, 0.18, 20),
      brassConnectorMat
    );
    motorCouplingCollar.rotation.z = Math.PI / 2;
    motorCouplingCollar.position.set(0.38, 0, 0);
    motorShaftGroup.add(motorCouplingCollar);

    registerInteractive(motorAssembly, 'Three-Phase Industrial Motor', [
      motorBodyMat,
      motorFinMat,
    ]);

    // 1D. Hydraulic Cylinder / Actuator Assembly (bottom-left, piston extends/retracts)
    const hydraulicAssembly = new THREE.Group();
    hydraulicAssembly.position.set(-1.32, -1.18, 0.62);
    hydraulicAssembly.rotation.set(-0.18, 0.45, 0.26);
    assemblyAnchor.add(hydraulicAssembly);

    const hydBarrelMat = darkGunmetalMat.clone();
    const hydBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 1.05, 24),
      hydBarrelMat
    );
    hydBarrel.rotation.z = Math.PI / 2;
    hydBarrel.castShadow = true;
    hydraulicAssembly.add(hydBarrel);

    // Brass hydraulic ports on barrel
    const port1 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.16, 12),
      brassConnectorMat
    );
    port1.position.set(-0.28, 0.26, 0);
    hydraulicAssembly.add(port1);

    const port2 = port1.clone();
    port2.position.set(0.28, 0.26, 0);
    hydraulicAssembly.add(port2);

    // Moving chrome piston rod + end clevis
    const pistonRodGroup = new THREE.Group();
    hydraulicAssembly.add(pistonRodGroup);

    const pistonRod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.1, 0.9, 20),
      chromeMat
    );
    pistonRod.rotation.z = Math.PI / 2;
    pistonRod.position.set(0.65, 0, 0);
    pistonRodGroup.add(pistonRod);

    const clevisCap = new THREE.Mesh(
      new THREE.TorusGeometry(0.14, 0.045, 12, 24),
      machinedAlumMat
    );
    clevisCap.position.set(1.12, 0, 0);
    pistonRodGroup.add(clevisCap);

    registerInteractive(hydraulicAssembly, 'Hydraulic Actuator Cylinder', [hydBarrelMat]);

    // 1E. Floating Bolts, Hex Nuts & Flanged Connectors
    interface FloatingPart {
      mesh: THREE.Object3D;
      basePos: THREE.Vector3;
      explodeDir: THREE.Vector3;
      rotSpeed: THREE.Vector3;
      phase: number;
    }

    const floatingParts: FloatingPart[] = [];

    const boltConfigs = [
      { pos: new THREE.Vector3(1.15, 1.32, 0.95), dir: new THREE.Vector3(0.35, 0.35, 0.35), phase: 0.4 },
      { pos: new THREE.Vector3(-0.35, 1.62, 0.45), dir: new THREE.Vector3(-0.15, 0.45, 0.25), phase: 1.5 },
      { pos: new THREE.Vector3(1.52, -1.25, 0.15), dir: new THREE.Vector3(0.4, -0.3, 0.2), phase: 2.6 },
    ];

    boltConfigs.forEach((cfg) => {
      const boltGroup = new THREE.Group();
      const head = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.12, 0.09, 6),
        machinedAlumMat
      );
      const shank = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 0.34, 14),
        brushedSteelMat
      );
      shank.position.y = -0.2;
      boltGroup.add(head, shank);
      boltGroup.position.copy(cfg.pos);
      boltGroup.rotation.set(cfg.phase, cfg.phase * 0.7, 0.4);
      assemblyAnchor.add(boltGroup);
      floatingParts.push({
        mesh: boltGroup,
        basePos: cfg.pos.clone(),
        explodeDir: cfg.dir,
        rotSpeed: new THREE.Vector3(0.008, 0.011, 0.005),
        phase: cfg.phase,
      });
    });

    const nutConfigs = [
      { pos: new THREE.Vector3(-1.85, 0.15, 1.25), dir: new THREE.Vector3(-0.35, 0.1, 0.35), phase: 0.9 },
      { pos: new THREE.Vector3(0.35, -1.55, 1.15), dir: new THREE.Vector3(0.2, -0.35, 0.35), phase: 2.1 },
      { pos: new THREE.Vector3(1.75, 0.65, -0.95), dir: new THREE.Vector3(0.4, 0.25, -0.25), phase: 3.4 },
    ];

    nutConfigs.forEach((cfg, idx) => {
      const nut = createHexNut(
        0.14,
        0.065,
        0.09,
        idx % 2 === 0 ? brassConnectorMat : chromeMat
      );
      nut.position.copy(cfg.pos);
      assemblyAnchor.add(nut);
      floatingParts.push({
        mesh: nut,
        basePos: cfg.pos.clone(),
        explodeDir: cfg.dir,
        rotSpeed: new THREE.Vector3(0.01, -0.009, 0.012),
        phase: cfg.phase,
      });
    });

    // Flanged pipe connector sleeve
    const connectorSleeve = new THREE.Group();
    const sleeveBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 0.38, 20),
      brassConnectorMat
    );
    const flangeA = new THREE.Mesh(
      new THREE.CylinderGeometry(0.25, 0.25, 0.05, 20),
      machinedAlumMat
    );
    flangeA.position.y = 0.17;
    const flangeB = flangeA.clone();
    flangeB.position.y = -0.17;
    connectorSleeve.add(sleeveBody, flangeA, flangeB);
    const sleevePos = new THREE.Vector3(-0.55, -0.35, 1.55);
    connectorSleeve.position.copy(sleevePos);
    connectorSleeve.rotation.set(0.6, 0.4, 0.7);
    assemblyAnchor.add(connectorSleeve);
    floatingParts.push({
      mesh: connectorSleeve,
      basePos: sleevePos,
      explodeDir: new THREE.Vector3(-0.25, -0.15, 0.45),
      rotSpeed: new THREE.Vector3(0.006, 0.009, -0.007),
      phase: 1.8,
    });

    // Machined Washers (floating & separating in exploded sequence)
    const washerConfigs = [
      { pos: new THREE.Vector3(0.95, 0.88, 1.35), dir: new THREE.Vector3(0.28, 0.22, 0.45), phase: 0.7 },
      { pos: new THREE.Vector3(-0.95, 0.65, 1.45), dir: new THREE.Vector3(-0.3, 0.2, 0.45), phase: 2.3 },
    ];

    washerConfigs.forEach((cfg) => {
      const washerShape = new THREE.Shape();
      washerShape.absarc(0, 0, 0.17, 0, Math.PI * 2, false);
      const washerHole = new THREE.Path();
      washerHole.absarc(0, 0, 0.08, 0, Math.PI * 2, true);
      washerShape.holes.push(washerHole);

      const washerGeo = new THREE.ExtrudeGeometry(washerShape, {
        depth: 0.032,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 2,
      });
      washerGeo.center();

      const washerMesh = new THREE.Mesh(washerGeo, chromeMat);
      washerMesh.position.copy(cfg.pos);
      washerMesh.castShadow = true;
      assemblyAnchor.add(washerMesh);
      floatingParts.push({
        mesh: washerMesh,
        basePos: cfg.pos.clone(),
        explodeDir: cfg.dir,
        rotSpeed: new THREE.Vector3(0.011, 0.007, -0.009),
        phase: cfg.phase,
      });
    });

    // =========================================================================
    // 2. PARTBRIDGE AI ECOSYSTEM INTEGRATION (Buyer AI -> Security Gateway -> Supplier AI)
    // =========================================================================

    // 2A. Animated Security Gateway Rings framing the mechanical core
    const gatewayGroup = new THREE.Group();
    gatewayGroup.position.set(0, 0, 0.2);
    rootGroup.add(gatewayGroup);

    const gatewayMat = new THREE.MeshStandardMaterial({
      color: 0x22c98a,
      emissive: 0x22c98a,
      emissiveIntensity: 0.9,
      metalness: 0.5,
      roughness: 0.25,
      transparent: true,
      opacity: 0.85,
    });

    const gatewayShieldRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.15, 0.032, 16, 96),
      gatewayMat
    );
    gatewayShieldRing.rotation.x = Math.PI / 2.35;
    gatewayGroup.add(gatewayShieldRing);

    const gatewayOuterRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.45, 0.02, 12, 96),
      new THREE.MeshBasicMaterial({
        color: 0x00d5ff,
        transparent: true,
        opacity: 0.42,
      })
    );
    gatewayOuterRing.rotation.y = Math.PI / 3.2;
    gatewayGroup.add(gatewayOuterRing);

    registerInteractive(gatewayGroup, 'PARTBRIDGE Security Gateway', [gatewayMat]);

    // 2B. Buyer AI Node (Left Hemisphere)
    const buyerPos = new THREE.Vector3(-3.05, 0.25, 0.45);
    const buyerGroup = new THREE.Group();
    buyerGroup.position.copy(buyerPos);
    rootGroup.add(buyerGroup);

    const buyerMat = new THREE.MeshStandardMaterial({
      color: 0x397bff,
      emissive: 0x00d5ff,
      emissiveIntensity: 0.95,
      roughness: 0.2,
      metalness: 0.4,
    });
    const buyerSphere = new THREE.Mesh(new THREE.SphereGeometry(0.42, 28, 28), buyerMat);
    buyerGroup.add(buyerSphere);

    const buyerOrbitalRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.68, 0.022, 12, 48),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.78 })
    );
    buyerOrbitalRing.rotation.x = Math.PI / 2.3;
    buyerGroup.add(buyerOrbitalRing);

    const buyerSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0x397bff,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
      })
    );
    buyerSprite.scale.set(1.9, 1.9, 1);
    buyerGroup.add(buyerSprite);

    registerInteractive(buyerGroup, 'Buyer AI Agent (BUY-AGT-001)', [buyerMat]);

    // 2C. Supplier AI Nodes (Right Hemisphere)
    const supplierPositions: THREE.Vector3[] = [
      new THREE.Vector3(2.85, 1.45, -0.35),
      new THREE.Vector3(3.15, 0.42, 0.65),
      new THREE.Vector3(3.0, -0.72, -0.55),
      new THREE.Vector3(2.65, -1.55, 0.55),
    ];

    const supplierGroup = new THREE.Group();
    rootGroup.add(supplierGroup);
    const supplierMeshes: THREE.Group[] = [];
    const supplierMats: THREE.MeshStandardMaterial[] = [];

    supplierPositions.forEach((pos, idx) => {
      const nodeGroup = new THREE.Group();
      nodeGroup.position.copy(pos);

      const mat = new THREE.MeshStandardMaterial({
        color: idx % 2 === 0 ? 0x875bff : 0x00d5ff,
        emissive: idx % 2 === 0 ? 0x7c3aed : 0x0284c7,
        emissiveIntensity: 0.95,
        roughness: 0.25,
        metalness: 0.45,
      });
      supplierMats.push(mat);

      const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.24, 20, 20), mat);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.38, 0.016, 10, 36),
        new THREE.MeshBasicMaterial({
          color: idx % 2 === 0 ? 0xb197ff : 0x00d5ff,
          transparent: true,
          opacity: 0.65,
        })
      );
      ring.rotation.x = Math.PI / 2.4;
      nodeGroup.add(sphere, ring);

      supplierGroup.add(nodeGroup);
      supplierMeshes.push(nodeGroup);
    });

    registerInteractive(supplierGroup, 'Verified Supplier AI Nodes', supplierMats);

    // 2D. Glowing Data Conduits & Animated Data Packets
    interface Packet {
      mesh: THREE.Group;
      curve: THREE.QuadraticBezierCurve3;
      t: number;
      speed: number;
    }

    const packets: Packet[] = [];
    const gatewayCenter = new THREE.Vector3(0, 0, 0.2);

    const createPacketMesh = (colorHex: number): THREE.Group => {
      const g = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.065, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: colorHex,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
        })
      );
      halo.scale.set(0.45, 0.45, 1);
      g.add(core, halo);
      return g;
    };

    // Buyer -> Security Gateway conduit
    const buyerCurve = new THREE.QuadraticBezierCurve3(
      buyerPos,
      new THREE.Vector3(-1.65, 0.85, 0.95),
      gatewayCenter
    );
    const buyerTube = new THREE.Mesh(
      new THREE.TubeGeometry(buyerCurve, 36, 0.018, 8, false),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.55 })
    );
    rootGroup.add(buyerTube);

    const buyerPacket1 = createPacketMesh(0x00d5ff);
    const buyerPacket2 = createPacketMesh(0x397bff);
    rootGroup.add(buyerPacket1, buyerPacket2);
    packets.push({ mesh: buyerPacket1, curve: buyerCurve, t: 0, speed: 0.0075 });
    packets.push({ mesh: buyerPacket2, curve: buyerCurve, t: 0.5, speed: 0.0075 });

    // Security Gateway -> Supplier Nodes conduits
    supplierPositions.forEach((sPos, idx) => {
      const mid = new THREE.Vector3(
        sPos.x * 0.52,
        sPos.y * 0.58 + (idx % 2 === 0 ? 0.5 : -0.45),
        sPos.z * 0.5 + 0.45
      );
      const curve = new THREE.QuadraticBezierCurve3(gatewayCenter, mid, sPos);
      const tubeColor = idx % 2 === 0 ? 0x22c98a : 0x875bff;
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 32, 0.015, 8, false),
        new THREE.MeshBasicMaterial({ color: tubeColor, transparent: true, opacity: 0.42 })
      );
      rootGroup.add(tube);

      const pkt = createPacketMesh(tubeColor);
      rootGroup.add(pkt);
      packets.push({
        mesh: pkt,
        curve,
        t: (idx * 0.23) % 1,
        speed: 0.0052 + (idx % 2) * 0.0018,
      });
    });

    // =========================================================================
    // 3. BLUE ENERGY PARTICLES TRAVELING BETWEEN MECHANICAL COMPONENTS
    // =========================================================================
    const energyCount = 180;
    const energyPositions = new Float32Array(energyCount * 3);
    const energyPhases = new Float32Array(energyCount);
    const energyRadii = new Float32Array(energyCount);

    for (let i = 0; i < energyCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const rad = 1.2 + Math.random() * 2.8;
      energyPhases[i] = angle;
      energyRadii[i] = rad;
      energyPositions[i * 3] = Math.cos(angle) * rad;
      energyPositions[i * 3 + 1] = (Math.random() - 0.5) * 3.4;
      energyPositions[i * 3 + 2] = Math.sin(angle) * rad * 0.65;
    }

    const energyGeo = new THREE.BufferGeometry();
    energyGeo.setAttribute('position', new THREE.BufferAttribute(energyPositions, 3));
    const energyMat = new THREE.PointsMaterial({
      color: 0x38bdf8,
      map: glowTex,
      size: 0.14,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const energyParticles = new THREE.Points(energyGeo, energyMat);
    rootGroup.add(energyParticles);

    // Subtle deep background stars
    const bgCount = 110;
    const bgPos = new Float32Array(bgCount * 3);
    for (let i = 0; i < bgCount; i++) {
      bgPos[i * 3] = (Math.random() - 0.5) * 18;
      bgPos[i * 3 + 1] = (Math.random() - 0.5) * 11;
      bgPos[i * 3 + 2] = -3 - Math.random() * 6;
    }
    const bgGeo = new THREE.BufferGeometry();
    bgGeo.setAttribute('position', new THREE.BufferAttribute(bgPos, 3));
    const bgStars = new THREE.Points(
      bgGeo,
      new THREE.PointsMaterial({ color: 0x64748b, size: 0.045, transparent: true, opacity: 0.5 })
    );
    scene.add(bgStars);

    // =========================================================================
    // 4. INTERACTIVITY: MOUSE PARALLAX + RAYCASTER HOVER HIGHLIGHTING
    // =========================================================================
    const targetRot = { x: 0, y: 0 };
    const pointerNDC = new THREE.Vector2(-99, -99);
    const raycaster = new THREE.Raycaster();
    let activeHoveredIndex = -1;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      targetRot.y = nx * 0.42;
      targetRot.x = ny * 0.26;

      pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const handlePointerLeave = () => {
      targetRot.x = 0;
      targetRot.y = 0;
      pointerNDC.set(-99, -99);
      if (activeHoveredIndex !== -1) {
        activeHoveredIndex = -1;
        setHoveredPart(null);
      }
    };

    container.addEventListener('pointermove', handlePointerMove);
    container.addEventListener('pointerleave', handlePointerLeave);

    // Responsive ResizeObserver + window resize
    const updateSize = () => {
      const w = container.clientWidth || 580;
      const h = container.clientHeight || 460;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    resizeObserver?.observe(container);
    window.addEventListener('resize', updateSize);

    // Watch dynamic reduced-motion changes
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncMotionPreference = () => {
      isReducedMotion = checkReducedMotion();
    };
    motionQuery.addEventListener('change', syncMotionPreference);
    const classObserver = new MutationObserver(syncMotionPreference);
    classObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    // =========================================================================
    // 5. CONTINUOUS ANIMATION LOOP
    // =========================================================================
    let frameId = 0;
    let clock = 0;

    const animate = () => {
      if (!isReducedMotion) {
        clock += 0.016;

        // 1. Gears rotate in opposite directions at matched ratio
        mainGear.rotation.z += 0.0085;
        counterGear.rotation.z -= 0.0085 * (18 / 12);
        pinionGear.rotation.z -= 0.0085 * (18 / 10);

        // 2. Bearing ball ring spins & exploded assembly separates/reassembles smoothly
        const explodePhase = 0.5 - 0.5 * Math.cos(clock * 0.55); // 0 -> 1 -> 0 smooth cycle
        ballRingGroup.rotation.z += 0.015;
        outerRaceGroup.rotation.z -= 0.004;
        innerRaceGroup.rotation.z += 0.01;

        outerRaceGroup.position.z = -explodePhase * 0.48;
        ballRingGroup.position.z = 0;
        innerRaceGroup.position.z = explodePhase * 0.48;

        // Slight axial separation on gear cluster and motor coupling
        counterGear.position.z = 0.08 + explodePhase * 0.28;
        pinionGear.position.z = 0.18 + explodePhase * 0.34;
        motorCouplingCollar.position.x = 0.38 + explodePhase * 0.25;

        // 3. Motor shaft rotates continuously
        motorShaftGroup.rotation.x += 0.045;

        // 4. Hydraulic piston extends & retracts smoothly
        pistonRodGroup.position.x = Math.sin(clock * 0.9) * 0.22;

        // 5. Gentle floating motion on main assemblies & hardware
        gearCluster.position.y = 0.22 + Math.sin(clock * 0.9) * 0.07;
        motorAssembly.position.y = 1.05 + Math.cos(clock * 0.85) * 0.06;
        hydraulicAssembly.position.y = -1.18 + Math.sin(clock * 1.05 + 1.2) * 0.06;
        bearingAssembly.position.y = -0.68 + Math.cos(clock * 1.1 + 0.5) * 0.07;

        floatingParts.forEach((fp) => {
          fp.mesh.position.set(
            fp.basePos.x + fp.explodeDir.x * explodePhase,
            fp.basePos.y +
              fp.explodeDir.y * explodePhase +
              Math.sin(clock * 1.2 + fp.phase) * 0.08,
            fp.basePos.z + fp.explodeDir.z * explodePhase
          );
          fp.mesh.rotation.x += fp.rotSpeed.x;
          fp.mesh.rotation.y += fp.rotSpeed.y;
          fp.mesh.rotation.z += fp.rotSpeed.z;
        });

        // 6. Buyer AI, Security Gateway & Supplier AI animations
        gatewayShieldRing.rotation.z += 0.007;
        gatewayOuterRing.rotation.x -= 0.005;
        gatewayOuterRing.rotation.z += 0.004;
        buyerOrbitalRing.rotation.z -= 0.012;
        buyerGroup.position.y = buyerPos.y + Math.sin(clock * 1.1) * 0.09;

        supplierMeshes.forEach((node, i) => {
          node.position.y = supplierPositions[i].y + Math.sin(clock * 1.3 + i * 0.9) * 0.1;
          node.rotation.y += 0.01;
        });

        packets.forEach((pkt) => {
          pkt.t = (pkt.t + pkt.speed) % 1;
          pkt.mesh.position.copy(pkt.curve.getPoint(pkt.t));
        });

        // 7. Blue energy particles orbiting & traveling between mechanical components
        const posAttr = energyGeo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < energyCount; i++) {
          const a = energyPhases[i] + clock * (0.28 + (i % 5) * 0.04);
          const r = energyRadii[i] + Math.sin(clock + i) * 0.18;
          posAttr.setX(i, Math.cos(a) * r);
          posAttr.setZ(i, Math.sin(a) * r * 0.6);
          posAttr.setY(i, ((posAttr.getY(i) + 0.006 + 1.7) % 3.4) - 1.7);
        }
        posAttr.needsUpdate = true;

        // 8. Subtle cinematic camera movement & mouse parallax
        camera.position.x += (Math.sin(clock * 0.35) * 0.35 - camera.position.x) * 0.04;
        camera.position.y += (0.35 + Math.cos(clock * 0.28) * 0.18 - camera.position.y) * 0.04;
        camera.position.z += (8.35 + Math.sin(clock * 0.24) * 0.22 - camera.position.z) * 0.04;
        camera.lookAt(0, 0, 0);

        rootGroup.rotation.y += (targetRot.y - rootGroup.rotation.y) * 0.06;
        rootGroup.rotation.x += (targetRot.x - rootGroup.rotation.x) * 0.06;
      }

      // 9. Raycaster hover highlight feedback
      if (pointerNDC.x > -2) {
        raycaster.setFromCamera(pointerNDC, camera);
        let foundIndex = -1;
        for (let i = 0; i < interactiveGroups.length; i++) {
          const hits = raycaster.intersectObject(interactiveGroups[i].group, true);
          if (hits.length > 0) {
            foundIndex = i;
            break;
          }
        }
        if (foundIndex !== activeHoveredIndex) {
          activeHoveredIndex = foundIndex;
          setHoveredPart(foundIndex >= 0 ? interactiveGroups[foundIndex].label : null);
        }
      }

      interactiveGroups.forEach((item, idx) => {
        const isHit = idx === activeHoveredIndex;
        const targetScale = isHit ? 1.07 : 1;
        item.baseScale += (targetScale - item.baseScale) * 0.12;
        item.group.scale.setScalar(item.baseScale);
        item.materials.forEach((mat, mIdx) => {
          const targetEmissive = isHit
            ? Math.max(item.baseEmissives[mIdx] + 0.55, 0.75)
            : item.baseEmissives[mIdx];
          mat.emissiveIntensity += (targetEmissive - mat.emissiveIntensity) * 0.14;
        });
      });

      renderer.render(scene, camera);
      frameId = requestAnimationFrame(animate);
    };

    animate();

    return () => {
      cancelAnimationFrame(frameId);
      container.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerleave', handlePointerLeave);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updateSize);
      motionQuery.removeEventListener('change', syncMotionPreference);
      classObserver.disconnect();

      // Dispose all geometries, materials, textures, and WebGL renderer
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        } else if (obj instanceof THREE.Sprite) {
          obj.material?.dispose();
        }
      });

      glowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (webglError) {
    return (
      <div
        className={`flex items-center justify-center rounded-3xl border border-[#397BFF]/25 bg-[#0C1324]/80 p-8 ${className}`}
      >
        <div className="text-center space-y-2">
          <div className="mx-auto w-20 h-20 rounded-full bg-gradient-to-br from-[#397BFF] to-[#00D5FF] opacity-80 blur-[1px]" />
          <p className="text-sm font-semibold text-[#F5F7FF]">
            3D Industrial Mechanical &amp; AI Assembly
          </p>
          <p className="text-xs text-[#9AA9C2]">
            Gears • Bearings • Motor • Hydraulics • Security Gateway
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative w-full h-full min-h-[380px] ${className}`}>
      <div
        ref={containerRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        aria-label="Interactive 3D industrial spare parts and AI procurement network visualization"
      />
      {hoveredPart && (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-xl border border-[#00D5FF]/45 bg-[#070B16]/85 backdrop-blur-md px-3 py-1.5 text-[11px] font-mono-tech text-[#00D5FF] shadow-[0_0_20px_rgba(0,213,255,0.25)]">
          Inspecting: <span className="text-[#F5F7FF] font-semibold">{hoveredPart}</span>
        </div>
      )}
    </div>
  );
};
