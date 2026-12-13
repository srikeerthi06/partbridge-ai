import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Menu, Search, LogOut, User, Settings, ChevronDown } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { NotificationPanel } from './NotificationPanel';

interface TopBarProps {
  onOpenMobileMenu: () => void;
  title?: string;
}

export const TopBar: React.FC<TopBarProps> = ({ onOpenMobileMenu, title }) => {
  const { user, notifications, markAllNotificationsRead, logout } = useApp();
  const [searchTerm, setSearchTerm] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const navigate = useNavigate();

  const unreadCount = notifications.filter((n) => !n.read).length;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchTerm.trim()) return;
    if (user?.role === 'supplier') {
      navigate(`/supplier/inventory?q=${encodeURIComponent(searchTerm.trim())}`);
    } else {
      navigate(`/buyer/agent?q=${encodeURIComponent(searchTerm.trim())}`);
    }
  };

  return (
    <header className="sticky top-0 z-30 h-16 border-b border-white/10 bg-[#070B16]/85 backdrop-blur-xl px-4 sm:px-6 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onOpenMobileMenu}
          aria-label="Open sidebar"
          className="lg:hidden rounded-xl border border-white/10 bg-white/5 p-2 text-[#F5F7FF]"
        >
          <Menu className="w-5 h-5" />
        </button>
        {title && (
          <h1 className="hidden md:block text-sm font-semibold text-[#F5F7FF] truncate">{title}</h1>
        )}
        <form onSubmit={handleSearchSubmit} className="relative w-48 sm:w-72 md:w-80">
          <Search className="w-4 h-4 text-[#9AA9C2] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search part number, SKF-6205..."
            aria-label="Global part search"
            className="w-full rounded-xl border border-white/10 bg-[#0C1324] pl-9 pr-3 py-2 text-xs text-[#F5F7FF] placeholder-[#9AA9C2]/70 focus:border-[#00D5FF] focus:outline-none"
          />
        </form>
      </div>

      <div className="flex items-center gap-3">
        {/* AI Connection Status Pill */}
        <div className="hidden sm:inline-flex items-center gap-2 rounded-full border border-[#22C98A]/35 bg-[#22C98A]/10 px-3 py-1 text-[11px] font-mono-tech text-[#22C98A]">
          <span className="h-2 w-2 rounded-full bg-[#22C98A] animate-pulse" />
          <span>AI MESH: DEMO ONLINE</span>
        </div>

        {/* Notifications */}
        <div className="relative">
          <button
            onClick={() => {
              setNotifOpen(!notifOpen);
              setProfileOpen(false);
            }}
            aria-label="Toggle notifications"
            className="relative rounded-xl border border-white/10 bg-[#0C1324] p-2 text-[#9AA9C2] hover:text-white hover:border-[#397BFF]/40 transition-colors"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-[#397BFF] text-[10px] font-bold text-white flex items-center justify-center">
                {unreadCount}
              </span>
            )}
          </button>
          <NotificationPanel
            isOpen={notifOpen}
            notifications={notifications}
            onMarkAllRead={markAllNotificationsRead}
            onClose={() => setNotifOpen(false)}
          />
        </div>

        {/* Profile Menu */}
        <div className="relative">
          <button
            onClick={() => {
              setProfileOpen(!profileOpen);
              setNotifOpen(false);
            }}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0C1324] px-2.5 py-1.5 hover:border-[#397BFF]/40 transition-colors"
          >
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#397BFF] to-[#875BFF] flex items-center justify-center text-xs font-bold text-white">
              {user?.name?.charAt(0) || 'D'}
            </div>
            <div className="hidden md:block text-left">
              <p className="text-xs font-semibold text-[#F5F7FF] leading-tight">
                {user?.name || 'Demo Operator'}
              </p>
              <p className="text-[10px] text-[#9AA9C2] capitalize">{user?.role || 'buyer'} (Demo)</p>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-[#9AA9C2]" />
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-56 rounded-2xl border border-white/10 bg-[#0C1324] p-2 shadow-2xl z-50">
              <div className="px-3 py-2 border-b border-white/10 mb-1">
                <p className="text-xs font-semibold text-[#F5F7FF] truncate">
                  {user?.companyName || 'Demo Workspace'}
                </p>
                <p className="text-[11px] text-[#9AA9C2] truncate">
                  {user?.email || 'demo@partbridge.ai'}
                </p>
              </div>
              <button
                onClick={() => {
                  setProfileOpen(false);
                  navigate('/settings');
                }}
                className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-[#9AA9C2] hover:bg-white/5 hover:text-white"
              >
                <Settings className="w-3.5 h-3.5" />
                Account & Demo Settings
              </button>
              <button
                onClick={() => {
                  setProfileOpen(false);
                  navigate('/login');
                }}
                className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-[#9AA9C2] hover:bg-white/5 hover:text-white"
              >
                <User className="w-3.5 h-3.5" />
                Switch Demo Account
              </button>
              <button
                onClick={() => {
                  setProfileOpen(false);
                  logout();
                  navigate('/');
                }}
                className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-[#FF5368] hover:bg-[#FF5368]/10"
              >
                <LogOut className="w-3.5 h-3.5" />
                Exit Demo Console
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
