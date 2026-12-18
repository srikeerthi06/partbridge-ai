import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAxialPumpAssembly,
  createIndustrialPalette,
  createSolenoidValveAssembly,
  getAdaptiveThreeQuality,
  getAmbientBackgroundPreset,
  sampleParticleTextPoints,
} from './industrialParts3D.ts';

test('getAdaptiveThreeQuality scales down particle count and disables shadows on mobile widths', () => {
  const mobile = getAdaptiveThreeQuality(390);
  const desktop = getAdaptiveThreeQuality(1440);

  assert.equal(mobile.isMobile, true);
  assert.equal(mobile.shadowMapEnabled, false);
  assert.ok(mobile.textParticleCount < desktop.textParticleCount);
  assert.ok(mobile.ambientParticleCount < desktop.ambientParticleCount);
  assert.equal(desktop.isMobile, false);
  assert.equal(desktop.shadowMapEnabled, true);
});

test('getAmbientBackgroundPreset adapts opacity, FPS, and reduced-motion cleanly', () => {
  const authDesktop = getAmbientBackgroundPreset('auth', 1440, false);
  const workspaceDesktop = getAmbientBackgroundPreset('workspace', 1440, false);
  const mobile = getAmbientBackgroundPreset('workspace', 390, false);
  const reduced = getAmbientBackgroundPreset('auth', 1440, true);

  assert.ok(authDesktop.canvasOpacity > workspaceDesktop.canvasOpacity);
  assert.ok(mobile.particleCount < authDesktop.particleCount);
  assert.ok(mobile.targetFps <= workspaceDesktop.targetFps);
  assert.equal(reduced.targetFps, 0);
  assert.equal(reduced.parallaxStrength, 0);
});

test('sampleParticleTextPoints produces exact Float32Array length cleanly without DOM', () => {
  const pts = sampleParticleTextPoints('PARTBRIDGE AI', 600);
  assert.equal(pts.length, 600 * 3);
  assert.ok(pts.every((v) => Number.isFinite(v)));
});

test('createAxialPumpAssembly and createSolenoidValveAssembly build valid 3D groups', () => {
  const palette = createIndustrialPalette();
  const pump = createAxialPumpAssembly(palette, 1);
  const valve = createSolenoidValveAssembly(palette, 1);

  assert.equal(pump.pistons.length, 7);
  assert.ok(pump.group.children.length >= 5);
  assert.ok(valve.plunger.children.length === 2);
  assert.ok(valve.group.children.length >= 6);
});
