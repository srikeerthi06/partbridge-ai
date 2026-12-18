import * as THREE from 'three';

export interface AdaptiveThreeQuality {
  isMobile: boolean;
  pixelRatio: number;
  shadowMapEnabled: boolean;
  shadowMapSize: number;
  textParticleCount: number;
  ambientParticleCount: number;
}

export function getAdaptiveThreeQuality(width: number): AdaptiveThreeQuality {
  const isMobile = width < 768;
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const lowPower = isMobile || cores <= 4;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  return {
    isMobile,
    pixelRatio: isMobile ? Math.min(dpr, 1.35) : Math.min(dpr, 2),
    shadowMapEnabled: !isMobile,
    shadowMapSize: lowPower ? 512 : 1024,
    textParticleCount: isMobile ? 1200 : cores >= 8 ? 3200 : 2200,
    ambientParticleCount: isMobile ? 160 : 420,
  };
}

export interface AmbientBackgroundPreset {
  variant: 'auth' | 'workspace';
  canvasOpacity: number;
  scrimClass: string;
  targetFps: number;
  particleCount: number;
  parallaxStrength: number;
}

export function getAmbientBackgroundPreset(
  variant: 'auth' | 'workspace',
  width: number,
  reducedMotion = false,
): AmbientBackgroundPreset {
  const quality = getAdaptiveThreeQuality(width);
  const isAuth = variant === 'auth';
  return {
    variant,
    canvasOpacity: isAuth ? 0.92 : 0.72,
    scrimClass: isAuth
      ? 'bg-[radial-gradient(ellipse_at_center,rgba(6,10,21,0.22)_0%,rgba(6,10,21,0.72)_100%)]'
      : 'bg-gradient-to-b from-[#060A15]/45 via-[#060A15]/32 to-[#060A15]/75',
    targetFps: reducedMotion ? 0 : quality.isMobile ? 30 : 45,
    particleCount: quality.isMobile ? 90 : isAuth ? 210 : 160,
    parallaxStrength: reducedMotion ? 0 : quality.isMobile ? 0.18 : 0.42,
  };
}

export function checkReducedMotionPreference(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.classList.contains('reduced-motion')
  );
}

export function disposeThreeHierarchy(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      obj.geometry?.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((mat) => mat.dispose());
      } else {
        obj.material?.dispose();
      }
    } else if (obj instanceof THREE.Sprite) {
      obj.material?.dispose();
    }
  });
}

export function createGlowSpriteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.28, 'rgba(0,213,255,0.85)');
    grad.addColorStop(0.65, 'rgba(57,123,255,0.22)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export interface IndustrialMaterialPalette {
  brushedSteel: THREE.MeshStandardMaterial;
  machinedAlum: THREE.MeshStandardMaterial;
  darkGunmetal: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  copperAccent: THREE.MeshStandardMaterial;
  orangeSafety: THREE.MeshStandardMaterial;
  cyanEnergy: THREE.MeshStandardMaterial;
}

export function createIndustrialPalette(): IndustrialMaterialPalette {
  return {
    brushedSteel: new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.9,
      roughness: 0.22,
      emissive: 0x0f172a,
      emissiveIntensity: 0.12,
    }),
    machinedAlum: new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.88,
      roughness: 0.17,
      emissive: 0x0f172a,
      emissiveIntensity: 0.1,
    }),
    darkGunmetal: new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.84,
      roughness: 0.3,
      emissive: 0x090d16,
      emissiveIntensity: 0.18,
    }),
    chrome: new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      metalness: 0.96,
      roughness: 0.08,
      emissive: 0x0f172a,
      emissiveIntensity: 0.06,
    }),
    copperAccent: new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.9,
      roughness: 0.24,
      emissive: 0x0f172a,
      emissiveIntensity: 0.1,
    }),
    orangeSafety: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      metalness: 0.5,
      roughness: 0.32,
      emissive: 0x0369a1,
      emissiveIntensity: 0.42,
    }),
    cyanEnergy: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x2563eb,
      emissiveIntensity: 1.05,
      metalness: 0.3,
      roughness: 0.22,
    }),
  };
}

