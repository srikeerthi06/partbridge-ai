import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Play,
  PhoneOff,
  HelpCircle,
  Clock3,
  Bot,
  Factory,
  ShieldCheck,
  Lock,
  KeyRound,
  UserCheck,
  FileSearch,
  AlertOctagon,
  Database,
  CheckCircle2,
  Cpu,
  Send,
  Layers,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { IndustrialHero3D } from '../components/IndustrialHero3D';
import { AnimatedCounter } from '../components/AnimatedCounter';
import { GlassCard } from '../components/GlassCard';
import { SecurityGatewayVisual } from '../components/SecurityGatewayVisual';
import { Modal } from '../components/Modal';

export const LandingPage: React.FC = () => {
  const [activeSystem, setActiveSystem] = useState<'buyer' | 'gateway' | 'supplier'>('gateway');
  const [infoModal, setInfoModal] = useState<{ title: string; body: string } | null>(null);

  const networkStats = [
    { label: 'Buyer Agent', value: 1, accent: 'text-[#397BFF]' },
    { label: 'Supplier Agents', value: 12, accent: 'text-[#00D5FF]' },
    { label: 'Parts Indexed', value: 28, accent: 'text-[#875BFF]' },
    { label: 'Enquiries Processed', value: 9, accent: 'text-[#22C98A]' },
    { label: 'Human Escalations', value: 3, accent: 'text-[#FFB547]' },
  ];

  const problemCards = [
    {
      title: 'Manual supplier searching',
      description:
        'Procurement teams waste hours calling distributors, checking spreadsheets, and emailing RFQs across fragmented supplier lists.',
      icon: PhoneOff,
      color: 'text-[#FF5368]',
      bg: 'bg-[#FF5368]/15 border-[#FF5368]/30',
    },
    {
      title: 'Uncertain inventory availability',
      description:
        'Static listings rarely reflect current shelf stock, forcing buyers into repeated follow-ups before discovering lead-time surprises.',
      icon: HelpCircle,
      color: 'text-[#FFB547]',
      bg: 'bg-[#FFB547]/15 border-[#FFB547]/30',
    },
    {
      title: 'Delayed supplier responses',
      description:
        'Downtime on a factory line costs thousands per hour while routine stock queries sit unread in overflowing sales inboxes.',
      icon: Clock3,
      color: 'text-[#00D5FF]',
      bg: 'bg-[#00D5FF]/15 border-[#00D5FF]/30',
    },
  ];

  const steps = [
    {
      num: '01',
      title: 'Buyer submits a spare-parts requirement',
      desc: 'Enter part numbers, technical specs, quantity, or upload a part photo.',
      icon: Send,
      image: '/images/step-1-requirement.jpg',
      alt: 'Maintenance engineer inspecting a steel bearing and entering specifications on a rugged industrial tablet',
    },
    {
      num: '02',
      title: 'Buyer agent understands the requirement',
      desc: 'Normalizes model codes, tolerances, and filters registered suppliers.',
      icon: Cpu,
      image: '/images/step-2-automation.jpg',
      alt: 'Industrial robotic manufacturing line representing automated technical specification processing',
    },
    {
      num: '03',
      title: 'Supplier agents receive enquiries',
      desc: 'Authenticated RFQs pass through the Agent Security Gateway.',
      icon: ShieldCheck,
      image: '/images/step-3-facility.jpg',
      alt: 'Modern CNC machining facility connected to supplier procurement agents',
    },
    {
      num: '04',
      title: 'Supplier agents check their own inventory',
      desc: 'Each agent queries only its isolated supplier catalogue and pricing rules.',
      icon: Database,
      image: '/images/supplier-logistics-bins.jpg',
      alt: 'Automated small-parts storage bins and packaging line for inventory verification',
    },
    {
      num: '05',
      title: 'Buyer receives verified demo responses',
      desc: 'Compare stock, demo price, delivery estimates, and escalate edge cases.',
      icon: CheckCircle2,
      image: '/images/supplier-warehouse-shelves.jpg',
      alt: 'Industrial spare-parts distribution warehouse preparing fulfilled orders for dispatch',
    },
  ];

  const sparePartsCategories = [
    {
      name: 'Industrial Gears',
      subtitle: 'Helical, Bevel & Pinion Drives',
      sampleCode: 'MOD-4-HEL',
      image: '/images/part-gears.jpg',
      alt: 'Precision-machined hardened steel helical and bevel industrial gears',
    },
    {
      name: 'Precision Bearings',
      subtitle: 'Deep-Groove, Roller & Sealed Units',
      sampleCode: 'SKF-6205',
      image: '/images/part-bearings.jpg',
      alt: 'Stainless steel ball bearings and spherical roller bearings',
    },
    {
      name: 'Pumps & Motors',
      subtitle: 'Centrifugal Pumps & Three-Phase Drives',
      sampleCode: 'IE3-7.5KW',
      image: '/images/part-pumps-motors.jpg',
      alt: 'Industrial centrifugal pump coupled to a finned three-phase electric motor',
    },
    {
      name: 'Hydraulic Components',
      subtitle: 'Cylinders, Manifolds & High-Pressure Units',
      sampleCode: 'HYD-350BAR',
      image: '/images/part-hydraulics.jpg',
      alt: 'Heavy-duty industrial hydraulic cylinder and actuator unit',
    },
    {
      name: 'Valves & Fittings',
      subtitle: 'Flanged Gate, Ball Valves & Couplings',
      sampleCode: 'CF8-150LB',
      image: '/images/part-valves.jpg',
      alt: 'Stainless steel flanged industrial gate valve',
    },
    {
      name: 'Machine Components',
      subtitle: '5-Axis CNC Spindles & Linear Guides',
      sampleCode: 'CNC-250X',
      image: '/images/part-machine-components.jpg',
      alt: '5-axis CNC machining center producing precision industrial machine components',
    },
    {
      name: 'Electrical & Mechanical Parts',
      subtitle: 'Servo Actuators, Controls & Relays',
      sampleCode: 'SRV-PLC-09',
      image: '/images/part-electrical-mechanical.jpg',
      alt: 'Industrial robotic control module and electromechanical assembly',
    },
  ];

  const securityPillars = [
    {
      title: 'Isolated supplier data',
      desc: 'Each supplier AI agent runs inside an isolated tenant boundary and can never read another supplier’s inventory or prices.',
      icon: Database,
    },
    {
      title: 'Authenticated agent communication',
      desc: 'Every message exchanged between buyer and supplier agents carries signed session credentials validated by the gateway.',
      icon: KeyRound,
    },
    {
      title: 'Permission-based access',
      desc: 'Agents are restricted to scoped read-only stock checks and structured RFQ schemas—never raw database queries.',
      icon: Lock,
    },
    {
      title: 'Prompt-injection-aware validation',
      desc: 'Gateway inspection flags and blocks instruction-override attempts trying to extract confidential supplier cost margins.',
      icon: AlertOctagon,
    },
    {
      title: 'Human approval for sensitive actions',
      desc: 'Special pricing, partial stock substitutions, and order confirmations automatically escalate to human decision-makers.',
      icon: UserCheck,
    },
    {
      title: 'Security audit logs',
      desc: 'Every inspected payload, rate limit check, and blocked probe is recorded in an immutable-style security feed.',
      icon: FileSearch,
    },
  ];

  return (
    <div className="min-h-screen bg-[#070B16] text-[#F5F7FF] overflow-x-hidden">
      <Navbar />

      {/* SECTION B: HERO */}
      <section id="hero" className="relative pt-28 pb-16 lg:pt-32 lg:pb-24 bg-cyber-grid overflow-hidden">
        {/* Ambient radial lighting */}
        <div className="pointer-events-none absolute -top-24 left-1/4 w-96 h-96 rounded-full bg-[#397BFF]/20 blur-[130px]" />
        <div className="pointer-events-none absolute top-32 right-1/5 w-96 h-96 rounded-full bg-[#875BFF]/15 blur-[130px]" />

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="lg:col-span-6 space-y-6"
          >
            <div className="inline-flex items-center gap-2 rounded-full border border-[#00D5FF]/35 bg-[#0C1324]/90 px-3.5 py-1.5 text-xs font-mono-tech text-[#00D5FF]">
              <span className="h-2 w-2 rounded-full bg-[#22C98A] animate-pulse" />
              Your Industrial Supply Chain. Powered by Autonomous AI Agents.
            </div>

            <h1 className="text-4xl sm:text-5xl xl:text-6xl font-bold font-display tracking-tight leading-[1.06] text-[#F5F7FF]">
              THE FUTURE OF INDUSTRIAL PROCUREMENT IS{' '}
              <span className="bg-gradient-to-r from-[#397BFF] via-[#00D5FF] to-[#875BFF] bg-clip-text text-transparent">
                AUTONOMOUS.
              </span>
            </h1>

            <p className="text-base sm:text-lg text-[#9AA9C2] leading-relaxed max-w-xl">
              Meet the AI-agent network that connects factories with spare-parts suppliers,
              verifies availability and automates supplier communication.
            </p>

            <p className="text-xs font-mono-tech uppercase tracking-widest text-[#00D5FF]">
              Find parts. Connect agents. Verify stock. Procure smarter.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <Link
                to="/buyer"
                className="glow-button inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-6 py-3.5 text-sm font-semibold text-white"
              >
                Explore Platform
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/playground"
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#111B30]/75 px-6 py-3.5 text-sm font-semibold text-[#F5F7FF] hover:border-[#00D5FF]/50 hover:bg-[#111B30] transition-all"
              >
                <Play className="w-4 h-4 text-[#00D5FF]" />
                Watch AI Demo
              </Link>
            </div>
          </motion.div>

          {/* Right: Interactive Real 3D Industrial Assembly + AI Network */}
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, delay: 0.1 }}
            className="lg:col-span-6 relative"
          >
            <div className="relative rounded-3xl border border-[#397BFF]/30 bg-[#0C1324]/70 backdrop-blur-xl p-2 shadow-[0_24px_80px_-20px_rgba(57,123,255,0.34)]">
              <div className="flex items-center justify-between px-4 pt-3 pb-1">
                <div className="inline-flex items-center gap-2 rounded-full border border-[#22C98A]/40 bg-[#22C98A]/10 px-3 py-1 text-[11px] font-mono-tech text-[#22C98A]">
                  <span className="h-2 w-2 rounded-full bg-[#22C98A] animate-ping" />
                  3D HARDWARE + AI MESH: LIVE
                </div>
                <span className="text-[11px] font-mono-tech text-[#9AA9C2]">
                  Hover parts &amp; move cursor
                </span>
              </div>

              <div className="h-[400px] sm:h-[460px] w-full">
                <IndustrialHero3D />
              </div>

              <div className="grid grid-cols-3 gap-2 px-4 pb-3 text-[11px] font-mono-tech">
                <div className="rounded-lg bg-[#070B16]/80 border border-[#397BFF]/30 px-2.5 py-1.5 text-center">
                  <span className="text-[#397BFF]">●</span> Buyer AI + Parts
                </div>
                <div className="rounded-lg bg-[#070B16]/80 border border-[#22C98A]/30 px-2.5 py-1.5 text-center">
                  <span className="text-[#22C98A]">◆</span> Security Gateway
                </div>
                <div className="rounded-lg bg-[#070B16]/80 border border-[#875BFF]/30 px-2.5 py-1.5 text-center">
                  <span className="text-[#875BFF]">●</span> Supplier Nodes
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* SECTION C: LIVE NETWORK PREVIEW */}
      <section id="network-preview" className="py-12 border-y border-white/10 bg-[#0C1324]/65">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
            <p className="text-xs font-mono-tech uppercase tracking-wider text-[#00D5FF]">
              Simulated Network Telemetry
            </p>
            <span className="rounded-full border border-[#FFB547]/40 bg-[#FFB547]/10 px-3 py-0.5 text-[11px] font-mono-tech text-[#FFB547]">
              DEMO DATA — SIMULATED METRICS
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {networkStats.map((stat) => (
              <GlassCard key={stat.label} className="p-5 text-center">
                <p className={`text-3xl sm:text-4xl font-bold font-display ${stat.accent}`}>
                  <AnimatedCounter value={stat.value} />
                </p>
                <p className="mt-1.5 text-xs font-medium text-[#F5F7FF]">{stat.label}</p>
                <p className="mt-1 text-[10px] font-mono-tech uppercase text-[#9AA9C2]">
                  Demo Data
                </p>
              </GlassCard>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION D: THE PROBLEM */}
      <section className="py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-14">
          <span className="text-xs font-mono-tech uppercase tracking-widest text-[#00D5FF]">
            The Procurement Bottleneck
          </span>
          <h2 className="mt-3 text-3xl sm:text-4xl font-bold font-display text-[#F5F7FF]">
            Industrial Procurement Shouldn&apos;t Depend on Endless Phone Calls.
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {problemCards.map((card, i) => {
            const Icon = card.icon;
            return (
              <motion.div
                key={card.title}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
              >
                <GlassCard tilt glowColor="blue" className="p-7 h-full">
                  <div
                    className={`w-12 h-12 rounded-2xl border flex items-center justify-center mb-5 ${card.bg}`}
                  >
                    <Icon className={`w-6 h-6 ${card.color}`} />
                  </div>
                  <h3 className="text-lg font-bold font-display text-[#F5F7FF] capitalize">
                    {card.title}
                  </h3>
                  <p className="mt-2.5 text-sm text-[#9AA9C2] leading-relaxed">
                    {card.description}
                  </p>
                </GlassCard>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* SECTION E: OUR SOLUTION */}
      <section id="solution" className="py-20 bg-[#0C1324]/60 border-y border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <span className="text-xs font-mono-tech uppercase tracking-widest text-[#875BFF]">
              Two-Sided Autonomous Architecture
            </span>
            <h2 className="mt-3 text-3xl sm:text-4xl font-bold font-display text-[#F5F7FF]">
              Three Synchronized AI Systems
            </h2>
            <p className="mt-3 text-sm text-[#9AA9C2]">
              Select any node below to inspect how buyer intent translates into secure,
              supplier-verified responses.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
            <GlassCard
              tilt
              glowColor={activeSystem === 'buyer' ? 'cyan' : 'blue'}
              onClick={() => setActiveSystem('buyer')}
              className={`p-6 ${activeSystem === 'buyer' ? 'ring-2 ring-[#00D5FF]/60' : ''}`}
            >
              <div className="flex items-center justify-between">
                <div className="w-11 h-11 rounded-xl bg-[#397BFF]/20 border border-[#397BFF]/40 flex items-center justify-center text-[#00D5FF]">
                  <Bot className="w-6 h-6" />
                </div>
                <span className="text-[10px] font-mono-tech uppercase text-[#00D5FF]">
                  01 • DEMAND SIDE
                </span>
              </div>
              <h3 className="mt-4 text-lg font-bold font-display">Buyer AI Agent</h3>
              <ul className="mt-3 space-y-2 text-xs text-[#9AA9C2]">
                <li>• Parses part numbers, specs & uploaded images</li>
                <li>• Discovers matching registered suppliers</li>
                <li>• Dispatches enquiries & compares offers side-by-side</li>
              </ul>
            </GlassCard>

            <GlassCard
              tilt
              glowColor={activeSystem === 'gateway' ? 'emerald' : 'blue'}
              onClick={() => setActiveSystem('gateway')}
              className={`p-6 ${activeSystem === 'gateway' ? 'ring-2 ring-[#22C98A]/60' : ''}`}
            >
              <div className="flex items-center justify-between">
                <div className="w-11 h-11 rounded-xl bg-[#22C98A]/20 border border-[#22C98A]/40 flex items-center justify-center text-[#22C98A]">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <span className="text-[10px] font-mono-tech uppercase text-[#22C98A]">
                  02 • ZERO-TRUST BUS
                </span>
              </div>
              <h3 className="mt-4 text-lg font-bold font-display">Agent Security Gateway</h3>
              <ul className="mt-3 space-y-2 text-xs text-[#9AA9C2]">
                <li>• Authenticates every buyer & supplier agent</li>
                <li>• Enforces tenant-isolated data boundaries</li>
                <li>• Blocks prompt injections & logs anomalous traffic</li>
              </ul>
            </GlassCard>

            <GlassCard
              tilt
              glowColor={activeSystem === 'supplier' ? 'violet' : 'blue'}
              onClick={() => setActiveSystem('supplier')}
              className={`p-6 ${activeSystem === 'supplier' ? 'ring-2 ring-[#875BFF]/60' : ''}`}
            >
              <div className="flex items-center justify-between">
                <div className="w-11 h-11 rounded-xl bg-[#875BFF]/20 border border-[#875BFF]/40 flex items-center justify-center text-[#875BFF]">
                  <Factory className="w-6 h-6" />
                </div>
                <span className="text-[10px] font-mono-tech uppercase text-[#875BFF]">
                  03 • SUPPLY SIDE
                </span>
              </div>
              <h3 className="mt-4 text-lg font-bold font-display">Supplier AI Agent</h3>
              <ul className="mt-3 space-y-2 text-xs text-[#9AA9C2]">
                <li>• Dedicated agent per registered supplier</li>
                <li>• Answers routine stock enquiries from own catalogue</li>
                <li>• Escalates special pricing & approvals to humans</li>
              </ul>
            </GlassCard>
          </div>

          <div className="mt-6">
            <SecurityGatewayVisual
              highlightMode={activeSystem === 'gateway' ? 'normal' : 'suspicious'}
            />
          </div>

          {/* Buyer & Supplier Real-World Visual Showcase */}
          <div className="mt-10 grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Buyer Section Visual */}
            <GlassCard glowColor="blue" className="group overflow-hidden p-0">
              <div className="relative h-64 sm:h-72 overflow-hidden">
                <img
                  src="/images/buyer-engineer-inspection.jpg"
                  alt="Industrial plant engineers inspecting precision steel bearings and gears with digital calipers and technical schematics"
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111B30] via-[#111B30]/35 to-transparent" />
                <span className="absolute top-4 left-4 rounded-full border border-[#397BFF]/45 bg-[#070B16]/80 backdrop-blur-md px-3 py-1 text-[11px] font-mono-tech text-[#00D5FF]">
                  FOR INDUSTRIAL BUYERS
                </span>
              </div>
              <div className="p-6 space-y-3">
                <h3 className="text-xl font-bold font-display text-[#F5F7FF]">
                  Empower Plant Engineers &amp; Procurement Teams
                </h3>
                <p className="text-xs sm:text-sm text-[#9AA9C2] leading-relaxed">
                  Inspect failed components, capture part numbers and photos, verify technical
                  tolerances, and compare verified supplier quotations without endless phone calls.
                </p>
                <div className="pt-1">
                  <Link
                    to="/buyer"
                    className="inline-flex items-center gap-2 text-xs font-semibold text-[#00D5FF] hover:underline"
                  >
                    Open Buyer Command Center
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            </GlassCard>

            {/* Supplier Section Visual */}
            <GlassCard glowColor="violet" className="group overflow-hidden p-0">
              <div className="relative h-64 sm:h-72 overflow-hidden">
                <img
                  src="/images/step-4-warehouse.jpg"
                  alt="Automated industrial spare-parts warehouse with organized metallic shelving and distribution robotics"
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111B30] via-[#111B30]/35 to-transparent" />
                <span className="absolute top-4 left-4 rounded-full border border-[#875BFF]/45 bg-[#070B16]/80 backdrop-blur-md px-3 py-1 text-[11px] font-mono-tech text-[#B197FF]">
                  FOR VERIFIED SUPPLIERS
                </span>
              </div>
              <div className="p-6 space-y-3">
                <h3 className="text-xl font-bold font-display text-[#F5F7FF]">
                  Connect Your Warehouse &amp; Inventory Directly
                </h3>
                <p className="text-xs sm:text-sm text-[#9AA9C2] leading-relaxed">
                  Manage warehouse shelves, mechanical stock levels, and fulfillment pipelines
                  while your dedicated AI representative responds to routine buyer enquiries
                  accurately.
                </p>
                <div className="pt-1">
                  <Link
                    to="/supplier"
                    className="inline-flex items-center gap-2 text-xs font-semibold text-[#B197FF] hover:underline"
                  >
                    Open Supplier Command Center
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            </GlassCard>
          </div>
        </div>
      </section>

      {/* SECTION E2: SPARE PARTS SHOWCASE */}
      <section id="spare-parts" className="py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-12">
          <div className="max-w-2xl">
            <span className="text-xs font-mono-tech uppercase tracking-widest text-[#00D5FF]">
              Industrial Spare-Parts Catalog
            </span>
            <h2 className="mt-3 text-3xl sm:text-4xl font-bold font-display text-[#F5F7FF]">
              Precision Components Across Every Manufacturing Line
            </h2>
            <p className="mt-2.5 text-sm text-[#9AA9C2]">
              Explore core mechanical, hydraulic, electrical, and rotating spare-part categories
              supported across the PARTBRIDGE AI supplier network.
            </p>
          </div>
          <Link
            to="/buyer/agent"
            className="inline-flex items-center gap-2 rounded-xl border border-[#397BFF]/40 bg-[#397BFF]/15 px-4 py-2.5 text-xs font-semibold text-[#F5F7FF] hover:bg-[#397BFF]/25 transition-colors self-start md:self-auto"
          >
            Submit Part Requirement
            <ArrowRight className="w-3.5 h-3.5 text-[#00D5FF]" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {sparePartsCategories.map((part, idx) => (
            <motion.div
              key={part.name}
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: idx * 0.05 }}
            >
              <GlassCard
                tilt
                glowColor="blue"
                className="group h-full overflow-hidden p-0 flex flex-col justify-between"
              >
                <div className="relative aspect-[4/3] overflow-hidden bg-[#070B16]">
                  <img
                    src={part.image}
                    alt={part.alt}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111B30] via-transparent to-transparent" />
                  <span className="absolute bottom-3 left-3 rounded-lg border border-white/15 bg-[#070B16]/85 px-2.5 py-0.5 text-[10px] font-mono-tech text-[#00D5FF]">
                    {part.sampleCode}
                  </span>
                </div>
                <div className="p-4 space-y-2 flex-1 flex flex-col justify-between">
                  <div>
                    <h3 className="text-base font-bold font-display text-[#F5F7FF]">
                      {part.name}
                    </h3>
                    <p className="text-xs text-[#9AA9C2] mt-0.5">{part.subtitle}</p>
                  </div>
                  <Link
                    to={`/buyer/agent?q=${encodeURIComponent(part.sampleCode)}`}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#00D5FF] hover:underline pt-2"
                  >
                    Request Quote
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              </GlassCard>
            </motion.div>
          ))}
        </div>
      </section>

      {/* SECTION F: HOW IT WORKS */}
      <section id="how-it-works" className="py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 border-t border-white/10">
        <div className="text-center max-w-2xl mx-auto mb-14">
          <span className="text-xs font-mono-tech uppercase tracking-widest text-[#00D5FF]">
            End-to-End Autonomous Workflow
          </span>
          <h2 className="mt-3 text-3xl sm:text-4xl font-bold font-display">
            How PARTBRIDGE AI Works
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
          {steps.map((step, idx) => {
            const Icon = step.icon;
            return (
              <motion.div
                key={step.num}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: idx * 0.08 }}
              >
                <GlassCard className="group overflow-hidden p-0 h-full flex flex-col justify-between">
                  <div>
                    <div className="relative h-36 overflow-hidden bg-[#070B16]">
                      <img
                        src={step.image}
                        alt={step.alt}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111B30] via-[#111B30]/30 to-transparent" />
                      <div className="absolute top-3 left-3 right-3 flex items-center justify-between">
                        <span className="rounded-lg border border-[#00D5FF]/35 bg-[#070B16]/85 px-2 py-0.5 font-mono-tech text-[11px] font-bold text-[#00D5FF]">
                          STEP {step.num}
                        </span>
                        <div className="w-8 h-8 rounded-lg bg-[#070B16]/85 border border-[#397BFF]/40 flex items-center justify-center text-[#397BFF]">
                          <Icon className="w-4 h-4" />
                        </div>
                      </div>
                    </div>
                    <div className="p-4">
                      <h3 className="text-sm font-bold text-[#F5F7FF] leading-snug">{step.title}</h3>
                      <p className="mt-2 text-xs text-[#9AA9C2] leading-relaxed">{step.desc}</p>
                    </div>
                  </div>
                  <div className="mx-4 mb-4 h-1 rounded-full bg-gradient-to-r from-[#397BFF] to-[#00D5FF]/40" />
                </GlassCard>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* SECTION G: SECURITY */}
      <section id="security" className="py-20 bg-[#0C1324]/70 border-y border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-12">
            <div className="max-w-2xl">
              <span className="text-xs font-mono-tech uppercase tracking-widest text-[#22C98A]">
                Security-First Agent Architecture
              </span>
              <h2 className="mt-3 text-3xl sm:text-4xl font-bold font-display">
                Autonomous Doesn&apos;t Mean Uncontrolled.
              </h2>
              <p className="mt-3 text-sm text-[#9AA9C2]">
                Security is built directly into the communication fabric—not bolted on afterward.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                to="/security"
                className="inline-flex items-center gap-2 rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/10 px-4 py-2.5 text-xs font-semibold text-[#22C98A] hover:bg-[#22C98A]/20 transition-colors"
              >
                <ShieldCheck className="w-4 h-4" />
                Open Security Command Center
              </Link>
              <Link
                to="/playground"
                className="inline-flex items-center gap-2 rounded-xl border border-[#00D5FF]/40 bg-[#00D5FF]/10 px-4 py-2.5 text-xs font-semibold text-[#00D5FF] hover:bg-[#00D5FF]/20 transition-colors"
              >
                <Layers className="w-4 h-4" />
                Run Prompt-Injection Demo
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {securityPillars.map((item) => {
              const Icon = item.icon;
              return (
                <GlassCard key={item.title} glowColor="emerald" className="p-6">
                  <div className="w-10 h-10 rounded-xl bg-[#22C98A]/15 border border-[#22C98A]/30 flex items-center justify-center text-[#22C98A] mb-4">
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-bold text-[#F5F7FF] capitalize">{item.title}</h3>
                  <p className="mt-2 text-xs text-[#9AA9C2] leading-relaxed">{item.desc}</p>
                </GlassCard>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECTION H: CALL TO ACTION */}
      <section className="py-24 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
        <GlassCard glowColor="cyan" className="p-10 sm:p-14 relative overflow-hidden">
          <div className="pointer-events-none absolute -top-20 -right-20 w-64 h-64 rounded-full bg-[#397BFF]/20 blur-[90px]" />
          <h2 className="text-3xl sm:text-4xl font-bold font-display text-[#F5F7FF]">
            Ready to Connect Your Supply Chain to AI?
          </h2>
          <p className="mt-3 text-sm sm:text-base text-[#9AA9C2] max-w-xl mx-auto">
            Launch a simulated Buyer or Supplier workspace instantly—no paid API keys required.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-4">
            <Link
              to="/register?role=supplier"
              className="inline-flex items-center gap-2 rounded-xl border border-[#875BFF]/50 bg-[#875BFF]/20 px-6 py-3.5 text-sm font-semibold text-white hover:bg-[#875BFF]/30 transition-all"
            >
              <Factory className="w-4 h-4 text-[#B197FF]" />
              Register as Supplier
            </Link>
            <Link
              to="/buyer"
              className="glow-button inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-6 py-3.5 text-sm font-semibold text-white"
            >
              Find Spare Parts
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </GlassCard>
      </section>

      {/* SECTION I: FOOTER */}
      <footer id="footer" className="border-t border-white/10 bg-[#050811] py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="w-5 h-5 text-[#00D5FF]" />
              <span className="font-display font-bold text-base text-[#F5F7FF]">PARTBRIDGE AI</span>
            </div>
            <p className="mt-2 text-xs text-[#9AA9C2] max-w-md">
              Autonomous Industrial Spare-Parts AI Agent Ecosystem. Frontend prototype with
              simulated demo data and local browser state.
            </p>
          </div>

          <div className="flex flex-wrap gap-6 text-xs text-[#9AA9C2]">
            {[
              {
                label: 'About',
                body: 'PARTBRIDGE AI is a two-sided autonomous agent ecosystem prototype designed for industrial spare-parts procurement and supplier inventory automation.',
              },
              {
                label: 'Platform',
                body: 'Includes Buyer AI Agent search & chat, Supplier AI Agent policy configuration, Inventory CRUD, Quotations/Orders, and Security Gateway simulation.',
              },
              {
                label: 'Security',
                body: 'Demonstrates agent authentication, tenant-isolated inventory boundaries, prompt-injection detection, and human escalation workflows in frontend demo state.',
              },
              {
                label: 'Contact',
                body: 'Demo contact: founders@partbridge-ai.demo • Hackathon Prototype Showcase.',
              },
              {
                label: 'Privacy',
                body: 'All data stays locally in your browser localStorage. No external APIs or real supplier records are transmitted.',
              },
              {
                label: 'Terms',
                body: 'Interactive hackathon demonstration. All prices, stock counts, and orders are simulated demo entities.',
              },
            ].map((item) => (
              <button
                key={item.label}
                onClick={() => setInfoModal({ title: `PARTBRIDGE AI — ${item.label}`, body: item.body })}
                className="hover:text-[#00D5FF] transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </footer>

      <Modal
        isOpen={Boolean(infoModal)}
        onClose={() => setInfoModal(null)}
        title={infoModal?.title || ''}
      >
        <p className="text-sm text-[#9AA9C2] leading-relaxed">{infoModal?.body}</p>
      </Modal>
    </div>
  );
};
