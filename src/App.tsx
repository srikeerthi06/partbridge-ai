import React, { ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';

import { AppProvider } from './context/AppContext';
import { AuthProvider, useAuth } from './context/AuthContext';

import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { BuyerDashboard } from './pages/BuyerDashboard';
import { BuyerAgentPage } from './pages/BuyerAgentPage';
import { SupplierDashboard } from './pages/SupplierDashboard';
import { SupplierAgentPage } from './pages/SupplierAgentPage';
import { InventoryPage } from './pages/InventoryPage';
import { EnquiriesPage } from './pages/EnquiriesPage';
import { QuotationsPage } from './pages/QuotationsPage';
import { SecurityDashboard } from './pages/SecurityDashboard';
import { AgentPlayground } from './pages/AgentPlayground';
import { SettingsPage } from './pages/SettingsPage';

type AppRole = 'buyer' | 'supplier';

interface ProtectedRouteProps {
  allowedRoles?: AppRole[];
  children?: ReactNode;
}

function ProtectedRoute({
  allowedRoles,
  children,
}: ProtectedRouteProps) {
  const { firebaseUser, profile, loading, error } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p>Verifying your secure session...</p>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location }}
      />
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6">
        <h2 className="text-xl font-semibold">
          Account access unavailable
        </h2>
        <p className="text-center">
          {error || 'Your account profile could not be verified.'}
        </p>
        <button
          onClick={() => window.location.reload()}
          className="rounded-lg px-5 py-2 bg-blue-600 text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  if (profile.status !== 'active') {
    return <Navigate to="/login" replace />;
  }

  if (
    allowedRoles &&
    !allowedRoles.includes(profile.role as AppRole)
  ) {
    const correctDashboard =
      profile.role === 'buyer' ? '/buyer' : '/supplier';

    return <Navigate to={correctDashboard} replace />;
  }

  return children ? <>{children}</> : <Outlet />;
}

export function App() {
  return (
    <AppProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Public Routes */}
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />

            {/* Buyer Routes */}
            <Route
              path="/buyer"
              element={<ProtectedRoute allowedRoles={['buyer']} />}
            >
              <Route index element={<BuyerDashboard />} />
              <Route path="agent" element={<BuyerAgentPage />} />
              <Route
                path="enquiries"
                element={<EnquiriesPage role="buyer" view="enquiries" />}
              />
              <Route
                path="suppliers"
                element={<EnquiriesPage role="buyer" view="network" />}
              />
              <Route
                path="network"
                element={<Navigate to="/buyer/suppliers" replace />}
              />
              <Route
                path="quotations"
                element={
                  <QuotationsPage
                    key="buyer-quotations"
                    role="buyer"
                    defaultTab="quotations"
                  />
                }
              />
              <Route
                path="orders"
                element={
                  <QuotationsPage
                    key="buyer-orders"
                    role="buyer"
                    defaultTab="orders"
                  />
                }
              />
              <Route
                path="activity"
                element={<Navigate to="/buyer" replace />}
              />
            </Route>

            {/* Supplier Routes */}
            <Route
              path="/supplier"
              element={<ProtectedRoute allowedRoles={['supplier']} />}
            >
              <Route index element={<SupplierDashboard />} />
              <Route path="agent" element={<SupplierAgentPage />} />
              <Route path="inventory" element={<InventoryPage />} />
              <Route path="catalogue" element={<InventoryPage />} />
              <Route
                path="enquiries"
                element={<EnquiriesPage role="supplier" view="enquiries" />}
              />
              <Route
                path="quotations"
                element={
                  <QuotationsPage role="supplier" defaultTab="quotations" />
                }
              />
              <Route
                path="orders"
                element={
                  <QuotationsPage role="supplier" defaultTab="orders" />
                }
              />
              <Route
                path="conversations"
                element={
                  <EnquiriesPage role="supplier" view="conversations" />
                }
              />
            </Route>

            {/* Authenticated Shared Routes */}
            <Route
              element={<ProtectedRoute allowedRoles={['buyer', 'supplier']} />}
            >
              <Route path="/playground" element={<AgentPlayground />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>

            {/* Admin access will be implemented separately. */}
            <Route
              path="/security"
              element={<Navigate to="/" replace />}
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </AppProvider>
  );
}

export default App;
