import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bot, Boxes, Factory, LockKeyhole, SearchCheck, ShieldCheck } from 'lucide-react';
import { Navbar } from '../components/Navbar';

export const LandingPage: React.FC = () => (
  <div className="min-h-screen bg-[#070B16] text-[#F5F7FF]">
    <Navbar />
    <main>
      <section id="hero" className="relative overflow-hidden px-5 pt-36 pb-24 sm:px-8">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_70%_20%,rgba(0,213,255,.14),transparent_45%),radial-gradient(ellipse_at_15%_70%,rgba(57,123,255,.13),transparent_45%)]" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[1.1fr_.9fr]">
          <div className="space-y-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-xs font-semibold tracking-wide text-cyan-200"><Factory className="h-4 w-4"/> INDUSTRIAL SPARE-PARTS PROCUREMENT</div>
            <h1 className="max-w-3xl text-4xl font-black leading-tight sm:text-6xl">Find the right <span className="text-cyan-300">industrial spare parts</span> with a secure AI-assisted workflow.</h1>
            <p className="max-w-2xl text-base leading-8 text-slate-300">PARTBRIDGE AI connects buyer requirements with supplier-managed catalogues, enquiries and quotations. Business information is shown from authenticated backend records; empty workspaces remain empty until real records are created.</p>
            <div className="flex flex-wrap gap-3"><Link to="/register" className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 px-6 py-3 font-semibold text-white">Create account <ArrowRight className="h-4 w-4"/></Link><Link to="/login" className="rounded-xl border border-white/15 px-6 py-3 font-semibold text-white">Sign in</Link></div>
            <p className="text-xs text-slate-500">AI services and supplier discovery require the corresponding backend services and supplier records to be configured.</p>
          </div>
          <div className="relative mx-auto grid w-full max-w-lg grid-cols-2 gap-4">
            {[{icon:SearchCheck,title:'Buyer requirements',desc:'Model, part number, description and optional image'},{icon:Boxes,title:'Supplier inventory',desc:'Supplier-owned stock and catalogue records'},{icon:Bot,title:'AI assistance',desc:'Authenticated agent requests with role checks'},{icon:LockKeyhole,title:'Tenant boundaries',desc:'Server-authorized access to private records'}].map(({icon:Icon,title,desc})=><div key={title} className="rounded-2xl border border-white/10 bg-[#101a2e]/90 p-5 shadow-xl"><div className="mb-4 inline-flex rounded-xl bg-cyan-400/10 p-3 text-cyan-300"><Icon className="h-6 w-6"/></div><h2 className="mb-2 text-sm font-bold">{title}</h2><p className="text-xs leading-6 text-slate-400">{desc}</p></div>)}
          </div>
        </div>
      </section>
      <section id="how-it-works" className="border-y border-white/10 bg-[#0b1221] px-5 py-20 sm:px-8"><div className="mx-auto max-w-6xl"><h2 className="text-3xl font-bold">A clear procurement workflow</h2><p className="mt-3 max-w-2xl text-sm leading-7 text-slate-400">Create a requirement, search the available catalogue, send quotation requests to selected suppliers, and review the responses that are actually submitted.</p><div className="mt-10 grid gap-5 md:grid-cols-3">{[{n:'01',t:'Describe the requirement',d:'Provide the machine model, part number, quantity and relevant specifications.'},{n:'02',t:'Search and enquire',d:'Review catalogue matches returned by the backend and explicitly submit quotation requests.'},{n:'03',t:'Review and decide',d:'Compare genuine supplier quotations. Buyer confirmation and supplier order acceptance remain separate actions.'}].map(x=><article key={x.n} className="rounded-2xl border border-white/10 bg-[#101a2e] p-6"><span className="font-mono text-sm text-cyan-300">{x.n}</span><h3 className="mt-4 text-lg font-semibold">{x.t}</h3><p className="mt-2 text-sm leading-7 text-slate-400">{x.d}</p></article>)}</div></div></section>
      <section id="security" className="px-5 py-20 sm:px-8"><div className="mx-auto flex max-w-6xl flex-col gap-6 rounded-3xl border border-emerald-400/20 bg-emerald-400/5 p-8 md:flex-row md:items-center md:justify-between"><div className="flex gap-4"><ShieldCheck className="h-9 w-9 shrink-0 text-emerald-300"/><div><h2 className="text-xl font-bold">Security-first architecture</h2><p className="mt-2 max-w-3xl text-sm leading-7 text-slate-300">Firebase Authentication identifies the user. Backend authorization checks the role and tenant before protected marketplace operations. Do not treat a UI badge or AI response as proof of authorization.</p></div></div><Link to="/register" className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-white/15 px-5 py-3 text-sm font-semibold">Get started <ArrowRight className="h-4 w-4"/></Link></div></section>
    </main>
    <footer id="footer" className="border-t border-white/10 px-5 py-8 text-center text-xs text-slate-500">PARTBRIDGE AI · Industrial spare-parts discovery and procurement</footer>
  </div>
);
