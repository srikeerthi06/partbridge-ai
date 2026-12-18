import { ReferenceFactoryFrame } from "./components/three/ReferenceFactoryFrame";
import React, { ReactNode, useEffect } from 'react';
import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';

import { AuthProvider, useAuth } from './context/AuthContext';
import { LanguageProvider } from './context/LanguageContext';
import { BuyerLocationProvider } from './context/BuyerLocationContext';
import { ThemeProvider } from './context/ThemeContext';

import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { BuyerDashboard } from './pages/BuyerDashboard';
import { BuyerAgentPage } from './pages/BuyerAgentPage';
import { BuyerVoiceCallingPage } from './pages/BuyerVoiceCallingPage';
import { SupplierDashboard } from './pages/SupplierDashboard';
import { SupplierAgentPage } from './pages/SupplierAgentPage';
import { InventoryPage } from './pages/InventoryPage';
import { EnquiriesPage } from './pages/EnquiriesPage';
import { QuotationsPage } from './pages/QuotationsPage';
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

function AssistantWidgetController(): null {
  const { firebaseUser, profile } = useAuth();
  const location = useLocation();
  const showFloatingAssistant = Boolean(
    firebaseUser &&
    profile?.role === 'buyer' &&
    profile?.status === 'active' &&
    location.pathname === '/buyer/calls',
  );
  const hideFloatingAssistant = !showFloatingAssistant;

  useEffect(() => {
    document.body.dataset.route = location.pathname;
    document.body.classList.toggle('hide-floating-assistant', hideFloatingAssistant);
  }, [hideFloatingAssistant, location.pathname]);

  useEffect(() => {
    const tagInjectedWidgetNodes = () => {
      for (const child of Array.from(document.body.children)) {
        if (!(child instanceof HTMLElement) || child.id === 'root') continue;
        const idAndClass = `${child.id} ${typeof child.className === 'string' ? child.className : ''}`.toLowerCase();
        const hasOmniFrame = Boolean(child.querySelector('iframe[src*="omnidim"]'));
        const isWidgetEl =
          idAndClass.includes('omnidim') ||
          idAndClass.includes('omnidimension') ||
          (child.tagName === 'IFRAME' && (child as HTMLIFrameElement).src.includes('omnidim')) ||
          hasOmniFrame;
        if (isWidgetEl) {
          child.setAttribute('data-partbridge-floating-assistant', 'true');
        }
      }
    };

    tagInjectedWidgetNodes();
    const observer = new MutationObserver(() => tagInjectedWidgetNodes());
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, []);

  return null;
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <LanguageProvider>
          <BuyerLocationProvider>
            <BrowserRouter>
            <AssistantWidgetController />
            <Routes>
            {/* Public Routes */}
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/factory-3d" element={<ReferenceFactoryFrame />} />

            {/* Buyer Routes */}
            <Route
              path="/buyer"
              element={<ProtectedRoute allowedRoles={['buyer']} />}
            >
              <Route index element={<BuyerDashboard />} />
              <Route path="agent" element={<BuyerAgentPage />} />
              <Route path="calls" element={<BuyerVoiceCallingPage />} />
              <Route
                path="enquiries"
                element={<EnquiriesPage role="buyer" view="enquiries" />}
              />
              <Route path="suppliers" element={<Navigate to="/buyer/agent" replace />} />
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
                element={<Navigate to="/supplier/agent" replace />}
              />
            </Route>

            {/* Authenticated Shared Routes */}
            <Route
              element={<ProtectedRoute allowedRoles={['buyer', 'supplier']} />}
            >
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
        </BuyerLocationProvider>
      </LanguageProvider>
    </AuthProvider>
    </ThemeProvider>
  );
}

export const LegacyApp = App;
export default App;
