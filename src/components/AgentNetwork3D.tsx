import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

interface AgentNetwork3DProps {
  className?: string;
}

export const AgentNetwork3D: React.FC<AgentNetwork3DProps> = ({ className = '' }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglError, setWebglError] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prefersReduced =
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.classList.contains('reduced-motion');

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

    const width = container.clientWidth || 560;
    const height = container.clientHeight || 460;
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(0, 0.3, 10.5);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    // Lighting
    const ambient = new THREE.AmbientLight(0xffffff, 0.65);
    scene.add(ambient);
    const blueLight = new THREE.PointLight(0x397bff, 3, 25);
    blueLight.position.set(-4, 2, 4);
    scene.add(blueLight);
    const cyanLight = new THREE.PointLight(0x00d5ff, 3, 25);
    cyanLight.position.set(4, -1, 5);
    scene.add(cyanLight);

    // 1. Central AI Network Core + Visible Security Gateway Ring
    const gatewayGroup = new THREE.Group();
    rootGroup.add(gatewayGroup);

    const coreGeo = new THREE.IcosahedronGeometry(0.92, 1);
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x00d5ff,
      emissive: 0x1a56db,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.7,
      wireframe: true,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    gatewayGroup.add(coreMesh);

    const innerSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 24, 24),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.78 })
    );
    gatewayGroup.add(innerSphere);

    // Security Gateway Shield Ring (Emerald / Cyan dual torus)
    const gatewayRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.55, 0.035, 16, 80),
      new THREE.MeshBasicMaterial({ color: 0x22c98a, transparent: true, opacity: 0.85 })
    );
    gatewayRing.rotation.x = Math.PI / 2.6;
    gatewayGroup.add(gatewayRing);

    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.05, 0.02, 16, 90),
      new THREE.MeshBasicMaterial({ color: 0x397bff, transparent: true, opacity: 0.45 })
    );
    outerRing.rotation.y = Math.PI / 3;
    gatewayGroup.add(outerRing);

    // 2. Buyer Agent (Glowing Electric Blue Sphere on left)
    const buyerPos = new THREE.Vector3(-3.3, 0.25, 0.6);
    const buyerGroup = new THREE.Group();
    buyerGroup.position.copy(buyerPos);
    rootGroup.add(buyerGroup);

    const buyerSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 32, 32),
      new THREE.MeshStandardMaterial({
        color: 0x397bff,
        emissive: 0x00d5ff,
        emissiveIntensity: 0.75,
        roughness: 0.2,
      })
    );
    buyerGroup.add(buyerSphere);

    const buyerHalo = new THREE.Mesh(
      new THREE.TorusGeometry(0.82, 0.025, 12, 48),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.7 })
    );
    buyerHalo.rotation.x = Math.PI / 2.2;
    buyerGroup.add(buyerHalo);

    // 3. Supplier Agent Nodes (8 floating nodes on the right hemisphere)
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
    const supplierGeo = new THREE.SphereGeometry(0.24, 20, 20);

    supplierPositions.forEach((pos, i) => {
      const mat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? 0x875bff : 0x00d5ff,
        emissive: i % 2 === 0 ? 0x6d28d9 : 0x0284c7,
        emissiveIntensity: 0.85,
        roughness: 0.3,
      });
      const node = new THREE.Mesh(supplierGeo, mat);
      node.position.copy(pos);
      rootGroup.add(node);
      supplierMeshes.push(node);
    });

    // 4. Connection curves (Buyer -> Gateway -> Suppliers) and Data Packets
    interface Packet {
      mesh: THREE.Mesh;
      curve: THREE.QuadraticBezierCurve3;
      t: number;
      speed: number;
    }

    const packets: Packet[] = [];
    const gatewayCenter = new THREE.Vector3(0, 0, 0);

    // Buyer to Gateway line
    const buyerCurve = new THREE.QuadraticBezierCurve3(
      buyerPos,
      new THREE.Vector3(-1.6, 0.75, 0.8),
      gatewayCenter
    );
    const buyerLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(buyerCurve.getPoints(32)),
      new THREE.LineBasicMaterial({ color: 0x00d5ff, transparent: true, opacity: 0.55 })
    );
    rootGroup.add(buyerLine);

    const buyerPacket = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x00d5ff })
    );
    rootGroup.add(buyerPacket);
    packets.push({ mesh: buyerPacket, curve: buyerCurve, t: 0, speed: 0.009 });

    // Gateway to Supplier curves + packets
    supplierPositions.forEach((sPos, idx) => {
      const mid = new THREE.Vector3(
        sPos.x * 0.5,
        sPos.y * 0.6 + (idx % 2 === 0 ? 0.45 : -0.45),
        sPos.z * 0.5
      );
      const curve = new THREE.QuadraticBezierCurve3(gatewayCenter, mid, sPos);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(curve.getPoints(28)),
        new THREE.LineBasicMaterial({
          color: idx % 3 === 0 ? 0x22c98a : 0x397bff,
          transparent: true,
          opacity: 0.36,
        })
      );
      rootGroup.add(line);

      const packet = new THREE.Mesh(
        new THREE.SphereGeometry(0.075, 10, 10),
        new THREE.MeshBasicMaterial({ color: idx % 3 === 0 ? 0x22c98a : 0x875bff })
      );
      rootGroup.add(packet);
      packets.push({
        mesh: packet,
        curve,
        t: (idx * 0.17) % 1,
        speed: 0.005 + (idx % 3) * 0.002,
      });
    });

    // 5. Subtle Background Particle Field
    const particleCount = 140;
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
      new THREE.PointsMaterial({ color: 0x9aa9c2, size: 0.045, transparent: true, opacity: 0.55 })
    );
    scene.add(particles);

    // Mouse parallax tracking
    const targetRot = { x: 0, y: 0 };
    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      targetRot.y = nx * 0.35;
      targetRot.x = ny * 0.22;
    };
    window.addEventListener('pointermove', handlePointerMove);

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 560;
      const h = container.clientHeight || 460;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    let frameId = 0;
    let clock = 0;

    const renderFrame = () => {
      clock += 0.016;

      if (!prefersReduced) {
        coreMesh.rotation.y += 0.006;
        coreMesh.rotation.x += 0.003;
        gatewayRing.rotation.z += 0.008;
        outerRing.rotation.x -= 0.004;
        buyerHalo.rotation.z -= 0.01;
        particles.rotation.y += 0.0007;

        supplierMeshes.forEach((m, i) => {
          m.position.y = supplierPositions[i].y + Math.sin(clock * 1.4 + i) * 0.1;
        });

        packets.forEach((p) => {
          p.t = (p.t + p.speed) % 1;
          p.mesh.position.copy(p.curve.getPoint(p.t));
        });

        rootGroup.rotation.y += (targetRot.y - rootGroup.rotation.y) * 0.05;
        rootGroup.rotation.x += (targetRot.x - rootGroup.rotation.x) * 0.05;
      }

      renderer.render(scene, camera);
      if (!prefersReduced) {
        frameId = requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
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
          <p className="text-sm font-semibold text-[#F5F7FF]">AI Agent Mesh Visualization</p>
          <p className="text-xs text-[#9AA9C2]">1 Buyer Agent • Security Gateway • 12 Supplier Nodes</p>
        </div>
      </div>
    );
  }

  return <div ref={containerRef} className={`w-full h-full min-h-[380px] ${className}`} />;
};
