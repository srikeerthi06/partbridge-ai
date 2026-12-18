# PARTBRIDGE AI — 3D Design, Scroll Storytelling & Animation Guide

**Project Location:** `C:\Users\Ammulu\Videos\AI-Visual-Learning\partbridge-ai-audited`  
**Total Extra Budget:** ₹0 (`three ^0.173.0`, `@types/three`, `framer-motion`, `lucide-react`, and Tailwind CSS — no paid assets or APIs).

---

## 1. Created 3D Scenes & Components Implementing Each Scene

| Scene / Feature | Component & File Path | Lazy-Loaded? | Where Rendered |
|---|---|---|---|
| **Continuous 7-Stage Industrial 3D Factory & Scroll World** | `IndustrialScrollStory3D` (`src/components/three/IndustrialScrollStory3D.tsx`) | Yes (`React.lazy`) | Route `/` (`LandingPage.tsx` fixed backdrop) |
| **Particle-Based Typography (`"PARTBRIDGE AI"`)** | Built inside `IndustrialScrollStory3D` using `sampleParticleTextPoints()` (`src/components/three/industrialParts3D.ts`) | Yes (with above) | Route `/` Section 1 Hero (`#hero`), scroll-dissolves into factory stream after ~10% scroll |
| **Interactive 3D Spare-Part CAD Explorer** | `PartExplorer3D` (`src/components/three/PartExplorer3D.tsx`) | Yes (`React.lazy`) | Route `/` Section 2 (`#discover-parts`) |
| **Buyer–Supplier AI Agent Mesh (Showcase + Real-State Linked)** | `AgentNetwork3D` (`src/components/AgentNetwork3D.tsx`) | Yes (`React.lazy`) | Route `/` Section 4 (`#buyer-ai`, `workflowStage="showcase"`) and `/buyer/agent` (**3D AI Workflow** toggle, linked to live search/RFQ state) |
| **Legacy Modular Hero Assembly (Preserved)** | `IndustrialHero3D` (`src/components/IndustrialHero3D.tsx`) | Existing file | Preserved in codebase for reference/reuse |
| **Non-WebGL / Motion UI Components (Reused)** | `SecurityGatewayVisual.tsx`, `AgentOrb.tsx`, `GlassCard.tsx`, `StatsCard.tsx` | Always crisp CSS/Framer Motion | Route `/` (`#security`) and Buyer/Supplier dashboards |

---

## 2. Files Containing Animations
- `src/components/three/industrialParts3D.ts`: Procedural geometry builders, material palette (`createIndustrialPalette`), adaptive quality presets (`getAdaptiveThreeQuality`), particle typography point sampler (`sampleParticleTextPoints`), and hierarchy disposal (`disposeThreeHierarchy`).
- `src/components/three/IndustrialScrollStory3D.tsx`: Unified WebGL `requestAnimationFrame` loop driving conveyor motion, robotic arm pick/inspect articulation, gear tooth meshing ratios, exploded bearing raceways, motor shaft rotation, network packet transit, logistics shipment pod trajectory, particle typography formation/dissolve, and 7-waypoint camera interpolation.
- `src/components/three/PartExplorer3D.tsx`: Interactive `OrbitControls` turntable animation, exploded-view interpolation, and raycast click highlighting for **Bearing**, **Gear**, and **Motor** sub-assemblies.
- `src/components/AgentNetwork3D.tsx`: Buyer-to-Gateway-to-Supplier packet flow and ring intensity driven by `workflowStage` (`showcase`, `idle`, `searching`, `results`, `error`, `confirmed`).
- `src/components/Navbar.tsx`: Floating top navigation bar tracking scroll position (`scrollY > 20` backdrop + active section underline across `#hero`, `#how-it-works`, `#buyer-ai`, `#supplier-ai`, `#features`, `#security`, `#contact`).
- `src/pages/LandingPage.tsx`: Document scroll listener (`scrollProgress` 0→1 & `activeStage` 0→6) + chapter progress indicator pill.

---

## 3. Actual Three.js Procedural Models Implemented
Every industrial model is generated mathematically in Three.js (`THREE.ExtrudeGeometry`, `THREE.CylinderGeometry`, `THREE.TorusGeometry`, `THREE.SphereGeometry`, `THREE.BoxGeometry`, `THREE.InstancedMesh`, `THREE.TubeGeometry`) with PBR `MeshStandardMaterial` studio environment reflections (`RoomEnvironment` via `PMREMGenerator` — zero external HDRI downloads):