export function createPrecisionGear(options: {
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
    const x0 = Math.cos(a0) * rootRadius;
    const y0 = Math.sin(a0) * rootRadius;
    if (i === 0) shape.moveTo(x0, y0);
    else shape.lineTo(x0, y0);
    shape.lineTo(Math.cos(a1) * rootRadius, Math.sin(a1) * rootRadius);
    shape.lineTo(Math.cos(a2) * outerRadius, Math.sin(a2) * outerRadius);
    shape.lineTo(Math.cos(a3) * outerRadius, Math.sin(a3) * outerRadius);
    shape.lineTo(Math.cos(a4) * rootRadius, Math.sin(a4) * rootRadius);
  }
  shape.closePath();

  const bore = new THREE.Path();
  bore.absarc(0, 0, boreRadius, 0, Math.PI * 2, true);
  shape.holes.push(bore);

  if (cutouts > 0 && rootRadius - boreRadius > 0.32) {
    const holeRingR = (rootRadius + boreRadius) * 0.52;
    const holeR = Math.min((rootRadius - boreRadius) * 0.22, 0.14);
    for (let c = 0; c < cutouts; c++) {
      const angle = (c / cutouts) * Math.PI * 2;
      const hole = new THREE.Path();
      hole.absarc(Math.cos(angle) * holeRingR, Math.sin(angle) * holeRingR, holeR, 0, Math.PI * 2, true);
      shape.holes.push(hole);
    }
  }

  const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.018,
    bevelSegments: 2,
    curveSegments: 18,
  });
  extrudeGeo.center();

  const bodyMesh = new THREE.Mesh(extrudeGeo, material);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  gearGroup.add(bodyMesh);

  const hubGeo = new THREE.CylinderGeometry(boreRadius * 1.48, boreRadius * 1.48, thickness * 1.45, 24);
  hubGeo.rotateX(Math.PI / 2);
  const hubMesh = new THREE.Mesh(hubGeo, hubMaterial);
  hubMesh.castShadow = true;
  gearGroup.add(hubMesh);

  const boltGeo = new THREE.CylinderGeometry(0.026, 0.026, thickness * 1.6, 6);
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

export interface BearingRig {
  group: THREE.Group;
  outerRace: THREE.Group;
  ballRing: THREE.Group;
  innerRace: THREE.Group;
}

export function createExplodedBearingAssembly(palette: IndustrialMaterialPalette, scale = 1): BearingRig {
  const group = new THREE.Group();
  group.scale.setScalar(scale);

  const outerRace = new THREE.Group();
  const outerMesh = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.11, 20, 48), palette.chrome);
  outerMesh.castShadow = true;
  outerRace.add(outerMesh);
  group.add(outerRace);

  const ballRing = new THREE.Group();
  const ballGeo = new THREE.SphereGeometry(0.105, 18, 18);
  const ballCount = 12;
  for (let i = 0; i < ballCount; i++) {
    const a = (i / ballCount) * Math.PI * 2;
    const ball = new THREE.Mesh(ballGeo, palette.chrome);
    ball.position.set(Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0);
    ball.castShadow = true;
    ballRing.add(ball);
  }
  const cage = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.032, 12, 42), palette.copperAccent);
  ballRing.add(cage);
  group.add(ballRing);

  const innerRace = new THREE.Group();
  const innerMesh = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.082, 18, 40), palette.machinedAlum);
  innerMesh.castShadow = true;
  const seal = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.016, 8, 40), palette.cyanEnergy);
  innerRace.add(innerMesh, seal);
  group.add(innerRace);

  return { group, outerRace, ballRing, innerRace };
}

export interface MotorRig {
  group: THREE.Group;
  shaft: THREE.Group;
  coupling: THREE.Mesh;
}

export function createIndustrialMotor(palette: IndustrialMaterialPalette, scale = 1): MotorRig {
  const group = new THREE.Group();
  group.scale.setScalar(scale);

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 1.25, 28), palette.darkGunmetal);
  body.rotation.z = Math.PI / 2;
  body.castShadow = true;
  group.add(body);

  for (let f = 0; f < 10; f++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.03, 1.12), palette.machinedAlum);
    fin.rotation.x = (f / 10) * Math.PI;
    group.add(fin);
  }

  const terminalBox = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.25, 0.38), palette.machinedAlum);
  terminalBox.position.set(-0.08, 0.58, 0);
  const accentStrip = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.05, 0.39), palette.orangeSafety);
  accentStrip.position.set(-0.08, 0.68, 0);
  group.add(terminalBox, accentStrip);

  const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.12, 28), palette.brushedSteel);
  flange.rotation.z = Math.PI / 2;
  flange.position.set(0.64, 0, 0);
  group.add(flange);

  const shaft = new THREE.Group();
  shaft.position.set(0.68, 0, 0);
  group.add(shaft);

  const shaftRod = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 1.1, 20), palette.chrome);
  shaftRod.rotation.z = Math.PI / 2;
  shaftRod.position.set(0.52, 0, 0);
  const shaftKey = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.05, 0.05), palette.cyanEnergy);
  shaftKey.position.set(0.65, 0.13, 0);
  const coupling = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.2, 22), palette.copperAccent);
  coupling.rotation.z = Math.PI / 2;
  coupling.position.set(0.42, 0, 0);
  shaft.add(shaftRod, shaftKey, coupling);

  return { group, shaft, coupling };
}

