import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

type ViewKind = 'landing' | 'login' | 'buyer' | 'supplier';
type LampThemeKey = 'amber' | 'cyan' | 'violet';

const LAMP_THEMES: Record<LampThemeKey, { hex: number; rgb: string; label: string }> = {
  amber: { hex: 0xf97316, rgb: '249, 115, 22', label: 'Amber' },
  cyan: { hex: 0x06b6d4, rgb: '6, 182, 212', label: 'Cyan' },
  violet: { hex: 0x8b5cf6, rgb: '139, 92, 246', label: 'Violet' },
};

function resolveView(pathname: string): { view: ViewKind; buyerZone: number; supplierZone: number } {
  const p = (pathname || '/').toLowerCase();
  if (p.startsWith('/login') || p.startsWith('/register') || p.startsWith('/signin') || p.startsWith('/signup')) {
    return { view: 'login', buyerZone: 0, supplierZone: 0 };
  }
  if (p.startsWith('/buyer')) {
    let z = 0;
    if (p.includes('enquir') || p.includes('quotation')) z = 1;
    else if (p.includes('order')) z = 2;
    else if (p.includes('call') || p.includes('voice') || p.includes('setting')) z = 3;
    return { view: 'buyer', buyerZone: z, supplierZone: 0 };
  }
  if (p.startsWith('/supplier')) {
    let z = 0;
    if (p.includes('agent') || p.includes('enquir') || p.includes('quotation')) z = 1;
    else if (p.includes('order')) z = 2;
    return { view: 'supplier', buyerZone: 0, supplierZone: z };
  }
  return { view: 'landing', buyerZone: 0, supplierZone: 0 };
}

function detectIsLightMode(): boolean {
  const html = document.documentElement;
  const body = document.body;
  if (body.classList.contains('day-mode') || body.classList.contains('light') || html.classList.contains('light')) {
    return true;
  }
  if (html.getAttribute('data-theme') === 'light' || body.getAttribute('data-theme') === 'light') {
    return true;
  }
  if (html.getAttribute('data-theme') === 'dark' || body.getAttribute('data-theme') === 'dark' || html.classList.contains('dark')) {
    return false;
  }
  try {
    const stored = (localStorage.getItem('partbridge-theme') || localStorage.getItem('theme') || '').toLowerCase();
    if (stored === 'light') return true;
    if (stored === 'dark') return false;
  } catch {
    // ignore storage access issues
  }
  return false;
}

const CHAPTER_LABELS = ['01 Motor Bay', '02 Hydraulic Pump', '03 Robotic QC', '04 Nagpur & MH Hub'];