1. **Warehouse Architecture:** `PlaneGeometry` floor + `GridHelper` + `InstancedMesh` structural columns (`pillars`) and overhead crane trusses (`trusses`).
2. **Conveyor System (`createConveyorSystem`):** Side rails, support legs, 12 rotating steel rollers, 26 `InstancedMesh` conveyor slats advancing continuously, and 5 spare-part crates / bearing housings riding along the belt.
3. **Articulated Robotic Arms (`createRoboticArm`):** Base pedestal, orange collar ring, shoulder pivot, lower arm, elbow pivot, upper arm, wrist gripper fingers, and cyan sensor beacon performing pick-and-inspect cycles.
4. **Precision Gears (`createPrecisionGear`):** Procedural tooth profiles extruded with bevels, center bore, weight-relief cutouts, collar hubs, and hexagonal retaining bolts rotating at matched inverse tooth ratios (e.g. `18T` vs `12T`).
5. **Exploded Ball Bearing (`createExplodedBearingAssembly`):** Chrome outer raceway ring, 12 chrome steel balls inside a copper retainer cage, and machined inner raceway with cyan seal lip separating and reassembling axially.
6. **Three-Phase Electric Motor (`createIndustrialMotor`):** Cylindrical stator housing, 10 radial aluminum cooling fins, orange-capped junction box, mounting flange, spinning keyed output shaft, and copper coupling collar.
7. **Supply Chain Logistics Pod (`shipmentPod` & `shipmentCurve`):** `CatmullRomCurve3` trajectory carrying an orange-beaconed spare-part pod from supplier warehouse bay toward buyer dock.

---

## 4. Particle System Implementation (`"PARTBRIDGE AI"`)
- **Typography Sampling (`sampleParticleTextPoints`):** Renders `"PARTBRIDGE AI"` onto an offscreen 2D `<canvas>` (`1024×220`), samples visible glyph pixels every 3px, and maps normalized 3D target coordinates. When DOM canvas is absent in Node unit tests, falls back deterministically so tests remain runnable.
- **BufferGeometry Animation:** Uses `THREE.Points` with per-vertex RGB colors (metallic silver, electric cyan, controlled industrial orange) and a procedural radial glow `CanvasTexture`. Particles initialize dispersed in 3D space, converge cleanly into `"PARTBRIDGE AI"` over ~1.6 seconds, gently sway in depth, and dissolve back into the factory particle field when scrolling past ~10% (`dissolve = clamp01((p - 0.1) / 0.18)`).

---

## 5. Scroll-Driven Camera Logic (7 Connected Story Stages)
`LandingPage.tsx` computes normalized `scrollProgress` (`0..1`) via `requestAnimationFrame`-throttled scroll events. `IndustrialScrollStory3D` interpolates smoothly between 7 `CAMERA_WAYPOINTS`:
1. **Stage 0 (`0.00–0.14`) — Industrial Introduction:** Wide cinematic view of factory bay, moving conveyor, robotic arms, spare-part rig, and assembled `"PARTBRIDGE AI"` particle title.
2. **Stage 1 (`0.14–0.28`) — Discover Spare Parts:** Camera moves close to the central machine rig; bearing explodes axially (`stage1Boost`) while gears & keyed shaft spin.
3. **Stage 2 (`0.28–0.44`) — Buyer & Supplier Connection:** Camera arcs upward to frame the 3 warehouse bays and curved data conduits.
4. **Stage 3 (`0.44–0.60`) — AI Agent Network:** Camera focuses on the Buyer AI Core (`#00D5FF`) and Supplier AI Core (silver/indigo + `#22C98A` security ring) exchanging encrypted packets.
5. **Stage 4 (`0.60–0.74`) — Intelligent Discovery:** Scanner ring (`scannerRing`) pulses cleanly around the spare-parts assembly.
6. **Stage 5 (`0.74–0.88`) — Supply Chain Journey:** Tracks `shipmentPod` traveling from supplier warehouse toward buyer plant dock.
7. **Stage 6 (`0.88–1.00`) — Platform Introduction:** Elevated panoramic view transitioning naturally into the Security Gateway & Workspace Launch cards.

---

## 6. Interactive Component Explorer (`PartExplorer3D`)
- Switchable between **Bearing** (`DEMO-6205-2RS`), **Gear** (`DEMO-SPUR-18T`), and **Motor** (`DEMO-AC3P-7.5KW`).
- Orbit/pinch-zoom controls (`OrbitControls` with damping, touch-enabled `touch-none` container).
- Click either the 3D mesh directly (via `THREE.Raycaster`) or any sub-assembly button on the right panel to highlight that part with cyan/orange emissive glow.
- Includes **Exploded / Assembled** toggle and **Reset Camera** button.

---