export interface RoboticArmRig {
  group: THREE.Group;
  shoulderPivot: THREE.Group;
  elbowPivot: THREE.Group;
  wristPivot: THREE.Group;
}

export function createRoboticArm(palette: IndustrialMaterialPalette): RoboticArmRig {
  const group = new THREE.Group();

  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.66, 0.45, 24), palette.darkGunmetal);
  pedestal.position.y = 0.225;
  pedestal.castShadow = true;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.14, 24), palette.orangeSafety);
  collar.position.y = 0.5;
  group.add(pedestal, collar);

  const shoulderPivot = new THREE.Group();
  shoulderPivot.position.y = 0.62;
  group.add(shoulderPivot);

  const shoulderJoint = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.46, 20), palette.brushedSteel);
  shoulderJoint.rotation.x = Math.PI / 2;
  const lowerArm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.45, 0.26), palette.machinedAlum);
  lowerArm.position.y = 0.72;
  lowerArm.castShadow = true;
  shoulderPivot.add(shoulderJoint, lowerArm);

  const elbowPivot = new THREE.Group();
  elbowPivot.position.y = 1.45;
  shoulderPivot.add(elbowPivot);

  const elbowJoint = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.4, 20), palette.orangeSafety);
  elbowJoint.rotation.x = Math.PI / 2;
  const upperArm = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.19, 0.2), palette.brushedSteel);
  upperArm.position.x = 0.58;
  upperArm.castShadow = true;
  elbowPivot.add(elbowJoint, upperArm);

  const wristPivot = new THREE.Group();
  wristPivot.position.x = 1.18;
  elbowPivot.add(wristPivot);

  const gripperBase = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.22, 16), palette.darkGunmetal);
  gripperBase.rotation.z = Math.PI / 2;
  const fingerTop = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.04, 0.08), palette.chrome);
  fingerTop.position.set(0.2, 0.08, 0);
  const fingerBottom = fingerTop.clone();
  fingerBottom.position.y = -0.08;
  const sensorBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 12), palette.cyanEnergy);
  sensorBeacon.position.set(0.16, 0, 0.11);
  wristPivot.add(gripperBase, fingerTop, fingerBottom, sensorBeacon);

  return { group, shoulderPivot, elbowPivot, wristPivot };
}

export interface ConveyorRig {
  group: THREE.Group;
  slats: THREE.InstancedMesh;
  slatCount: number;
  rollers: THREE.Mesh[];
  movingParts: THREE.Mesh[];
  length: number;
}