export const RefFactory3DBackground: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pathname, setPathname] = useState<string>(() => (typeof window !== 'undefined' ? window.location.pathname : '/'));
  const [chapter, setChapter] = useState<number>(0);
  const [xray, setXray] = useState<boolean>(false);
  const [view3dOnly, setView3dOnly] = useState<boolean>(false);
  const [lampOn, setLampOn] = useState<boolean>(true);
  const [lampColor, setLampColor] = useState<LampThemeKey>('amber');

  const routeInfo = resolveView(pathname);
  const viewRef = useRef<ViewKind>(routeInfo.view);
  const buyerZoneRef = useRef<number>(routeInfo.buyerZone);
  const supplierZoneRef = useRef<number>(routeInfo.supplierZone);
  const chapterRef = useRef<number>(0);
  const manualLockRef = useRef<boolean>(false);
  const xrayRef = useRef<boolean>(false);
  const lampOnRef = useRef<boolean>(true);
  const lampColorRef = useRef<LampThemeKey>('amber');
  const lampSwingVelRef = useRef<number>(0);
  const lampCordPullRef = useRef<number>(0);

  viewRef.current = routeInfo.view;
  buyerZoneRef.current = routeInfo.buyerZone;
  supplierZoneRef.current = routeInfo.supplierZone;
  chapterRef.current = chapter;
  xrayRef.current = xray;
  lampOnRef.current = lampOn;
  lampColorRef.current = lampColor;

  useEffect(() => {
    const syncRoute = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', syncRoute);
    const origPush = window.history.pushState.bind(window.history);
    const origReplace = window.history.replaceState.bind(window.history);
    window.history.pushState = function (...args: Parameters<History['pushState']>) {
      origPush(...args);
      syncRoute();
    };
    window.history.replaceState = function (...args: Parameters<History['replaceState']>) {
      origReplace(...args);
      syncRoute();
    };
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.history.pushState = origPush;
      window.history.replaceState = origReplace;
    };
  }, []);

  useEffect(() => {
    document.body.dataset.pbRef3d = '1';
    if (routeInfo.view !== 'landing' && view3dOnly) {
      setView3dOnly(false);
    }
    return () => {
      delete document.body.dataset.pbRef3d;
    };
  }, [routeInfo.view, view3dOnly]);

  useEffect(() => {
    document.body.classList.toggle('pb-view-3d-only', view3dOnly && routeInfo.view === 'landing');
    return () => {
      document.body.classList.remove('pb-view-3d-only');
    };
  }, [view3dOnly, routeInfo.view]);

  useEffect(() => {
    const th = LAMP_THEMES[lampColor];
    document.body.classList.toggle('pb-lamp-on', lampOn && routeInfo.view === 'login');
    document.documentElement.style.setProperty('--pb-lamp-color', th.label === 'Amber' ? '#F97316' : th.label === 'Cyan' ? '#06B6D4' : '#8B5CF6');
    document.documentElement.style.setProperty('--pb-lamp-rgb', th.rgb);
    return () => {
      document.body.classList.remove('pb-lamp-on');
    };
  }, [lampOn, lampColor, routeInfo.view]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    const clock = new THREE.Clock();
    let rafId = 0;
    let mouseNX = 0;
    let mouseNY = 0;
    let xrayProgress = 0;
    let lampSwingAngle = 0.06;

    // --- SCENE 1: REAL FACTORY (Motor Bay + Hydraulic Pump + Robotic QC + 5 Technicians + Hub Arcs) ---
    const factoryScene = new THREE.Scene();
    const factoryFog = new THREE.FogExp2(0x070b14, 0.026);
    factoryScene.fog = factoryFog;
    const factoryCamera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.1, 120);
    const FACTORY_CAM_CHAPTERS = [
      { pos: new THREE.Vector3(-4.2, 3.3, 8.6), look: new THREE.Vector3(-4.8, 1.4, 0.2) },
      { pos: new THREE.Vector3(4.2, 3.1, 8.4), look: new THREE.Vector3(4.2, 1.3, 0.0) },
      { pos: new THREE.Vector3(0.2, 4.1, 4.6), look: new THREE.Vector3(0.0, 1.2, -7.2) },
      { pos: new THREE.Vector3(0.0, 9.8, 14.5), look: new THREE.Vector3(0.0, 1.0, -2.5) },
    ];
    factoryCamera.position.copy(FACTORY_CAM_CHAPTERS[0].pos);

    const factoryAmbient = new THREE.AmbientLight(0x94a3b8, 0.65);
    factoryScene.add(factoryAmbient);
    const factorySun = new THREE.DirectionalLight(0xffffff, 1.25);
    factorySun.position.set(10, 18, 12);
    factoryScene.add(factorySun);

    const bay1Light = new THREE.PointLight(0xf97316, 2.6, 18);
    bay1Light.position.set(-5.2, 4.6, 1.2);
    factoryScene.add(bay1Light);

    const bay2Light = new THREE.PointLight(0x06b6d4, 2.8, 18);
    bay2Light.position.set(4.5, 4.6, 1.2);
    factoryScene.add(bay2Light);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 50),
      new THREE.MeshStandardMaterial({ color: 0x0c1322, roughness: 0.42, metalness: 0.35 }),
    );
    floor.rotation.x = -Math.PI / 2;
    factoryScene.add(floor);

    const grid = new THREE.GridHelper(52, 52, 0x06b6d4, 0x162238);
    grid.position.y = 0.015;
    if (!Array.isArray(grid.material)) {
      grid.material.opacity = 0.26;
      grid.material.transparent = true;
    }
    factoryScene.add(grid);

    const aisleStripeMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.55 });
    [-1.1, 1.1].forEach((ax) => {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 26), aisleStripeMat);
      s.rotation.x = -Math.PI / 2;
      s.position.set(ax, 0.02, -4);
      factoryScene.add(s);
    });

    const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.8, roughness: 0.35 });
    for (let z = -14; z <= 8; z += 7.5) {
      [-11.5, 11.5].forEach((x) => {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.45, 9.5, 0.45), steelMat);
        col.position.set(x, 4.75, z);
        factoryScene.add(col);
      });
      const truss = new THREE.Mesh(new THREE.BoxGeometry(23.4, 0.38, 0.32), steelMat);
      truss.position.set(0, 9.2, z);
      factoryScene.add(truss);
    }

    const craneMat = new THREE.MeshStandardMaterial({ color: 0xeab308, metalness: 0.5, roughness: 0.38 });
    const craneBridge = new THREE.Group();
    const beam = new THREE.Mesh(new THREE.BoxGeometry(22.4, 0.55, 0.7), craneMat);
    beam.position.y = 7.8;
    craneBridge.add(beam);
    const craneTrolley = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.65, 1.1), steelMat);
    craneTrolley.position.set(0, 7.2, 0);
    craneBridge.add(craneTrolley);
    factoryScene.add(craneBridge);

    // Bay 01: 75 kW AC Motor
    const motorGroup = new THREE.Group();
    motorGroup.position.set(-5.0, 1.45, 0.2);
    const ped1 = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.55, 2.2), steelMat);
    ped1.position.y = -1.18;
    motorGroup.add(ped1);
    const motorHousingMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.82, roughness: 0.3, transparent: true, opacity: 1 });
    const stator = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 2.1, 32), motorHousingMat);
    stator.rotation.z = Math.PI / 2;
    motorGroup.add(stator);
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.05, 0.18), motorHousingMat);
      fin.position.set(0, Math.cos(ang) * 0.96, Math.sin(ang) * 0.96);
      fin.rotation.x = -ang;
      motorGroup.add(fin);
    }
    const jBox = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.42, 0.62), new THREE.MeshStandardMaterial({ color: 0xf97316, metalness: 0.45, roughness: 0.35 }));
    jBox.position.set(0, 1.14, 0);
    motorGroup.add(jBox);
    const motorFrontBell = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.92, 0.34, 28), steelMat);
    motorFrontBell.rotation.z = Math.PI / 2;
    motorFrontBell.position.x = 1.22;
    motorGroup.add(motorFrontBell);
    const motorRearBell = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.86, 0.34, 28), steelMat);
    motorRearBell.rotation.z = Math.PI / 2;
    motorRearBell.position.x = -1.22;
    motorGroup.add(motorRearBell);
    const copperMat = new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0xea580c, emissiveIntensity: 0.65, metalness: 0.85, roughness: 0.2 });
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.14, 14, 32), copperMat);
    coil.rotation.y = Math.PI / 2;
    motorGroup.add(coil);
    const motorRotor = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 3.6, 20), new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.95, roughness: 0.12 }));
    shaft.rotation.z = Math.PI / 2;
    motorRotor.add(shaft);
    const rotorCore = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 1.6, 24), new THREE.MeshStandardMaterial({ color: 0x06b6d4, emissive: 0x0891b2, emissiveIntensity: 0.4, metalness: 0.8, roughness: 0.25 }));
    rotorCore.rotation.z = Math.PI / 2;
    motorRotor.add(rotorCore);
    const motorFan = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.12, 12), copperMat);
    motorFan.rotation.z = Math.PI / 2;
    motorFan.position.x = -0.95;
    motorRotor.add(motorFan);
    motorGroup.add(motorRotor);
    factoryScene.add(motorGroup);

    // Bay 02: 350-Bar Axial-Piston Hydraulic Pump (7 pistons)
    const pumpGroup = new THREE.Group();
    pumpGroup.position.set(4.6, 1.35, 0.0);
    const ped2 = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.55, 2.2), steelMat);
    ped2.position.y = -1.08;
    pumpGroup.add(ped2);
    const pumpShellMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, metalness: 0.8, roughness: 0.28, transparent: true, opacity: 1 });
    const pumpBody = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.94, 1.95, 28), pumpShellMat);
    pumpBody.rotation.z = Math.PI / 2;
    pumpGroup.add(pumpBody);
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.88, roughness: 0.22 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.96, roughness: 0.1 });
    const pumpBarrel = new THREE.Group();
    const barrelCore = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.92, 24), brassMat);
    barrelCore.rotation.z = Math.PI / 2;
    pumpBarrel.add(barrelCore);
    const pumpPistons: Array<{ mesh: THREE.Mesh; angle: number }> = [];
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * Math.PI * 2;
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.68, 12), chromeMat);
      p.rotation.z = Math.PI / 2;
      p.position.set(0.35, Math.cos(ang) * 0.34, Math.sin(ang) * 0.34);
      pumpBarrel.add(p);
      pumpPistons.push({ mesh: p, angle: ang });
    }
    pumpGroup.add(pumpBarrel);
    const manifold = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, 0.72), brassMat);
    manifold.position.set(0.15, 0.95, 0);
    pumpGroup.add(manifold);
    factoryScene.add(pumpGroup);

    // Bay 03: Robotic QC Conveyor + Dual Arms + TIG Weld Sparks
    const convGroup = new THREE.Group();
    convGroup.position.set(0, 0, -7.2);
    const convBed = new THREE.Mesh(new THREE.BoxGeometry(13.5, 0.35, 1.8), steelMat);
    convBed.position.y = 0.75;
    convGroup.add(convBed);
    const gateArch = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.8, 2.2), new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.75, roughness: 0.3 }));
    gateArch.position.set(0, 1.5, 0);
    convGroup.add(gateArch);
    const qcLaserMat = new THREE.MeshBasicMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.5, side: THREE.DoubleSide });
    const qcLaserPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 2.2), qcLaserMat);
    qcLaserPlane.rotation.y = Math.PI / 2;
    qcLaserPlane.position.set(0, 1.4, 0);
    convGroup.add(qcLaserPlane);

    const makeRobotArm = (rx: number) => {
      const base = new THREE.Group();
      base.position.set(rx, 0, -1.65);
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.44, 0.7, 16), steelMat);
      ped.position.y = 0.35;
      base.add(ped);
      const lower = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.35, 0.24), craneMat);
      lower.position.set(0, 1.25, 0.25);
      lower.rotation.x = 0.35;
      base.add(lower);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.15, 0.18), new THREE.MeshStandardMaterial({ color: 0xf97316, metalness: 0.5, roughness: 0.35 }));
      upper.position.set(0, 1.95, 0.95);
      upper.rotation.x = 1.15;
      base.add(upper);
      convGroup.add(base);
      return base;
    };
    const robotArm1 = makeRobotArm(-2.4);
    const robotArm2 = makeRobotArm(2.4);

    const crateMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });
    const tapeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0x9a3412, emissiveIntensity: 0.35 });
    const qcCrates: THREE.Group[] = [];
    for (let i = 0; i < 5; i++) {
      const c = new THREE.Group();
      c.add(new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.65, 0.95), crateMat));
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.12, 0.24), tapeMat);
      strip.position.y = 0.28;
      c.add(strip);
      c.position.set(-5.8 + i * 2.9, 1.25, 0);
      convGroup.add(c);
      qcCrates.push(c);
    }
    factoryScene.add(convGroup);

    const weldArcLight = new THREE.PointLight(0x38bdf8, 4.5, 9);
    weldArcLight.position.set(6.2, 1.15, -5.8);
    factoryScene.add(weldArcLight);
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
    const sparkGeo = new THREE.BoxGeometry(0.05, 0.05, 0.05);
    const weldSparks: Array<{ mesh: THREE.Mesh; vx: number; vy: number; vz: number; life: number }> = [];
    for (let i = 0; i < 60; i++) {
      const sp = new THREE.Mesh(sparkGeo, sparkMat);
      sp.position.set(6.2, 1.15, -5.8);
      factoryScene.add(sp);
      weldSparks.push({ mesh: sp, vx: (Math.random() - 0.5) * 0.09, vy: 0.04 + Math.random() * 0.09, vz: (Math.random() - 0.5) * 0.09, life: Math.random() });
    }

    // 5 Working Human Technicians
    const workers: Array<{ group: THREE.Group; leftArm: THREE.Group; rightArm: THREE.Group; taskType: string; phase: number }> = [];
    const buildTech = (x: number, z: number, rotY: number, taskType: string) => {
      const g = new THREE.Group();
      const suitMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72, metalness: 0.1 });
      const vestMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.55 });
      const stripeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0x38bdf8, emissiveIntensity: 0.25 });
      const skinMat = new THREE.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.65 });
      const hatMat = new THREE.MeshStandardMaterial({ color: taskType === 'weld' ? 0x0f172a : 0xfacc15, roughness: 0.35, metalness: 0.25 });
      const bootMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.85 });
      [-0.13, 0.13].forEach((lx) => {
        const boot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.24), bootMat);
        boot.position.set(lx, 0.06, 0.03);
        g.add(boot);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.068, 0.76, 12), suitMat);
        leg.position.set(lx, 0.48, 0);
        g.add(leg);
      });
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.17, 0.58, 14), vestMat);
      torso.position.y = 1.14;
      g.add(torso);
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.19, 0.07, 14), stripeMat);
      stripe.position.y = 1.05;
      g.add(stripe);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 16), skinMat);
      head.position.y = 1.58;
      g.add(head);
      const hat = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58), hatMat);
      hat.position.y = 1.62;
      g.add(hat);
      const leftArm = new THREE.Group();
      leftArm.position.set(-0.26, 1.36, 0);
      const lMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.56, 10), suitMat);
      lMesh.position.y = -0.25;
      leftArm.add(lMesh);
      g.add(leftArm);
      const rightArm = new THREE.Group();
      rightArm.position.set(0.26, 1.36, 0);
      const rMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.56, 10), suitMat);
      rMesh.position.y = -0.25;
      rightArm.add(rMesh);
      if (taskType === 'torque') {
        const wrench = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.42), new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.9, roughness: 0.2 }));
        wrench.position.set(0, -0.5, 0.18);
        rightArm.add(wrench);
      } else if (taskType === 'scan') {
        const tablet = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.02), new THREE.MeshBasicMaterial({ color: 0x06b6d4 }));
        tablet.position.set(-0.1, -0.42, 0.22);
        rightArm.add(tablet);
      }
      g.add(rightArm);
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      workers.push({ group: g, leftArm, rightArm, taskType, phase: Math.random() * Math.PI * 2 });
      factoryScene.add(g);
    };
    buildTech(-3.2, 1.1, -Math.PI / 2, 'torque');
    buildTech(-6.5, 1.4, Math.PI / 3, 'scan');
    buildTech(3.0, 1.1, Math.PI / 2, 'torque');
    buildTech(5.9, -5.2, Math.PI, 'weld');
    buildTech(-1.2, -5.6, Math.PI, 'scan');

    // Bay 04: Nagpur & Maharashtra Fiber-Optic Hub Arcs
    const hubPts = [
      new THREE.Vector3(0, 0.2, -2.0),
      new THREE.Vector3(-6.5, 0.2, -10.0),
      new THREE.Vector3(6.8, 0.2, -10.5),
      new THREE.Vector3(-7.5, 0.2, 3.2),
      new THREE.Vector3(7.4, 0.2, 3.0),
    ];
    const hubArcParticles: Array<{ mesh: THREE.Mesh; curve: THREE.QuadraticBezierCurve3; t: number }> = [];
    hubPts.slice(1).forEach((target, idx) => {
      const mid = hubPts[0].clone().lerp(target, 0.5);
      mid.y = 4.6 + idx * 0.4;
      const curve = new THREE.QuadraticBezierCurve3(hubPts[0], mid, target);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(curve.getPoints(32)),
        new THREE.LineBasicMaterial({ color: idx % 2 === 0 ? 0xf97316 : 0x06b6d4, transparent: true, opacity: 0.42 }),
      );
      factoryScene.add(line);
      const pkt = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 12, 12),
        new THREE.MeshBasicMaterial({ color: idx % 2 === 0 ? 0xf97316 : 0x38bdf8 }),
      );
      factoryScene.add(pkt);
      hubArcParticles.push({ mesh: pkt, curve, t: idx * 0.25 });
    });

    // --- SCENE 2: SWINGING 3D PENDANT LAMP LOGIN ---
    const lampScene = new THREE.Scene();
    const lampFog = new THREE.FogExp2(0x05070e, 0.045);
    lampScene.fog = lampFog;
    const lampCamera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 80);
    lampCamera.position.set(0.8, 0.8, 7.2);
    lampCamera.lookAt(-0.4, 0.2, 0);
    lampScene.add(new THREE.AmbientLight(0x334155, 0.45));
    const bench = new THREE.Mesh(new THREE.BoxGeometry(16, 0.35, 8), new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.75, roughness: 0.38 }));
    bench.position.set(-1.5, -2.1, 0);
    lampScene.add(bench);
    const lampGear = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.2, 14, 24), new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.9, roughness: 0.22 }));
    lampGear.rotation.x = Math.PI / 2;
    lampGear.position.set(-1.9, -1.72, 0.4);
    lampScene.add(lampGear);
    const lampPivot = new THREE.Group();
    lampPivot.position.set(-1.9, 4.1, 0.2);
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.3, 8), new THREE.MeshStandardMaterial({ color: 0x475569 }));
    cable.position.y = -1.15;
    lampPivot.add(cable);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(1.15, 0.95, 32, 1, true), new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.82, roughness: 0.3, side: THREE.DoubleSide }));
    shade.position.y = -2.55;
    lampPivot.add(shade);
    const lampBulbMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, emissive: 0xf97316, emissiveIntensity: 2.2 });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 16), lampBulbMat);
    bulb.position.y = -2.85;
    lampPivot.add(bulb);
    const lampConeMat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(2.65, 4.6, 32, 1, true), lampConeMat);
    cone.position.y = -5.2;
    lampPivot.add(cone);
    const lampCordGroup = new THREE.Group();
    const cordLine = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.55, 6), new THREE.MeshBasicMaterial({ color: 0x94a3b8 }));
    cordLine.position.set(0.65, -3.55, 0.15);
    lampCordGroup.add(cordLine);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 14), new THREE.MeshStandardMaterial({ color: 0xf97316, metalness: 0.6, roughness: 0.3 }));
    knob.position.set(0.65, -4.35, 0.15);
    lampCordGroup.add(knob);
    lampPivot.add(lampCordGroup);
    const lampSpot = new THREE.SpotLight(0xf97316, 6.5, 16, Math.PI / 3.5, 0.65);
    lampSpot.position.set(0, -2.75, 0);
    lampSpot.target.position.set(0, -6.5, 0);
    lampPivot.add(lampSpot);
    lampPivot.add(lampSpot.target);
    lampScene.add(lampPivot);
    const dustCount = 130;
    const dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] = -1.9 + (Math.random() - 0.5) * 6;
      dustPos[i * 3 + 1] = (Math.random() - 0.5) * 5;
      dustPos[i * 3 + 2] = (Math.random() - 0.5) * 4;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const lampDustMat = new THREE.PointsMaterial({ color: 0xf97316, size: 0.045, transparent: true, opacity: 0.6 });
    const lampDust = new THREE.Points(dustGeo, lampDustMat);
    lampScene.add(lampDust);

    // --- SCENE 3: BUYER CONSOLE 4-ZONE ---
    const buyerScene = new THREE.Scene();
    const buyerFog = new THREE.FogExp2(0x060a14, 0.04);
    buyerScene.fog = buyerFog;
    const buyerCamera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 100);
    buyerCamera.position.set(0, 1.2, 8.5);
    buyerScene.add(new THREE.AmbientLight(0x94a3b8, 0.7));
    const bDir = new THREE.DirectionalLight(0x38bdf8, 1.5);
    bDir.position.set(5, 6, 7);
    buyerScene.add(bDir);

    const bz0 = new THREE.Group();
    bz0.position.set(2.4, 0.1, 0);
    const buyerMotorWire = new THREE.Mesh(
      new THREE.CylinderGeometry(1.4, 1.4, 2.8, 20, 4, true),
      new THREE.MeshBasicMaterial({ color: 0x06b6d4, wireframe: true, transparent: true, opacity: 0.35 }),
    );
    buyerMotorWire.rotation.z = Math.PI / 2;
    bz0.add(buyerMotorWire);
    const buyerRadarRing = new THREE.Mesh(
      new THREE.RingGeometry(2.1, 2.22, 48),
      new THREE.MeshBasicMaterial({ color: 0xf97316, side: THREE.DoubleSide, transparent: true, opacity: 0.45 }),
    );
    buyerRadarRing.rotation.x = Math.PI / 2.4;
    bz0.add(buyerRadarRing);
    buyerScene.add(bz0);

    const bz1 = new THREE.Group();
    const buyerConstellation = new THREE.Group();
    const nodeGeo = new THREE.OctahedronGeometry(0.32, 0);
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2;
      const n = new THREE.Mesh(nodeGeo, new THREE.MeshStandardMaterial({ color: i % 2 ? 0x06b6d4 : 0xf97316, emissive: i % 2 ? 0x0891b2 : 0xc2410c, emissiveIntensity: 0.5 }));
      n.position.set(Math.cos(ang) * 3.1, Math.sin(ang * 2) * 1.1, Math.sin(ang) * 2.5);
      buyerConstellation.add(n);
    }
    bz1.add(buyerConstellation);
    buyerScene.add(bz1);

    const bz2 = new THREE.Group();
    const road = new THREE.GridHelper(24, 24, 0xf97316, 0x1e293b);
    road.position.y = -1.6;
    bz2.add(road);
    const buyerFreightPods: THREE.Mesh[] = [];
    for (let i = 0; i < 6; i++) {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.45, 0.5), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xf97316 : 0x06b6d4, emissive: i % 2 ? 0x9a3412 : 0x0e7490, emissiveIntensity: 0.45 }));
      pod.position.set(-9 + i * 3.4, -1.2, i % 2 === 0 ? -1.4 : 1.4);
      bz2.add(pod);
      buyerFreightPods.push(pod);
    }
    buyerScene.add(bz2);

    const bz3 = new THREE.Group();
    bz3.position.set(2.2, 0.2, 0);
    const buyerVoiceSphere = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.85, 2),
      new THREE.MeshBasicMaterial({ color: 0x06b6d4, wireframe: true, transparent: true, opacity: 0.45 }),
    );
    bz3.add(buyerVoiceSphere);
    const ringA = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.03, 12, 64), new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.55 }));
    ringA.rotation.x = 1.1;
    bz3.add(ringA);
    buyerScene.add(bz3);
    const buyerZones = [bz0, bz1, bz2, bz3];

    // --- SCENE 4: SUPPLIER CONSOLE 3-ZONE ---
    const supplierScene = new THREE.Scene();
    const supplierFog = new THREE.FogExp2(0x060a14, 0.038);
    supplierScene.fog = supplierFog;
    const supplierCamera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 100);
    supplierCamera.position.set(0, 1.8, 9.2);
    supplierScene.add(new THREE.AmbientLight(0x94a3b8, 0.7));
    const sDir = new THREE.DirectionalLight(0x06b6d4, 1.4);
    sDir.position.set(-4, 8, 6);
    supplierScene.add(sDir);

    const sz0 = new THREE.Group();
    const rackMat = new THREE.MeshBasicMaterial({ color: 0x06b6d4, wireframe: true, transparent: true, opacity: 0.26 });
    [-3.4, 3.4].forEach((x) => {
      for (let row = 0; row < 4; row++) {
        const rack = new THREE.Mesh(new THREE.BoxGeometry(1.5, 4.2, 1.4), rackMat);
        rack.position.set(x, 0.4, -row * 2.6);
        sz0.add(rack);
      }
    });
    const supShuttle = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.55, 1.2), new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0x9a3412, emissiveIntensity: 0.45 }));
    sz0.add(supShuttle);
    const supLaserBar = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 0.08), new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
    sz0.add(supLaserBar);
    supplierScene.add(sz0);

    const sz1 = new THREE.Group();
    sz1.position.set(2.0, 0.2, 0);
    const supRfqCore = new THREE.Mesh(new THREE.DodecahedronGeometry(1.6, 0), new THREE.MeshBasicMaterial({ color: 0xf97316, wireframe: true, transparent: true, opacity: 0.5 }));
    sz1.add(supRfqCore);
    supplierScene.add(sz1);

    const sz2 = new THREE.Group();
    const belt = new THREE.Mesh(new THREE.BoxGeometry(14, 0.22, 1.8), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
    belt.position.y = -1.2;
    sz2.add(belt);
    const supDispGate = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 2.4), new THREE.MeshBasicMaterial({ color: 0x06b6d4, transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
    supDispGate.rotation.y = Math.PI / 2;
    sz2.add(supDispGate);
    const supDispBoxes: THREE.Mesh[] = [];
    for (let i = 0; i < 5; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.72, 0.95), new THREE.MeshStandardMaterial({ color: 0x334155 }));
      b.position.set(-6 + i * 3, -0.7, 0);
      sz2.add(b);
      supDispBoxes.push(b);
    }
    supplierScene.add(sz2);
    const supplierZones = [sz0, sz1, sz2];

    const syncLighting = () => {
      const light = detectIsLightMode();
      if (document.body.classList.contains('pb-day-mode') !== light) {
        document.body.classList.toggle('pb-day-mode', light);
      }
      if (light) {
        factoryFog.color.setHex(0xdbe4ef);
        factoryFog.density = 0.014;
        factoryAmbient.intensity = 1.25;
        factorySun.intensity = 1.75;
        buyerFog.color.setHex(0xe2e8f0);
        supplierFog.color.setHex(0xe2e8f0);
        lampFog.color.setHex(0x1e293b);
      } else {
        factoryFog.color.setHex(0x070b14);
        factoryFog.density = 0.026;
        factoryAmbient.intensity = 0.65;
        factorySun.intensity = 1.25;
        buyerFog.color.setHex(0x060a14);
        supplierFog.color.setHex(0x060a14);
        lampFog.color.setHex(0x05070e);
      }
    };
    syncLighting();

    const observer = new MutationObserver(syncLighting);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });

    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      renderer.setSize(w, h, false);
      [factoryCamera, lampCamera, buyerCamera, supplierCamera].forEach((cam) => {
        cam.aspect = w / h;
        cam.updateProjectionMatrix();
      });
    };
    const onMove = (e: MouseEvent) => {
      mouseNX = (e.clientX / window.innerWidth) * 2 - 1;
      mouseNY = (e.clientY / window.innerHeight) * 2 - 1;
    };
    const onScroll = () => {
      if (viewRef.current !== 'landing' || manualLockRef.current) return;
      const maxS = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const next = Math.min(3, Math.floor((window.scrollY / maxS) * 4));
      if (next !== chapterRef.current) {
        chapterRef.current = next;
        setChapter(next);
      }
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('scroll', onScroll, { passive: true });

    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.getElapsedTime();
      const activeView = viewRef.current;

      if (activeView === 'landing') {
        const target = FACTORY_CAM_CHAPTERS[chapterRef.current] || FACTORY_CAM_CHAPTERS[0];
        const desiredPos = target.pos.clone().add(new THREE.Vector3(mouseNX * 0.9, -mouseNY * 0.45, 0));
        factoryCamera.position.lerp(desiredPos, 0.05);
        factoryCamera.lookAt(target.look);

        xrayProgress += ((xrayRef.current ? 1 : 0) - xrayProgress) * 0.07;
        motorHousingMat.opacity = 1 - xrayProgress * 0.78;
        motorFrontBell.position.x = 1.22 + xrayProgress * 1.15;
        motorRearBell.position.x = -1.22 - xrayProgress * 1.15;
        motorRotor.rotation.x = t * 2.4;

        pumpShellMat.opacity = 1 - xrayProgress * 0.76;
        pumpBarrel.rotation.x = t * 2.0;
        pumpPistons.forEach((p) => {
          p.mesh.position.x = 0.25 + Math.sin(t * 2.0 + p.angle) * 0.24;
        });

        craneBridge.position.z = -3 + Math.sin(t * 0.28) * 5.2;
        craneTrolley.position.x = Math.cos(t * 0.42) * 5.5;
        robotArm1.rotation.y = Math.sin(t * 1.3) * 0.45;
        robotArm2.rotation.y = -Math.sin(t * 1.3 + 1.1) * 0.45;

        let qcScanning = false;
        qcCrates.forEach((c) => {
          c.position.x += 0.025;
          if (c.position.x > 6.5) c.position.x = -6.5;
          if (Math.abs(c.position.x) < 0.7) qcScanning = true;
        });
        qcLaserMat.color.setHex(qcScanning ? 0xf97316 : 0x06b6d4);
        qcLaserMat.opacity = qcScanning ? 0.8 : 0.35;

        weldArcLight.intensity = 2.5 + Math.random() * 4.5;
        weldSparks.forEach((s) => {
          s.life -= dt * 1.35;
          if (s.life <= 0) {
            s.mesh.position.set(6.2, 1.15, -5.8);
            s.vx = (Math.random() - 0.5) * 0.1;
            s.vy = 0.04 + Math.random() * 0.09;
            s.vz = (Math.random() - 0.5) * 0.1;
            s.life = 0.6 + Math.random() * 0.6;
          } else {
            s.vy -= 0.0045;
            s.mesh.position.x += s.vx;
            s.mesh.position.y += s.vy;
            s.mesh.position.z += s.vz;
            if (s.mesh.position.y < 0.05) {
              s.mesh.position.y = 0.05;
              s.vy *= -0.45;
            }
          }
        });

        workers.forEach((w) => {
          if (w.taskType === 'torque') {
            w.rightArm.rotation.x = -0.85 + Math.sin(t * 3.4 + w.phase) * 0.35;
            w.leftArm.rotation.x = -0.5;
          } else if (w.taskType === 'weld') {
            w.rightArm.rotation.x = -0.95 + Math.sin(t * 8 + w.phase) * 0.08;
            w.leftArm.rotation.x = -0.7;
          } else {
            w.rightArm.rotation.x = -0.75 + Math.sin(t * 1.6 + w.phase) * 0.12;
          }
        });

        hubArcParticles.forEach((p) => {
          p.t = (p.t + dt * 0.25) % 1;
          p.mesh.position.copy(p.curve.getPoint(p.t));
        });

        renderer.render(factoryScene, factoryCamera);
      } else if (activeView === 'login') {
        const th = LAMP_THEMES[lampColorRef.current];
        const on = lampOnRef.current;
        lampBulbMat.emissive.setHex(th.hex);
        lampBulbMat.emissiveIntensity = on ? 2.4 : 0;
        lampConeMat.color.setHex(th.hex);
        lampConeMat.opacity = on ? 0.16 : 0;
        lampSpot.color.setHex(th.hex);
        lampSpot.intensity = on ? 6.5 : 0;
        lampDustMat.color.setHex(th.hex);
        lampDustMat.opacity = on ? 0.65 : 0.12;

        const springAcc = -0.055 * lampSwingAngle;
        lampSwingVelRef.current = (lampSwingVelRef.current + springAcc) * 0.94;
        lampSwingAngle += lampSwingVelRef.current;
        lampPivot.rotation.z = lampSwingAngle + mouseNX * 0.04;
        lampCordPullRef.current *= 0.84;
        lampCordGroup.position.y = -lampCordPullRef.current;
        lampGear.rotation.z = t * 0.55;
        lampDust.rotation.y = t * 0.08;
        renderer.render(lampScene, lampCamera);
      } else if (activeView === 'buyer') {
        buyerZones.forEach((z, idx) => {
          z.visible = idx === buyerZoneRef.current;
        });
        buyerMotorWire.rotation.x = t * 0.5;
        buyerRadarRing.rotation.z = -t * 0.9;
        buyerConstellation.rotation.y = t * 0.35;
        buyerFreightPods.forEach((p) => {
          p.position.x += 0.05;
          if (p.position.x > 10) p.position.x = -10;
        });
        buyerVoiceSphere.rotation.y = t * 0.4;
        renderer.render(buyerScene, buyerCamera);
      } else {
        supplierZones.forEach((z, idx) => {
          z.visible = idx === supplierZoneRef.current;
        });
        supShuttle.position.z = -3.8 + Math.sin(t * 0.7) * 3.8;
        supShuttle.position.y = 0.5 + Math.cos(t * 1.1) * 1.2;
        supLaserBar.position.y = Math.sin(t * 1.6) * 2.1;
        supRfqCore.rotation.x = t * 0.5;
        supRfqCore.rotation.y = t * 0.7;
        supDispBoxes.forEach((b) => {
          b.position.x += 0.032;
          if (b.position.x > 7.5) b.position.x = -7.5;
        });
        renderer.render(supplierScene, supplierCamera);
      }
    };

    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('scroll', onScroll);
      renderer.dispose();
    };
  }, []);

  return (
    <>
      <canvas ref={canvasRef} id="bg-factory-canvas" aria-hidden="true" />

      {routeInfo.view === 'landing' && (
        <div
          id="pb-3d-controller"
          className="fixed bottom-4 left-4 flex flex-wrap items-center gap-1.5 rounded-2xl border border-white/15 bg-[#0A101E]/88 p-1.5 shadow-2xl backdrop-blur-xl"
        >
          {CHAPTER_LABELS.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                manualLockRef.current = true;
                setChapter(idx);
              }}
              className={`rounded-xl px-2.5 py-1.5 font-mono text-[10px] font-semibold transition cursor-pointer ${
                chapter === idx ? 'bg-[#F97316] text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
          <span className="h-4 w-px bg-white/15 mx-0.5" />
          <button
            type="button"
            onClick={() => setXray((v) => !v)}
            className={`rounded-xl border px-2.5 py-1.5 font-mono text-[10px] font-bold transition cursor-pointer ${
              xray
                ? 'border-amber-400/60 bg-[#F97316] text-white'
                : 'border-cyan-500/35 bg-cyan-500/10 text-[#38BDF8] hover:bg-cyan-500/20'
            }`}
          >
            {xray ? 'X-Ray ON' : 'X-Ray Cutaway'}
          </button>
          <button
            type="button"
            onClick={() => setView3dOnly((v) => !v)}
            className="rounded-xl border border-white/15 bg-white/5 px-2.5 py-1.5 font-mono text-[10px] font-bold text-slate-200 hover:bg-white/10 transition cursor-pointer"
          >
            {view3dOnly ? 'Show UI' : 'View 3D Only'}
          </button>
        </div>
      )}

      {routeInfo.view === 'login' && (
        <div
          id="pb-lamp-controller"
          className="fixed bottom-4 left-4 flex flex-wrap items-center gap-1.5 rounded-2xl border border-white/15 bg-[#0A101E]/85 p-1.5 shadow-2xl backdrop-blur-xl"
        >
          <button
            type="button"
            onClick={() => {
              setLampOn((v) => !v);
              lampSwingVelRef.current += (Math.random() > 0.5 ? 1 : -1) * 0.085;
              lampCordPullRef.current = 0.45;
            }}
            className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 font-mono text-[10px] font-bold text-[#F97316] cursor-pointer"
          >
            {lampOn ? 'Pull Lamp Cord (Dim)' : 'Pull Lamp Cord (On)'}
          </button>
          {(Object.keys(LAMP_THEMES) as LampThemeKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setLampColor(key);
                setLampOn(true);
                lampSwingVelRef.current += 0.045;
              }}
              className={`rounded-xl border px-2.5 py-1.5 font-mono text-[10px] font-semibold cursor-pointer ${
                lampColor === key
                  ? 'border-white/40 bg-white/15 text-white'
                  : 'border-white/10 bg-white/5 text-slate-300 hover:text-white'
              }`}
            >
              {LAMP_THEMES[key].label}
            </button>
          ))}
        </div>
      )}
    </>
  );
};
