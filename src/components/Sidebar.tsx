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
  PhoneCall,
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
    { to: '/buyer/agent', label: 'Ask Buyer AI', icon: Bot, end: true },
    { to: '/buyer/enquiries', label: 'My Enquiries', icon: ClipboardList },
    { to: '/buyer/orders', label: 'Orders', icon: ShoppingBag },
    { to: '/buyer/quotations', label: 'Quotations', icon: FileText },
    { to: '/buyer/calls', label: 'Call & Test Call', icon: PhoneCall },
    { to: '/settings', label: 'Settings', icon: Settings },
  ];

  const supplierLinks = [
    { to: '/supplier', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/supplier/agent', label: 'My AI Agent', icon: Bot },
    { to: '/supplier/inventory', label: 'Inventory', icon: Package },
    { to: '/supplier/catalogue', label: 'Product Catalogue', icon: BookOpen },
    { to: '/supplier/enquiries', label: 'Incoming Enquiries', icon: Inbox },
    { to: '/supplier/quotations', label: 'Quotations', icon: FileText },
    { to: '/supplier/orders', label: 'Orders', icon: ShoppingBag },
    { to: '/settings', label: 'Settings', icon: Settings },
  ];

  const links = role === 'buyer' ? buyerLinks : supplierLinks;

  const content = (
    <div className="flex h-full flex-col bg-[#090D16] border-r border-white/[0.08] w-64">
      <div className="h-16 px-5 flex items-center justify-between border-b border-white/[0.08]">
        <Link to="/" className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#2563EB] flex items-center justify-center">
            <Cpu className="w-4 h-4 text-[#F8FAFC]" />
          </div>
          <span className="font-display font-bold text-base tracking-tight text-[#F8FAFC]">
            PARTBRIDGE <span className="text-[#38BDF8]">AI</span>
          </span>
        </Link>
        <button
          onClick={onCloseMobile}
          aria-label="Close sidebar"
          className="lg:hidden rounded-lg p-1.5 text-[#94A3B8] hover:bg-white/10"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 pt-4 pb-2">
        <div className="rounded-lg border border-white/[0.08] bg-[#111827] p-3">
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">Authenticated Workspace</div>
          <div className="mt-1 text-xs font-semibold uppercase tracking-wide text-[#38BDF8]">{role}</div>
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
                `flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-[#2563EB]/15 text-[#F8FAFC] border border-[#2563EB]/40'
                    : 'text-[#94A3B8] hover:bg-[#111827] hover:text-[#F8FAFC] border border-transparent'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0 text-[#94A3B8]" />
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