export function createConveyorSystem(palette: IndustrialMaterialPalette, length = 10): ConveyorRig {
  const group = new THREE.Group();

  const railGeo = new THREE.BoxGeometry(length, 0.16, 0.1);
  const railLeft = new THREE.Mesh(railGeo, palette.darkGunmetal);
  railLeft.position.set(0, 0, 0.72);
  const railRight = new THREE.Mesh(railGeo, palette.darkGunmetal);
  railRight.position.set(0, 0, -0.72);
  group.add(railLeft, railRight);

  const legGeo = new THREE.BoxGeometry(0.12, 1.4, 0.12);
  for (let x = -length * 0.4; x <= length * 0.4; x += length * 0.4) {
    const legL = new THREE.Mesh(legGeo, palette.darkGunmetal);
    legL.position.set(x, -0.75, 0.7);
    const legR = new THREE.Mesh(legGeo, palette.darkGunmetal);
    legR.position.set(x, -0.75, -0.7);
    group.add(legL, legR);
  }

  const rollers: THREE.Mesh[] = [];
  const rollerGeo = new THREE.CylinderGeometry(0.1, 0.1, 1.32, 16);
  rollerGeo.rotateX(Math.PI / 2);
  const rollerCount = 12;
  for (let i = 0; i < rollerCount; i++) {
    const rx = -length / 2 + (i + 0.5) * (length / rollerCount);
    const roller = new THREE.Mesh(rollerGeo, palette.brushedSteel);
    roller.position.set(rx, 0, 0);
    group.add(roller);
    rollers.push(roller);
  }

  const slatCount = 26;
  const slatGeo = new THREE.BoxGeometry(0.18, 0.035, 1.24);
  const slats = new THREE.InstancedMesh(slatGeo, palette.machinedAlum, slatCount);
  slats.receiveShadow = true;
  group.add(slats);

  const movingParts: THREE.Mesh[] = [];
  const crateGeo = new THREE.BoxGeometry(0.46, 0.3, 0.46);
  const housingRingGeo = new THREE.TorusGeometry(0.22, 0.075, 12, 24);
  for (let p = 0; p < 5; p++) {
    const mesh =
      p % 2 === 0
        ? new THREE.Mesh(housingRingGeo, p === 0 ? palette.copperAccent : palette.chrome)
        : new THREE.Mesh(crateGeo, palette.darkGunmetal);
    if (p % 2 === 0) mesh.rotation.x = Math.PI / 2;
    mesh.position.set(-length / 2 + (p / 5) * length, 0.24, 0);
    mesh.castShadow = true;
    group.add(mesh);
    movingParts.push(mesh);
  }

  return { group, slats, slatCount, rollers, movingParts, length };
}

export interface AxialPumpRig {
  group: THREE.Group;
  rotorGroup: THREE.Group;
  pistons: THREE.Mesh[];
}

/**
 * Procedural 3D High-Pressure Axial Piston Hydraulic Pump assembly.
 */
export function createAxialPumpAssembly(
  palette: IndustrialMaterialPalette,
  scale = 1,
): AxialPumpRig {
  const group = new THREE.Group();
  group.scale.setScalar(scale);

  // Heavy cast-steel housing
  const mainBarrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.68, 0.74, 1.35, 32),
    palette.darkGunmetal,
  );
  mainBarrel.rotation.z = Math.PI / 2;
  mainBarrel.castShadow = true;
  group.add(mainBarrel);

  // Bolt flange collar
  const mountFlange = new THREE.Mesh(
    new THREE.CylinderGeometry(0.86, 0.86, 0.14, 32),
    palette.brushedSteel,
  );
  mountFlange.rotation.z = Math.PI / 2;
  mountFlange.position.x = -0.64;
  group.add(mountFlange);

  // Rotating internal piston barrel + 7 chrome axial pistons
  const rotorGroup = new THREE.Group();
  group.add(rotorGroup);

  const rotorCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.42, 0.9, 24),
    palette.machinedAlum,
  );
  rotorCore.rotation.z = Math.PI / 2;
  rotorCore.position.x = 0.28;
  rotorGroup.add(rotorCore);

  const pistons: THREE.Mesh[] = [];
  const pistonGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.48, 14);
  pistonGeo.rotateZ(Math.PI / 2);
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * Math.PI * 2;
    const p = new THREE.Mesh(pistonGeo, palette.chrome);
    p.position.set(0.68, Math.sin(angle) * 0.27, Math.cos(angle) * 0.27);
    rotorGroup.add(p);
    pistons.push(p);
  }

  // Twin high-pressure manifold ports + amber telemetry band
  const portGeo = new THREE.CylinderGeometry(0.16, 0.18, 0.34, 18);
  const portTop = new THREE.Mesh(portGeo, palette.brushedSteel);
  portTop.position.set(0.05, 0.78, 0.18);
  const portSide = new THREE.Mesh(portGeo, palette.brushedSteel);
  portSide.rotation.x = Math.PI / 2;
  portSide.position.set(-0.08, 0.18, 0.78);

  const driveShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.15, 0.15, 0.75, 20),
    palette.chrome,
  );
  driveShaft.rotation.z = Math.PI / 2;
  driveShaft.position.x = -1.0;

  const pressureRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.72, 0.024, 12, 48),
    palette.orangeSafety,
  );
  pressureRing.rotation.y = Math.PI / 2;
  pressureRing.position.x = 0.32;

  group.add(portTop, portSide, driveShaft, rotorGroup, pressureRing);
  return { group, rotorGroup, pistons };
}

export interface SolenoidValveRig {
  group: THREE.Group;
  plunger: THREE.Group;
  coilGlow: THREE.Mesh;
}

/**
 * Procedural 3D Pneumatic Solenoid Actuator & Manifold Valve assembly.
 */
