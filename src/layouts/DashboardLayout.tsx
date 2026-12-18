import React, { Suspense, lazy, useState } from 'react';
import { motion } from 'framer-motion';
import { useLocation } from 'react-router-dom';
import { Sidebar } from '../components/Sidebar';
import { TopBar } from '../components/TopBar';
import { UserRole } from '../types';
import { useAuth } from '../context/AuthContext';

const LazyAmbientIndustrialBackground3D = lazy(() =>
  import('../components/three/AmbientIndustrialBackground3D').then((m) => ({
    default: m.AmbientIndustrialBackground3D,
  })),
);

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
  const { profile } = useAuth();
  const location = useLocation();
  // Route protection verifies this profile before the dashboard is rendered.
  // forcedRole remains accepted for backwards compatibility but is never trusted.
  const activeRole: UserRole = profile?.role ?? 'buyer';
  const isBuyerDashboard = location.pathname === '/buyer';

  return (
    <div className="min-h-screen flex bg-[#090D16] text-[#F8FAFC] relative">
      {!isBuyerDashboard && (
        <Suspense fallback={null}>
          <LazyAmbientIndustrialBackground3D variant="workspace" />
        </Suspense>
      )}
      <div className="relative z-10 flex min-w-0 flex-1">
        <Sidebar role={activeRole} mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
        <div className="flex-1 min-w-0 flex flex-col">
          <TopBar onOpenMobileMenu={() => setMobileOpen(true)} title={title} />
          <main className={`flex-1 p-4 sm:p-6 lg:p-8 relative ${isBuyerDashboard ? 'bg-[#090D16]' : 'bg-cyber-grid'}`}>
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className="relative max-w-7xl mx-auto space-y-6"
            >
              {children}
            </motion.div>
          </main>
        </div>
      </div>
    </div>
  );
};
