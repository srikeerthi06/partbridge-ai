import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { motion } from 'framer-motion';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  checkReducedMotionPreference,
  createExplodedBearingAssembly,
  createGlowSpriteTexture,
  createIndustrialMotor,
  createIndustrialPalette,
  createPrecisionGear,
  disposeThreeHierarchy,
  getAdaptiveThreeQuality,
  getAmbientBackgroundPreset,
} from './industrialParts3D';

export interface AmbientIndustrialBackground3DProps {
  /** 'auth' frames login/register with richer contrast; 'workspace' keeps dashboards calm and legible. */
  variant?: 'auth' | 'workspace';
}

export const AmbientIndustrialBackground3D: React.FC<AmbientIndustrialBackground3DProps> = ({
  variant = 'workspace',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglUnsupported, setWebglUnsupported] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() => checkReducedMotionPreference());

  const initialPreset = getAmbientBackgroundPreset(
    variant,
    typeof window !== 'undefined' ? window.innerWidth : 1280,
    reducedMotion,
  );

  useEffect(() => {
    if (typeof document !== 'undefined' && document.body.dataset.pbRef3d === '1') return;
    const container = containerRef.current;
    if (!container) return;

    const quality = getAdaptiveThreeQuality(window.innerWidth);
    let isReducedMotion = checkReducedMotionPreference();
    let preset = getAmbientBackgroundPreset(variant, window.innerWidth, isReducedMotion);
    setReducedMotion(isReducedMotion);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !quality.isMobile,
        alpha: true,
        powerPreference: 'low-power',
      });
    } catch {
      setWebglUnsupported(true);
      return;
    }

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(quality.pixelRatio, 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = variant === 'auth' ? 1.08 : 0.96;
    renderer.shadowMap.enabled = quality.shadowMapEnabled;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x060a15, 0.055);

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 60);
    const baseCamPos = new THREE.Vector3(0, 0.25, 11.2);
    const baseLookAt = new THREE.Vector3(0, 0, -2.5);
    camera.position.copy(baseCamPos);
    camera.lookAt(baseLookAt);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.05);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.85;
    roomEnv.dispose();
    pmrem.dispose();

    const glowTex = createGlowSpriteTexture();
    const palette = createIndustrialPalette();

    // Futuristic dark navy / charcoal / metallic silver / subtle blue lighting rig
    const ambient = new THREE.AmbientLight(0x9fc2ff, 0.48);
    const hemi = new THREE.HemisphereLight(0x7cb7ff, 0x050914, 0.65);
    const keyLight = new THREE.DirectionalLight(0xeef6ff, 2.2);
    keyLight.position.set(5.5, 7.5, 6.5);
    if (quality.shadowMapEnabled) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(512, 512);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 26;
      keyLight.shadow.camera.left = -9;
      keyLight.shadow.camera.right = 9;
      keyLight.shadow.camera.top = 7;
      keyLight.shadow.camera.bottom = -7;
    }

    const blueFill = new THREE.PointLight(0x397bff, 14, 24, 1.5);
    blueFill.position.set(-5.8, 2.6, 2.5);

    const cyanRim = new THREE.PointLight(0x00d5ff, 11, 22, 1.55);
    cyanRim.position.set(5.6, -1.8, 2.8);

    const coolBackLight = new THREE.PointLight(0x94a3b8, 6.5, 22, 1.4);
    coolBackLight.position.set(0, 4.2, -7.0);

    scene.add(ambient, hemi, keyLight, blueFill, cyanRim, coolBackLight);

    const world = new THREE.Group();
    scene.add(world);

    // Subtle deep slate architectural backdrop receiver so directional shadows ground the parts
    const shadowWall = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 24),
      new THREE.MeshStandardMaterial({
        color: 0x060a15,
        metalness: 0.4,
        roughness: 0.85,
      }),
    );
    shadowWall.position.set(0, 0, -7.8);
    shadowWall.receiveShadow = quality.shadowMapEnabled;
    world.add(shadowWall);

    // -------------------------------------------------------------------------
    // 1. LEFT UPPER PERIPHERAL — MESHING METALLIC PRECISION GEARS
    // -------------------------------------------------------------------------
    const gearCluster = new THREE.Group();
    gearCluster.position.set(quality.isMobile ? -3.1 : -5.1, 2.0, -3.5);
    gearCluster.rotation.set(0.24, 0.36, -0.08);
    world.add(gearCluster);

    const mainGear = createPrecisionGear({
      teeth: 20,
      outerRadius: 1.32,
      rootRadius: 1.12,
      boreRadius: 0.36,
      thickness: 0.24,
      material: palette.darkGunmetal,
      hubMaterial: palette.brushedSteel,
      cutouts: 6,
    });
    const pinionGear = createPrecisionGear({
      teeth: 11,
      outerRadius: 0.78,
      rootRadius: 0.62,
      boreRadius: 0.2,
      thickness: 0.22,
      material: palette.brushedSteel,
      hubMaterial: palette.chrome,
      cutouts: 4,
    });
    pinionGear.position.set(1.76, -0.58, 0.08);
    pinionGear.rotation.z = 0.24;

    const gearHalo = new THREE.Mesh(
      new THREE.TorusGeometry(1.58, 0.015, 10, 64),
      new THREE.MeshBasicMaterial({ color: 0x397bff, transparent: true, opacity: 0.24 }),
    );
    gearHalo.position.z = -0.18;
    gearCluster.add(mainGear, pinionGear, gearHalo);

    // -------------------------------------------------------------------------
    // 2. RIGHT UPPER PERIPHERAL — FLOATING EXPLODED BALL BEARING ASSEMBLY
    // -------------------------------------------------------------------------
    const bearingRig = createExplodedBearingAssembly(palette, quality.isMobile ? 1.15 : 1.55);
    bearingRig.group.position.set(quality.isMobile ? 2.9 : 5.0, 1.85, -3.1);
    bearingRig.group.rotation.set(0.42, -0.55, 0.16);
    world.add(bearingRig.group);

    // -------------------------------------------------------------------------
    // 3. LOWER RIGHT PERIPHERAL — PRECISION SPLINED SHAFT & COUPLING COLLAR
    // -------------------------------------------------------------------------
    const shaftGroup = new THREE.Group();
    shaftGroup.position.set(quality.isMobile ? 2.4 : 4.5, -2.25, -4.2);
    shaftGroup.rotation.set(-0.22, -0.42, 0.34);
    world.add(shaftGroup);

    const shaftCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.2, 2.7, 24),
      palette.chrome,
    );
    shaftCore.rotation.z = Math.PI / 2;
    shaftCore.castShadow = quality.shadowMapEnabled;

    const couplingSleeve = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.65, 24),
      palette.brushedSteel,
    );
    couplingSleeve.rotation.z = Math.PI / 2;
    couplingSleeve.castShadow = quality.shadowMapEnabled;

    const couplingGlowRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.45, 0.018, 10, 48),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.45 }),
    );
    couplingGlowRing.rotation.y = Math.PI / 2;

    const splineFlange = createPrecisionGear({
      teeth: 14,
      outerRadius: 0.56,
      rootRadius: 0.46,
      boreRadius: 0.21,
      thickness: 0.14,
      material: palette.machinedAlum,
      hubMaterial: palette.darkGunmetal,
      cutouts: 0,
    });
    splineFlange.rotation.y = Math.PI / 2;
    splineFlange.position.x = -0.68;

    shaftGroup.add(shaftCore, couplingSleeve, couplingGlowRing, splineFlange);

    // -------------------------------------------------------------------------
    // 4. LOWER LEFT DEEP — FLOATING COMPACT INDUSTRIAL SERVO MOTOR
    // -------------------------------------------------------------------------
    const motorRig = createIndustrialMotor(palette, quality.isMobile ? 0.78 : 1.05);
    motorRig.group.position.set(quality.isMobile ? -2.7 : -4.7, -2.3, -4.8);
    motorRig.group.rotation.set(0.28, 0.65, -0.14);
    world.add(motorRig.group);

    // -------------------------------------------------------------------------
    // 5. SUBTLE FUTURISTIC BLUE HOLOGRAPHIC ORBIT RINGS (DEEP BACKGROUND)
    // -------------------------------------------------------------------------
    const orbitGroup = new THREE.Group();
    orbitGroup.position.set(0, 0.1, -5.8);
    world.add(orbitGroup);

    const outerArc = new THREE.Mesh(
      new THREE.TorusGeometry(5.1, 0.014, 8, 96),
      new THREE.MeshBasicMaterial({ color: 0x397bff, transparent: true, opacity: 0.12 }),
    );
    outerArc.rotation.set(0.55, 0.2, 0.1);

    const innerArc = new THREE.Mesh(
      new THREE.TorusGeometry(3.6, 0.012, 8, 84),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.14 }),
    );
    innerArc.rotation.set(-0.4, 0.35, -0.2);
    orbitGroup.add(outerArc, innerArc);

    // -------------------------------------------------------------------------
    // 6. TWO-LAYER FLOATING METALLIC & BLUE GLOW PARTICLES
    // -------------------------------------------------------------------------
    const particleCount = preset.particleCount;
    const nearPositions = new Float32Array(particleCount * 3);
    const nearColors = new Float32Array(particleCount * 3);
    const nearSpeeds = new Float32Array(particleCount);

    for (let i = 0; i < particleCount; i++) {
      nearPositions[i * 3] = (Math.random() - 0.5) * 18;
      nearPositions[i * 3 + 1] = (Math.random() - 0.5) * 11;
      nearPositions[i * 3 + 2] = -0.5 - Math.random() * 8.5;
      nearSpeeds[i] = 0.002 + Math.random() * 0.004;

      const isBlueHighlight = i % 3 === 0;
      const isSoftCyan = i % 7 === 0;
      // Blend crisp silver, electric blue, and soft cyan highlights
      nearColors[i * 3] = isSoftCyan ? 0.18 : isBlueHighlight ? 0.24 : 0.78;
      nearColors[i * 3 + 1] = isSoftCyan ? 0.85 : isBlueHighlight ? 0.52 : 0.84;
      nearColors[i * 3 + 2] = isSoftCyan ? 1.0 : isBlueHighlight ? 1.0 : 0.94;
    }

    const particleGeo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(nearPositions, 3);
    particleGeo.setAttribute('position', posAttr);
    particleGeo.setAttribute('color', new THREE.BufferAttribute(nearColors, 3));

    const particleMat = new THREE.PointsMaterial({
      size: quality.isMobile ? 0.085 : 0.075,
      map: glowTex,
      vertexColors: true,
      transparent: true,
      opacity: variant === 'auth' ? 0.55 : 0.4,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    world.add(particles);

    // -------------------------------------------------------------------------
    // 7. MOUSE PARALLAX, RESIZE, TAB VISIBILITY & THROTTLED RENDER LOOP
    // -------------------------------------------------------------------------
    const pointer = { x: 0, y: 0 };
    const smoothPointer = { x: 0, y: 0 };

    const onPointerMove = (e: PointerEvent) => {
      pointer.x = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      pointer.y = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      preset = getAmbientBackgroundPreset(variant, w, isReducedMotion);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (isReducedMotion) {
        renderer.render(scene, camera);
      }
    };
    window.addEventListener('resize', onResize);

    let isHidden = typeof document !== 'undefined' && document.hidden;
    let frameId = 0;
    let lastFrameTime = 0;
    let elapsed = 0;

    const renderFrame = (dt: number) => {
      elapsed += dt;

      // Smooth pointer parallax easing
      smoothPointer.x += (pointer.x - smoothPointer.x) * 0.045;
      smoothPointer.y += (pointer.y - smoothPointer.y) * 0.045;

      const px = smoothPointer.x * preset.parallaxStrength;
      const py = smoothPointer.y * preset.parallaxStrength;
      camera.position.set(baseCamPos.x + px * 0.9, baseCamPos.y - py * 0.55, baseCamPos.z);
      camera.lookAt(baseLookAt.x + px * 0.35, baseLookAt.y - py * 0.2, baseLookAt.z);

      // Meshing gears + subtle bobbing depth
      mainGear.rotation.z += dt * 0.22;
      pinionGear.rotation.z -= dt * (0.22 * (20 / 11));
      gearCluster.position.y = 2.0 + Math.sin(elapsed * 0.55) * 0.14;
      gearHalo.rotation.z -= dt * 0.12;

      // Exploded bearing continuous rotation & subtle axial breathing
      const axial = 0.2 + 0.18 * (0.5 - 0.5 * Math.cos(elapsed * 0.55));
      bearingRig.outerRace.position.z = -axial;
      bearingRig.innerRace.position.z = axial;
      bearingRig.ballRing.rotation.z += dt * 0.42;
      bearingRig.group.rotation.y = -0.55 + Math.sin(elapsed * 0.38) * 0.14;
      bearingRig.group.position.y = 1.85 + Math.cos(elapsed * 0.48) * 0.15;

      // Splined shaft + coupling + motor gentle continuous motion
      shaftGroup.rotation.x = -0.22 + Math.sin(elapsed * 0.4) * 0.08;
      shaftGroup.position.y = -2.25 + Math.sin(elapsed * 0.5 + 1.2) * 0.12;
      splineFlange.rotation.z += dt * 0.36;

      motorRig.shaft.rotation.x += dt * 1.1;
      motorRig.group.position.y = -2.3 + Math.cos(elapsed * 0.45) * 0.11;

      // Orbit rings & subtle lighting shimmer
      outerArc.rotation.z += dt * 0.05;
      innerArc.rotation.z -= dt * 0.075;
      blueFill.intensity = 13 + Math.sin(elapsed * 0.9) * 1.8;
      cyanRim.intensity = 10 + Math.cos(elapsed * 1.1) * 1.6;

      // Drifting floating sparks
      const posArray = posAttr.array as Float32Array;
      for (let i = 0; i < particleCount; i++) {
        const iy = i * 3 + 1;
        posArray[iy] += nearSpeeds[i] * (dt * 60);
        if (posArray[iy] > 5.6) {
          posArray[iy] = -5.6;
        }
      }
      posAttr.needsUpdate = true;
      particles.rotation.y = px * 0.04;

      renderer.render(scene, camera);
    };

    const tick = (now: number) => {
      if (isHidden || isReducedMotion) {
        frameId = 0;
        return;
      }
      frameId = requestAnimationFrame(tick);

      const minInterval = preset.targetFps > 0 ? 1000 / preset.targetFps : 33;
      if (now - lastFrameTime < minInterval) return;

      const dt = lastFrameTime === 0 ? 0.016 : Math.min(0.05, (now - lastFrameTime) / 1000);
      lastFrameTime = now;
      renderFrame(dt);
    };

    // Render initial static frame cleanly even when reduced motion is enabled
    renderFrame(0.016);
    if (!isHidden && !isReducedMotion) {
      frameId = requestAnimationFrame(tick);
    }

    const onVisibility = () => {
      isHidden = document.hidden;
      if (!isHidden && !isReducedMotion && frameId === 0) {
        lastFrameTime = 0;
        frameId = requestAnimationFrame(tick);
      } else if (isHidden && frameId !== 0) {
        cancelAnimationFrame(frameId);
        frameId = 0;
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotionChange = () => {
      isReducedMotion = checkReducedMotionPreference();
      preset = getAmbientBackgroundPreset(variant, window.innerWidth, isReducedMotion);
      setReducedMotion(isReducedMotion);
      if (isReducedMotion) {
        if (frameId !== 0) {
          cancelAnimationFrame(frameId);
          frameId = 0;
        }
        renderer.render(scene, camera);
      } else if (!isHidden && frameId === 0) {
        lastFrameTime = 0;
        frameId = requestAnimationFrame(tick);
      }
    };
    motionQuery.addEventListener('change', onMotionChange);

    return () => {
      if (frameId !== 0) cancelAnimationFrame(frameId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery.removeEventListener('change', onMotionChange);
      disposeThreeHierarchy(scene);
      glowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [variant]);

  if (webglUnsupported) {
    return (
      <div
        aria-hidden="true"
        className="fixed inset-0 z-0 pointer-events-none bg-[radial-gradient(ellipse_at_top_left,rgba(57,123,255,0.16),transparent_50%),radial-gradient(ellipse_at_bottom_right,rgba(0,213,255,0.12),transparent_48%),#060A15]"
      />
    );
  }

  return (
    <div aria-hidden="true" className="fixed inset-0 z-0 pointer-events-none overflow-hidden">
      {/* Supporting ambient glow aura via Framer Motion (paused automatically if reduced motion) */}
      <motion.div
        animate={
          reducedMotion
            ? undefined
            : { opacity: [0.38, 0.56, 0.38], scale: [1, 1.04, 1] }
        }
        transition={{ duration: 10, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute -top-32 -left-24 h-[460px] w-[460px] rounded-full bg-[#397BFF]/[0.12] blur-[140px]"
      />
      <motion.div
        animate={
          reducedMotion
            ? undefined
            : { opacity: [0.32, 0.48, 0.32], scale: [1, 1.05, 1] }
        }
        transition={{ duration: 12, repeat: Infinity, ease: 'easeInOut', delay: 1.5 }}
        className="absolute -bottom-32 -right-24 h-[440px] w-[440px] rounded-full bg-[#00D5FF]/[0.10] blur-[140px]"
      />

      {/* Live WebGL 3D Mechanical Spare-Parts Scene */}
      <div
        ref={containerRef}
        className="absolute inset-0 transition-opacity duration-500"
        style={{ opacity: initialPreset.canvasOpacity }}
      />

      {/* Subtle readability gradient scrim keeping all foreground UI crisp & legible */}
      <div className={`absolute inset-0 ${initialPreset.scrimClass}`} />
    </div>
  );
};