export function createSolenoidValveAssembly(
  palette: IndustrialMaterialPalette,
  scale = 1,
): SolenoidValveRig {
  const group = new THREE.Group();
  group.scale.setScalar(scale);

  // Machined manifold valve body
  const manifold = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.56, 0.78),
    palette.machinedAlum,
  );
  manifold.position.y = -0.32;
  manifold.castShadow = true;
  group.add(manifold);

  // Three threaded pneumatic ports along front/sides
  const portGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.24, 18);
  portGeo.rotateX(Math.PI / 2);
  [-0.45, 0, 0.45].forEach((px) => {
    const port = new THREE.Mesh(portGeo, palette.brushedSteel);
    port.position.set(px, -0.32, 0.45);
    group.add(port);
  });

  // Left & right end caps
  const capGeo = new THREE.BoxGeometry(0.18, 0.52, 0.72);
  const capLeft = new THREE.Mesh(capGeo, palette.darkGunmetal);
  capLeft.position.set(-0.84, -0.32, 0);
  const capRight = new THREE.Mesh(capGeo, palette.darkGunmetal);
  capRight.position.set(0.84, -0.32, 0);
  group.add(capLeft, capRight);

  // Top electromagnetic solenoid coil tower + actuated plunger
  const coilBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 0.78, 0.64),
    palette.darkGunmetal,
  );
  coilBody.position.set(-0.18, 0.34, 0);
  coilBody.castShadow = true;

  const coilGlow = new THREE.Mesh(
    new THREE.TorusGeometry(0.32, 0.025, 10, 36),
    palette.cyanEnergy,
  );
  coilGlow.rotation.x = Math.PI / 2;
  coilGlow.position.set(-0.18, 0.72, 0);

  const plunger = new THREE.Group();
  plunger.position.set(-0.18, 0.78, 0);
  const plungerStem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.1, 0.44, 18),
    palette.chrome,
  );
  plungerStem.position.y = 0.16;
  const plungerCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.12, 20),
    palette.orangeSafety,
  );
  plungerCap.position.y = 0.4;
  plunger.add(plungerStem, plungerCap);

  // Secondary pilot regulator dial
  const dialBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.24, 0.45, 22),
    palette.brushedSteel,
  );
  dialBody.position.set(0.45, 0.18, 0);

  group.add(coilBody, coilGlow, plunger, dialBody);
  return { group, plunger, coilGlow };
}

/**
 * Generates target 3D particle coordinates spelling "PARTBRIDGE AI" using an offscreen 2D canvas.
 * Samples luminance points cleanly across canvas text and normalizes into local world coordinates.
 */
export function sampleParticleTextPoints(text: string, targetCount: number): Float32Array {
  const out = new Float32Array(targetCount * 3);
  if (typeof document === 'undefined') {
    for (let i = 0; i < targetCount; i++) {
      out[i * 3] = (Math.random() - 0.5) * 9;
      out[i * 3 + 1] = (Math.random() - 0.5) * 1.4;
      out[i * 3 + 2] = (Math.random() - 0.5) * 0.4;
    }
    return out;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 220;
  const ctx = canvas.getContext('2d');
  const candidates: Array<[number, number]> = [];

  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 112px "Space Grotesk", "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);

    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const step = 3;
    for (let y = 0; y < canvas.height; y += step) {
      for (let x = 0; x < canvas.width; x += step) {
        const alpha = data[(y * canvas.width + x) * 4 + 3];
        if (alpha > 128) {
          const nx = ((x / canvas.width) - 0.5) * 10.8;
          const ny = (0.5 - (y / canvas.height)) * 2.3;
          candidates.push([nx, ny]);
        }
      }
    }
  }

  if (candidates.length === 0) {
    for (let i = 0; i < targetCount; i++) {
      out[i * 3] = ((i / Math.max(1, targetCount - 1)) - 0.5) * 8;
      out[i * 3 + 1] = Math.sin(i * 0.3) * 0.45;
      out[i * 3 + 2] = 0;
    }
    return out;
  }

  for (let i = 0; i < targetCount; i++) {
    const pick = candidates[Math.floor((i / targetCount) * candidates.length) % candidates.length];
    out[i * 3] = pick[0] + (Math.random() - 0.5) * 0.035;
    out[i * 3 + 1] = pick[1] + (Math.random() - 0.5) * 0.035;
    out[i * 3 + 2] = (Math.random() - 0.5) * 0.24;
  }

  return out;
}
