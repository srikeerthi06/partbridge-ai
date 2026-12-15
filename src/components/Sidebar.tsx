import React from 'react';
import { NavLink, Link } from 'react-router-dom';
import {
  LayoutDashboard,
  ClipboardList,
  FileText,
  ShoppingBag,
  Settings,
  Bot,
  Package,
  BookOpen,
  Inbox,
  MessageSquare,
  Cpu,
  X,
} from 'lucide-react';
import { UserRole } from '../types';

interface SidebarProps {
  role: UserRole;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ role, mobileOpen, onCloseMobile }) => {
  const buyerLinks = [
    { to: '/buyer', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/buyer/enquiries', label: 'My Enquiries', icon: ClipboardList },
    { to: '/buyer/quotations', label: 'Quotations', icon: FileText },
    { to: '/buyer/orders', label: 'Orders', icon: ShoppingBag },
  ];

  const supplierLinks = [
    { to: '/supplier', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/supplier/agent', label: 'My AI Agent', icon: Bot },
    { to: '/supplier/inventory', label: 'Inventory', icon: Package },
    { to: '/supplier/catalogue', label: 'Product Catalogue', icon: BookOpen },
    { to: '/supplier/enquiries', label: 'Incoming Enquiries', icon: Inbox },
    { to: '/supplier/quotations', label: 'Quotations', icon: FileText },
    { to: '/supplier/orders', label: 'Orders', icon: ShoppingBag },
    { to: '/supplier/conversations', label: 'Agent Conversations', icon: MessageSquare },
    { to: '/settings', label: 'Settings', icon: Settings },
  ];

  const links = role === 'buyer' ? buyerLinks : supplierLinks;

  const content = (
    <div className="flex h-full flex-col bg-[#090F1E] border-r border-white/10 w-64">
      <div className="h-16 px-5 flex items-center justify-between border-b border-white/10">
        <Link to="/" className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#397BFF] to-[#00D5FF] flex items-center justify-center shadow-[0_0_16px_rgba(0,213,255,0.4)]">
            <Cpu className="w-4 h-4 text-white" />
          </div>
          <span className="font-display font-bold text-base tracking-tight text-[#F5F7FF]">
            PARTBRIDGE <span className="text-[#00D5FF]">AI</span>
          </span>
        </Link>
        <button
          onClick={onCloseMobile}
          aria-label="Close sidebar"
          className="lg:hidden rounded-lg p-1.5 text-[#9AA9C2] hover:bg-white/10"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 pt-4 pb-2">
        <div className="rounded-xl border border-[#397BFF]/25 bg-[#111B30]/75 p-3">
          <div className="text-[11px] font-mono-tech text-[#9AA9C2]">AUTHENTICATED WORKSPACE</div>
          <div className="mt-1 text-xs font-semibold uppercase tracking-wide text-[#00D5FF]">{role}</div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        {links.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onCloseMobile}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all ${
                  isActive
                    ? 'bg-gradient-to-r from-[#397BFF]/20 to-[#00D5FF]/10 text-[#F5F7FF] border border-[#397BFF]/40 shadow-[0_0_16px_rgba(57,123,255,0.12)]'
                    : 'text-[#9AA9C2] hover:bg-white/5 hover:text-[#F5F7FF] border border-transparent'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0 text-[#00D5FF]" />
              <span className="truncate">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{content}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
};
