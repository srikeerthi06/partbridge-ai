import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Menu, Search, LogOut, Settings, ChevronDown } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface TopBarProps { onOpenMobileMenu: () => void; title?: string; }

export const TopBar: React.FC<TopBarProps> = ({ onOpenMobileMenu, title }) => {
  const { profile, logout } = useAuth();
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
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-white/10 bg-[#070B16]/85 px-4 backdrop-blur-xl sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <button onClick={onOpenMobileMenu} aria-label="Open sidebar" className="rounded-xl border border-white/10 bg-white/5 p-2 text-[#F5F7FF] lg:hidden"><Menu className="h-5 w-5"/></button>
        {title && <h1 className="hidden truncate text-sm font-semibold text-[#F5F7FF] md:block">{title}</h1>}
        <form onSubmit={handleSearchSubmit} className="relative w-44 sm:w-64 md:w-80"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9AA9C2]"/><input value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} placeholder="Search part number…" aria-label="Search part number" className="w-full rounded-xl border border-white/10 bg-[#0C1324] py-2 pl-9 pr-3 text-xs text-[#F5F7FF] outline-none focus:border-[#00D5FF]"/></form>
      </div>
      <div className="relative">
        <button onClick={()=>setProfileOpen(v=>!v)} className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0C1324] px-2.5 py-1.5"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#397BFF] to-[#875BFF] text-xs font-bold text-white">{profile?.name?.charAt(0)||'U'}</span><span className="hidden text-left md:block"><span className="block text-xs font-semibold text-[#F5F7FF]">{profile?.name||'Account'}</span><span className="block text-[10px] capitalize text-[#9AA9C2]">{profile?.role||'account'}</span></span><ChevronDown className="h-3.5 w-3.5 text-[#9AA9C2]"/></button>
        {profileOpen && <div className="absolute right-0 z-50 mt-2 w-56 rounded-2xl border border-white/10 bg-[#0C1324] p-2 shadow-2xl"><div className="mb-1 border-b border-white/10 px-3 py-2"><p className="truncate text-xs font-semibold text-[#F5F7FF]">{profile?.companyName||'Workspace'}</p><p className="truncate text-[11px] text-[#9AA9C2]">{profile?.email||''}</p></div><button onClick={()=>{setProfileOpen(false);navigate('/settings')}} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs text-[#9AA9C2] hover:bg-white/5 hover:text-white"><Settings className="h-3.5 w-3.5"/>Account Settings</button><button onClick={()=>void handleLogout()} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs text-[#FF5368] hover:bg-[#FF5368]/10"><LogOut className="h-3.5 w-3.5"/>Sign Out</button></div>}
      </div>
    </header>
  );
};
