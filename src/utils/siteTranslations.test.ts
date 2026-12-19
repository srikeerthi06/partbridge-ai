import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LANGUAGE_OPTIONS } from './languages.ts';
import { SITE_UI_STRINGS } from './siteTranslations.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function collectLeafValues(obj: unknown): string[] {
  if (typeof obj === 'string') return [obj];
  if (obj && typeof obj === 'object') {
    return Object.values(obj).flatMap((v) => collectLeafValues(v));
  }
  return [];
}

test('SITE_UI_STRINGS defines complete non-empty UI translations for all 4 Indian languages', () => {
  for (const opt of LANGUAGE_OPTIONS) {
    const bundle = SITE_UI_STRINGS[opt.code];
    assert.ok(bundle, `Missing UI translations for ${opt.code}`);
    const leaves = collectLeafValues(bundle);
    assert.ok(leaves.length >= 60, `Expected at least 60 UI strings for ${opt.code}`);
    for (const s of leaves) {
      assert.ok(s.trim().length > 0, `Empty translation string found in ${opt.code}`);
    }
  }
});

test('Landing Page, ThemeToggle, Navbar & Buyer Dashboard satisfy reference layout invariants', () => {
  const landingSrc = fs.readFileSync(path.join(ROOT, 'src/pages/LandingPage.tsx'), 'utf8');
  assert.ok(landingSrc.includes('INDUSTRIAL SPARE PARTS.'), 'LandingPage must render bold reference headline');
  assert.ok(landingSrc.includes('text-[#F97316]'), 'Hero second line must use industrial amber #F97316');
  assert.ok(landingSrc.includes('pb-factory-control'), 'LandingPage must dispatch camera/bay focus controls to RefFactory3DBackground');
  assert.ok(landingSrc.includes('Hingna MIDC') && landingSrc.includes('Butibori MIDC'), 'LandingPage must display Maharashtra hub radar');
  assert.ok(!landingSrc.includes('OrbitalPartsShowcase'), 'LandingPage must not mount duplicate OrbitalPartsShowcase bearing model');
  assert.ok(!landingSrc.includes('Hero3DWorld'), 'LandingPage must not mount duplicate Hero3DWorld canvas over RefFactory3DBackground');

  const navbarSrc = fs.readFileSync(path.join(ROOT, 'src/components/Navbar.tsx'), 'utf8');
  assert.ok(navbarSrc.includes('max-w-6xl') && navbarSrc.includes('rounded-full'), 'Navbar must use floating pill container');
  assert.ok(navbarSrc.includes('ThemeToggle'), 'Navbar must render Day/Night ThemeToggle');
  assert.ok(navbarSrc.includes('/login') && navbarSrc.includes('/register'), 'Navbar must keep login & register');

  const orbitalSrc = fs.readFileSync(path.join(ROOT, 'src/components/OrbitalPartsShowcase.tsx'), 'utf8');
  for (const hex of ['#0B2822', '#0F172A', '#431407', '#3B0A16', '#0C1E3E']) {
    assert.ok(orbitalSrc.includes(hex), `OrbitalPartsShowcase must define mood color ${hex}`);
  }
  assert.ok(orbitalSrc.includes('partbridge.buyerAiPrefill.v1'), 'Orbital showcase must prefill Buyer AI safely');

  const radarSrc = fs.readFileSync(path.join(ROOT, 'src/components/LiveSupplierRadar.tsx'), 'utf8');
  assert.ok(radarSrc.includes('#071426'), 'LiveSupplierRadar must use architectural blueprint #071426');
  assert.ok(radarSrc.includes('haversineDistanceKm'), 'LiveSupplierRadar must reuse real Haversine distance utility');

  const buyerDashSrc = fs.readFileSync(path.join(ROOT, 'src/pages/BuyerDashboard.tsx'), 'utf8');
  assert.ok(!buyerDashSrc.includes('AI Calls / Test Call'), 'Duplicate AI Calls button must be removed from BuyerDashboard prompt');
  assert.ok(!buyerDashSrc.includes('Orders & Discovery'), 'Duplicate Orders button must be removed from BuyerDashboard prompt');
  assert.ok(buyerDashSrc.includes('animate-pulse'), 'BuyerDashboard must show skeleton loader cards while loading');
  assert.ok(buyerDashSrc.includes('BuyerLocationBar'), 'BuyerDashboard must render compact location toolbar');

  const dashLayoutSrc = fs.readFileSync(path.join(ROOT, 'src/layouts/DashboardLayout.tsx'), 'utf8');
  assert.ok(dashLayoutSrc.includes("location.pathname === '/buyer'"), 'DashboardLayout must unmount ambient 3D noise on /buyer');

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('ThemeProvider'), 'App must wrap application in ThemeProvider');
  assert.ok(appSrc.includes('hide-floating-assistant'), 'App must hide floating assistant widget cleanly on /buyer');

  const htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(htmlSrc.includes('id="omnidimension-web-widget"'), 'OmniDimension web widget must stay preserved in index.html');
});