## 7. Real Data vs. Illustrative Demonstrations (Strict Honesty Boundary)

| Visualization | Data Source | Behavior / Privacy Boundary |
|---|---|---|
| `IndustrialScrollStory3D` (Landing `/`) | **Illustrative Demonstration** | Represents industrial factory machinery, connections, and supply flow; displays zero real customer/supplier inventory. |
| `PartExplorer3D` (Landing `/#discover-parts`) | **Illustrative CAD Demonstration** | Explicitly labeled *"Demonstration CAD Model · Not Live Supplier Inventory"*. |
| `AgentNetwork3D` (`/` `#buyer-ai`) | **Illustrative Architecture Showcase** | `workflowStage="showcase"` illustrates the Buyer → Gateway → Supplier topology. |
| `AgentNetwork3D` (`/buyer/agent` **3D AI Workflow**) | **Real Application State** | Bound to `catalogueLoading`, `catalogueResults.length`, search errors, `selectedListings.length`, and `requestQuotations` confirmation: shows **Idle** when idle, **Searching** only during real searches, lights exact match count (up to 8 nodes), and never exposes supplier private prices or stock. |
| Dashboards (`/buyer`, `/supplier`, `/supplier/inventory`, `/buyer/quotations`) | **Real Authenticated Firebase Data** | Powered exclusively by Cloud Functions (`listMyEnquiries`, `listTenantRecords`, `listSupplierInventory`, `searchCatalogue`). Heavy 3D scenes are NOT mounted on dashboards to keep them fast and legible. |

---

## 8. Performance, Mobile Optimization, Reduced Motion & Fallbacks
- **Lazy Code-Splitting:** Heavy Three.js modules compile into separate async chunks (`IndustrialScrollStory3D`, `PartExplorer3D`, `AgentNetwork3D`, `three`), so dashboard routes and auth pages do not download WebGL scenes until needed.
- **Adaptive Quality (`getAdaptiveThreeQuality`):** On mobile widths (`< 768px`) or low-core devices: reduces DPR (`<= 1.35`), disables `shadowMap`, scales particle typography from `3,200` down to `1,200`, and scales ambient dust from `420` down to `160`.
- **Tab Visibility Pause:** Both `IndustrialScrollStory3D`, `PartExplorer3D`, and `AgentNetwork3D` pause frame rendering whenever `document.hidden === true`.
- **Reduced Motion Support:** Watches `(prefers-reduced-motion: reduce)` and `.reduced-motion`; disables continuous rotations/camera sway while preserving readable static framing.
- **WebGL Fallback:** Catches `WebGLRenderer` creation failures cleanly and renders clean industrial gradient cards without crashing React.
- **Memory Cleanup:** Every Three.js component removes window/document/container listeners, disconnects `ResizeObserver`, disposes `OrbitControls`, `RoomEnvironment` PMREM `envTarget`, `glowTex`, all `BufferGeometry` + `Material` instances (`disposeThreeHierarchy`), and `WebGLRenderer`.

---

## 9. How to Test Every Animation & Feature
1. Start local Vite dev server (`npm run dev`), Firebase emulators (`firebase emulators:start`), Ollama (`ollama serve`), and FastAPI (`uvicorn partbridge_agents.api:app --host 127.0.0.1 --port 8081`).
2. Open `http://localhost:5173/`:
   - Verify `"PARTBRIDGE AI"` particles converge overhead in Hero, conveyor belt moves, robotic arms articulate, gears spin, and bearing explodes.
   - Click **Explore PARTBRIDGE AI** -> verify smooth scroll to `#discover-parts`.
   - Click **Get Started** -> verify navigation to `/register`.
3. Scroll slowly from Hero to Footer:
   - Watch the right-side chapter pill advance `01 / 07` through `07 / 07` and watch floating `Navbar` active underline move across **Home → How It Works → Buyer AI → Supplier AI → Features → Security → Contact**.
4. In `#discover-parts` (`PartExplorer3D`):
   - Switch between **Bearing**, **Gear**, **Motor**; drag to rotate; click **Exploded** toggle; click sub-assemblies; click **Reset Camera**.
5. Log in as a Buyer (`/buyer/agent`):
   - Toggle **3D AI Workflow**: confirm it starts in **`idle`**, switches to **`searching`** while clicking **Search catalogue**, switches to **`results`** with actual match count, and turns green **`confirmed`** after submitting an authorized RFQ.
6. Test responsive mobile viewport (`390×844` in DevTools) and toggle **Emulate CSS media feature prefers-reduced-motion: reduce** in Chrome DevTools Rendering panel to verify reduced-motion freeze.
