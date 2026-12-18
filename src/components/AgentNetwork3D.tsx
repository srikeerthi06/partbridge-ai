import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  checkReducedMotionPreference,
  disposeThreeHierarchy,
  getAdaptiveThreeQuality,
} from './three/industrialParts3D';

export type NetworkWorkflowStage = 'showcase' | 'idle' | 'searching' | 'results' | 'error' | 'confirmed';

interface AgentNetwork3DProps {
  className?: string;
  workflowStage?: NetworkWorkflowStage;
  matchCount?: number;
  selectedCount?: number;
  statusLabel?: string;
}

const STAGE_LABELS: Record<NetworkWorkflowStage, string> = {
  showcase: 'Procurement Network · Buyer Request → Verification → Eligible Suppliers',
  idle: 'Idle — Waiting for Buyer Search',
  searching: 'Searching — Checking Verified Supplier Catalogue',
  results: 'Matches Found — Review Catalogue & Select Suppliers',
  error: 'Search Error — Request Did Not Complete',
  confirmed: 'Confirmed — Explicit Buyer Authorization Recorded',
};

export const AgentNetwork3D: React.FC<AgentNetwork3DProps> = ({
  className = '',
  workflowStage = 'showcase',
  matchCount = 0,
  selectedCount = 0,
  statusLabel,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<NetworkWorkflowStage>(workflowStage);
  const matchCountRef = useRef<number>(matchCount);
  const [webglError, setWebglError] = useState(false);

  stageRef.current = workflowStage;
  matchCountRef.current = matchCount;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const quality = getAdaptiveThreeQuality(window.innerWidth);
    let prefersReduced = checkReducedMotionPreference();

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

    const width = container.clientWidth || 560;
    const height = container.clientHeight || 420;
    renderer.setSize(width, height);
    renderer.setPixelRatio(quality.pixelRatio);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(0, 0.3, 10.5);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const ambient = new THREE.AmbientLight(0xffffff, 0.65);
    const blueLight = new THREE.PointLight(0x397bff, 3, 25);
    blueLight.position.set(-4, 2, 4);
    const cyanLight = new THREE.PointLight(0x00d5ff, 3, 25);
    cyanLight.position.set(4, -1, 5);
    scene.add(ambient, blueLight, cyanLight);

    // 1. Central Security Gateway Ring + Core
    const gatewayGroup = new THREE.Group();
    rootGroup.add(gatewayGroup);

    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x00d5ff,
      emissive: 0x1a56db,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.7,
      wireframe: true,
    });
    const coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.92, 1), coreMat);
    const innerSphereMat = new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.78 });
    const innerSphere = new THREE.Mesh(new THREE.SphereGeometry(0.45, 22, 22), innerSphereMat);

    const gatewayRingMat = new THREE.MeshBasicMaterial({ color: 0x22c98a, transparent: true, opacity: 0.85 });
    const gatewayRing = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.035, 14, 72), gatewayRingMat);
    gatewayRing.rotation.x = Math.PI / 2.6;

    const outerRingMat = new THREE.MeshBasicMaterial({ color: 0x397bff, transparent: true, opacity: 0.45 });
    const outerRing = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.02, 14, 80), outerRingMat);
    outerRing.rotation.y = Math.PI / 3;
    gatewayGroup.add(coreMesh, innerSphere, gatewayRing, outerRing);

    // 2. Buyer Agent Node (left)
    const buyerPos = new THREE.Vector3(-3.3, 0.25, 0.6);
    const buyerGroup = new THREE.Group();
    buyerGroup.position.copy(buyerPos);
    rootGroup.add(buyerGroup);

    const buyerMat = new THREE.MeshStandardMaterial({
      color: 0x397bff,
      emissive: 0x00d5ff,
      emissiveIntensity: 0.75,
      roughness: 0.2,
    });
    const buyerSphere = new THREE.Mesh(new THREE.SphereGeometry(0.55, 28, 28), buyerMat);
    const buyerHalo = new THREE.Mesh(
      new THREE.TorusGeometry(0.82, 0.025, 12, 48),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.7 }),
    );
    buyerHalo.rotation.x = Math.PI / 2.2;
    buyerGroup.add(buyerSphere, buyerHalo);

    // 3. Supplier Agent Nodes (right hemisphere)
    const supplierPositions: THREE.Vector3[] = [
      new THREE.Vector3(2.8, 1.9, -0.5),
      new THREE.Vector3(3.6, 0.95, 0.9),
      new THREE.Vector3(3.1, -0.35, -1.1),
      new THREE.Vector3(3.7, -1.45, 0.4),
      new THREE.Vector3(2.4, -2.05, -0.3),
      new THREE.Vector3(2.3, 1.05, 1.5),
      new THREE.Vector3(4.1, 0.1, -0.2),
      new THREE.Vector3(2.6, -0.95, 1.55),
    ];

    const supplierMeshes: THREE.Mesh[] = [];
    const supplierMats: THREE.MeshStandardMaterial[] = [];
    const supplierGeo = new THREE.SphereGeometry(0.24, 18, 18);

    supplierPositions.forEach((pos, i) => {
      const mat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? 0x875bff : 0x00d5ff,
        emissive: i % 2 === 0 ? 0x6d28d9 : 0x0284c7,
        emissiveIntensity: 0.75,
        roughness: 0.3,
      });
      const node = new THREE.Mesh(supplierGeo, mat);
      node.position.copy(pos);
      rootGroup.add(node);
      supplierMeshes.push(node);
      supplierMats.push(mat);
    });

    interface Packet {
      mesh: THREE.Mesh;
      mat: THREE.MeshBasicMaterial;
      curve: THREE.QuadraticBezierCurve3;
      t: number;
      speed: number;
    }

    const packets: Packet[] = [];
    const gatewayCenter = new THREE.Vector3(0, 0, 0);

    const buyerCurve = new THREE.QuadraticBezierCurve3(
      buyerPos,
      new THREE.Vector3(-1.6, 0.75, 0.8),
      gatewayCenter,
    );
    const buyerLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(buyerCurve.getPoints(28)),
      new THREE.LineBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.55 }),
    );
    rootGroup.add(buyerLine);

    const buyerPktMat = new THREE.MeshBasicMaterial({ color: 0x00d5ff });
    const buyerPacket = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 10), buyerPktMat);
    rootGroup.add(buyerPacket);
    packets.push({ mesh: buyerPacket, mat: buyerPktMat, curve: buyerCurve, t: 0, speed: 0.009 });

    supplierPositions.forEach((sPos, idx) => {
      const mid = new THREE.Vector3(
        sPos.x * 0.5,
        sPos.y * 0.6 + (idx % 2 === 0 ? 0.45 : -0.45),
        sPos.z * 0.5,
      );
      const curve = new THREE.QuadraticBezierCurve3(gatewayCenter, mid, sPos);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(curve.getPoints(24)),
        new THREE.LineBasicMaterial({
          color: idx % 3 === 0 ? 0x22c98a : 0x397bff,
          transparent: true,
          opacity: 0.36,
        }),
      );
      rootGroup.add(line);

      const pMat = new THREE.MeshBasicMaterial({ color: idx % 3 === 0 ? 0x22c98a : 0x875bff });
      const packet = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), pMat);
      rootGroup.add(packet);
      packets.push({
        mesh: packet,
        mat: pMat,
        curve,
        t: (idx * 0.17) % 1,
        speed: 0.0055 + (idx % 3) * 0.002,
      });
    });

    const particleCount = quality.isMobile ? 70 : 140;
    const positions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 16;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 10;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 8 - 2;
    }
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const particles = new THREE.Points(
      particleGeo,
      new THREE.PointsMaterial({ color: 0x9aa9c2, size: 0.045, transparent: true, opacity: 0.5 }),
    );
    scene.add(particles);

    const targetRot = { x: 0, y: 0 };
    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      targetRot.y = nx * 0.35;
      targetRot.x = ny * 0.22;
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 560;
      const h = container.clientHeight || 420;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    let isHidden = typeof document !== 'undefined' && document.hidden;
    const onVis = () => {
      isHidden = document.hidden;
    };
    document.addEventListener('visibilitychange', onVis);

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => {
      prefersReduced = checkReducedMotionPreference();
    };
    motionQuery.addEventListener('change', onMotion);

    let frameId = 0;
    let clock = 0;

    const renderFrame = () => {
      frameId = requestAnimationFrame(renderFrame);
      if (isHidden) return;

      const stage = stageRef.current;
      const matches = Math.min(supplierMeshes.length, Math.max(0, matchCountRef.current));
      const isIdle = stage === 'idle';
      const isError = stage === 'error';
      const isSearching = stage === 'searching';
      const isConfirmed = stage === 'confirmed';

      if (isError) {
        gatewayRingMat.color.setHex(0xff5368);
        coreMat.emissive.setHex(0x9f1239);
      } else if (isConfirmed) {
        gatewayRingMat.color.setHex(0x22c98a);
        coreMat.emissive.setHex(0x059669);
      } else if (isSearching) {
        gatewayRingMat.color.setHex(0x00d5ff);
        coreMat.emissive.setHex(0x0284c7);
      } else if (isIdle) {
        gatewayRingMat.color.setHex(0x475569);
        coreMat.emissive.setHex(0x1e293b);
      } else {
        gatewayRingMat.color.setHex(0x22c98a);
        coreMat.emissive.setHex(0x1a56db);
      }

      supplierMats.forEach((mat, idx) => {
        if (stage === 'results' || stage === 'confirmed') {
          const lit = idx < matches;
          mat.color.setHex(lit ? 0x22c98a : 0x334155);
          mat.emissive.setHex(lit ? 0x10b981 : 0x0f172a);
          mat.emissiveIntensity = lit ? 1.15 : 0.2;
        } else if (stage === 'idle') {
          mat.color.setHex(0x475569);
          mat.emissive.setHex(0x1e293b);
          mat.emissiveIntensity = 0.25;
        } else if (stage === 'error') {
          mat.color.setHex(0xff7a2f);
          mat.emissive.setHex(0x7c2d12);
          mat.emissiveIntensity = 0.45;
        } else {
          mat.color.setHex(idx % 2 === 0 ? 0x875bff : 0x00d5ff);
          mat.emissive.setHex(idx % 2 === 0 ? 0x6d28d9 : 0x0284c7);
          mat.emissiveIntensity = isSearching ? 1.2 : 0.75;
        }
      });

      if (!prefersReduced) {
        clock += 0.016;
        const speedMult = isIdle ? 0.25 : isSearching ? 2.1 : 1.0;

        coreMesh.rotation.y += 0.005 * speedMult;
        coreMesh.rotation.x += 0.0025 * speedMult;
        gatewayRing.rotation.z += 0.007 * speedMult;
        outerRing.rotation.x -= 0.004 * speedMult;
        buyerHalo.rotation.z -= 0.008 * speedMult;
        particles.rotation.y += 0.0005;

        supplierMeshes.forEach((m, i) => {
          m.position.y = supplierPositions[i].y + (isIdle ? 0 : Math.sin(clock * 1.4 + i) * 0.09);
        });

        packets.forEach((p, idx) => {
          const active =
            stage === 'showcase' ||
            isSearching ||
            ((stage === 'results' || stage === 'confirmed') && (idx === 0 || idx - 1 < matches));
          p.mesh.visible = active;
          if (active) {
            p.t = (p.t + p.speed * speedMult) % 1;
            p.mesh.position.copy(p.curve.getPoint(p.t));
            p.mat.color.setHex(isConfirmed ? 0x22c98a : idx === 0 ? 0x00d5ff : 0xff7a2f);
          }
        });

        rootGroup.rotation.y += (targetRot.y - rootGroup.rotation.y) * 0.05;
        rootGroup.rotation.x += (targetRot.x - rootGroup.rotation.x) * 0.05;
      }

      renderer.render(scene, camera);
    };

    renderFrame();

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', onVis);
      motionQuery.removeEventListener('change', onMotion);
      disposeThreeHierarchy(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const badgeText = statusLabel || STAGE_LABELS[workflowStage];

  if (webglError) {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-xl border border-white/[0.08] bg-[#0B1220] p-6 ${className}`}
      >
        <div className="mx-auto w-14 h-14 rounded-full bg-[#2563EB]/25 border border-[#38BDF8]/40" />
        <p className="mt-3 text-sm font-semibold text-[#F8FAFC]">Buyer ↔ Security Gateway ↔ Supplier AI Network</p>
        <p className="mt-1 text-xs text-[#94A3B8] text-center">{badgeText}</p>
      </div>
    );
  }

  return (
    <div className={`relative w-full h-full min-h-[320px] ${className}`}>
      <div ref={containerRef} className="w-full h-full" />
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-lg border border-white/[0.08] bg-[#090D16]/90 backdrop-blur-sm px-3 py-1 text-[11px] font-medium text-[#38BDF8]">
          {badgeText}
        </span>
        {(workflowStage === 'results' || workflowStage === 'confirmed') && (
          <span className="rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1 text-[11px] font-semibold text-emerald-200">
            {matchCount} Match(es) · {selectedCount} Selected
          </span>
        )}
      </div>
    </div>
  );
};
