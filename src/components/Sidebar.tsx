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
import { useLanguage } from '../context/LanguageContext';

interface SidebarProps {
  role: UserRole;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ role, mobileOpen, onCloseMobile }) => {
  const { t } = useLanguage();
  const buyerLinks = [
    { to: '/buyer', label: t('sidebar.overview', 'Overview'), icon: LayoutDashboard, end: true },
    { to: '/buyer/agent', label: t('sidebar.askBuyerAi', 'Ask Buyer AI'), icon: Bot, end: true },
    { to: '/buyer/enquiries', label: t('sidebar.myEnquiries', 'My Enquiries'), icon: ClipboardList },
    { to: '/buyer/orders', label: t('sidebar.orders', 'Orders'), icon: ShoppingBag },
    { to: '/buyer/quotations', label: t('sidebar.quotations', 'Quotations'), icon: FileText },
    { to: '/buyer/calls', label: t('sidebar.calls', 'Call & Test Call'), icon: PhoneCall },
    { to: '/settings', label: t('sidebar.settings', 'Settings'), icon: Settings },
  ];

  const supplierLinks = [
    { to: '/supplier', label: t('sidebar.overview', 'Overview'), icon: LayoutDashboard, end: true },
    { to: '/supplier/agent', label: t('sidebar.myAiAgent', 'My AI Agent'), icon: Bot },
    { to: '/supplier/inventory', label: t('sidebar.inventory', 'Inventory'), icon: Package },
    { to: '/supplier/catalogue', label: t('sidebar.catalogue', 'Product Catalogue'), icon: BookOpen },
    { to: '/supplier/enquiries', label: t('sidebar.incomingEnquiries', 'Incoming Enquiries'), icon: Inbox },
    { to: '/supplier/quotations', label: t('sidebar.quotations', 'Quotations'), icon: FileText },
    { to: '/supplier/orders', label: t('sidebar.orders', 'Orders'), icon: ShoppingBag },
    { to: '/settings', label: t('sidebar.settings', 'Settings'), icon: Settings },
  ];

  const links = role === 'buyer' ? buyerLinks : supplierLinks;

  const isBuyer = role === 'buyer';

  const content = (
    <div className="flex h-full flex-col glass-sidebar w-64">
      <div className="h-16 px-5 flex items-center justify-between border-b border-white/[0.08]">
        <Link to="/" className="flex items-center gap-2.5">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shadow-sm ${
              isBuyer ? 'bg-[#F97316] text-white' : 'bg-[#06B6D4] text-slate-950'
            }`}
          >
            <Cpu className="w-4 h-4" />
          </div>
          <span className="font-display font-extrabold text-base tracking-tight text-white">
            PARTBRIDGE <span className={isBuyer ? 'text-[#F97316]' : 'text-[#06B6D4]'}>AI</span>
          </span>
        </Link>
        <button
          onClick={onCloseMobile}
          aria-label="Close sidebar"
          className="lg:hidden rounded-lg p-1.5 text-slate-400 hover:bg-white/10"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 pt-4 pb-2">
        <div className="rounded-xl border border-white/[0.09] bg-[#080C16]/55 p-3">
          <div className="text-[10px] font-mono-tech font-semibold uppercase tracking-[0.08em] text-slate-400">
            {t('nav.authenticatedWorkspace', 'Authenticated Workspace')}
          </div>
          <div
            className={`mt-1 text-xs font-mono-tech font-bold uppercase tracking-wide ${
              isBuyer ? 'text-[#F97316]' : 'text-[#06B6D4]'
            }`}
          >
            {role === 'supplier' ? t('nav.roleSupplier', 'Supplier') : t('nav.roleBuyer', 'Buyer')}
          </div>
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
                    ? isBuyer
                      ? 'bg-[#F97316]/18 text-[#F97316] border border-[#F97316]/40'
                      : 'bg-[#06B6D4]/18 text-[#06B6D4] border border-[#06B6D4]/40'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white border border-transparent'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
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
