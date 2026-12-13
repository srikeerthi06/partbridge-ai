import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Sidebar } from '../components/Sidebar';
import { TopBar } from '../components/TopBar';
import { UserRole } from '../types';
import { useApp } from '../context/AppContext';

interface DashboardLayoutProps {
  children: React.ReactNode;
  forcedRole?: UserRole;
  title?: string;
}

export const DashboardLayout: React.FC<DashboardLayoutProps> = ({
  children,
  forcedRole,
  title,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user } = useApp();
  const activeRole: UserRole = forcedRole ?? user?.role ?? 'buyer';

  return (
    <div className="min-h-screen flex bg-[#070B16] text-[#F5F7FF]">
      <Sidebar role={activeRole} mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar onOpenMobileMenu={() => setMobileOpen(true)} title={title} />
        <main className="flex-1 p-4 sm:p-6 lg:p-8 bg-cyber-grid">
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
            className="max-w-7xl mx-auto space-y-6"
          >
            {children}
          </motion.div>
        </main>
      </div>
    </div>
  );
};
