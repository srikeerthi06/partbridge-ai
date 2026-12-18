import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, Search, LogOut, Settings, ChevronDown, Globe } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { AppLanguage, LANGUAGE_OPTIONS } from '../utils/languages';

interface TopBarProps { onOpenMobileMenu: () => void; title?: string; }

export const TopBar: React.FC<TopBarProps> = ({ onOpenMobileMenu, title }) => {
  const { profile, logout } = useAuth();
  const { language, savingLanguage, setLanguage } = useLanguage();
  const [searchTerm, setSearchTerm] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);
  const navigate = useNavigate();
  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const term = searchTerm.trim();
    if (!term) return;
    navigate(profile?.role === 'supplier' ? `/supplier/inventory?q=${encodeURIComponent(term)}` : `/buyer/agent?q=${encodeURIComponent(term)}`);
  };
  const handleLogout = async () => {
    setProfileOpen(false);
    try { await logout(); navigate('/login', { replace: true }); } catch { /* Keep the current screen if sign-out fails. */ }
  };
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-white/[0.08] bg-[#090D16]/95 px-4 backdrop-blur-md sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <button onClick={onOpenMobileMenu} aria-label="Open sidebar" className="rounded-lg border border-white/[0.08] bg-[#111827] p-2 text-[#F8FAFC] lg:hidden"><Menu className="h-5 w-5"/></button>
        {title && <h1 className="hidden truncate text-sm font-semibold text-[#F8FAFC] md:block">{title}</h1>}
        <form onSubmit={handleSearchSubmit} className="relative w-44 sm:w-64 md:w-80"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]"/><input value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} placeholder="Search part number…" aria-label="Search part number" className="input-slate w-full py-2 pl-9 pr-3 text-xs"/></form>
      </div>
      <div className="flex items-center gap-2 sm:gap-3">
        <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#111827] px-2.5 py-1.5" title="Select preferred language">
          <Globe className="h-3.5 w-3.5 text-[#94A3B8]" />
          <select
            aria-label="Application language"
            value={language}
            disabled={savingLanguage}
            onChange={(e) => void setLanguage(e.target.value as AppLanguage)}
            className="bg-transparent text-xs font-medium text-[#F8FAFC] outline-none cursor-pointer"
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.code} value={opt.code} className="bg-[#111827] text-[#F8FAFC]">
                {opt.nativeLabel}{opt.isPrimary ? ' ★' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="relative">
          <button onClick={()=>setProfileOpen(v=>!v)} className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#111827] px-2.5 py-1.5"><span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#2563EB] text-xs font-bold text-[#F8FAFC]">{profile?.name?.charAt(0)||'U'}</span><span className="hidden text-left md:block"><span className="block text-xs font-semibold text-[#F8FAFC]">{profile?.name||'Account'}</span><span className="block text-[10px] capitalize text-[#94A3B8]">{profile?.role||'account'}</span></span><ChevronDown className="h-3.5 w-3.5 text-[#94A3B8]"/></button>
          {profileOpen && <div className="absolute right-0 z-50 mt-2 w-56 rounded-xl border border-white/[0.08] bg-[#111827] p-2 shadow-xl"><div className="mb-1 border-b border-white/[0.08] px-3 py-2"><p className="truncate text-xs font-semibold text-[#F8FAFC]">{profile?.companyName||'Workspace'}</p><p className="truncate text-[11px] text-[#94A3B8]">{profile?.email||''}</p></div><button onClick={()=>{setProfileOpen(false);navigate('/settings')}} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-[#94A3B8] hover:bg-white/5 hover:text-[#F8FAFC]"><Settings className="h-3.5 w-3.5"/>Account Settings</button><button onClick={()=>void handleLogout()} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-[#FF5368] hover:bg-[#FF5368]/10"><LogOut className="h-3.5 w-3.5"/>Sign Out</button></div>}
        </div>
      </div>
    </header>
  );
};
