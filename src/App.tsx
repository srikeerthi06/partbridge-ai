import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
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

export function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />

          {/* Buyer Routes */}
          <Route path="/buyer" element={<BuyerDashboard />} />
          <Route path="/buyer/agent" element={<BuyerAgentPage />} />
          <Route path="/buyer/enquiries" element={<EnquiriesPage role="buyer" view="enquiries" />} />
          <Route path="/buyer/network" element={<EnquiriesPage role="buyer" view="network" />} />
          <Route path="/buyer/quotations" element={<QuotationsPage role="buyer" defaultTab="quotations" />} />
          <Route path="/buyer/orders" element={<QuotationsPage role="buyer" defaultTab="orders" />} />
          <Route path="/buyer/activity" element={<EnquiriesPage role="buyer" view="activity" />} />

          {/* Supplier Routes */}
          <Route path="/supplier" element={<SupplierDashboard />} />
          <Route path="/supplier/agent" element={<SupplierAgentPage />} />
          <Route path="/supplier/inventory" element={<InventoryPage />} />
          <Route path="/supplier/catalogue" element={<InventoryPage />} />
          <Route path="/supplier/enquiries" element={<EnquiriesPage role="supplier" view="enquiries" />} />
          <Route path="/supplier/quotations" element={<QuotationsPage role="supplier" defaultTab="quotations" />} />
          <Route path="/supplier/orders" element={<QuotationsPage role="supplier" defaultTab="orders" />} />
          <Route
            path="/supplier/conversations"
            element={<EnquiriesPage role="supplier" view="conversations" />}
          />

          {/* Shared Command Centers */}
          <Route path="/security" element={<SecurityDashboard />} />
          <Route path="/playground" element={<AgentPlayground />} />
          <Route path="/settings" element={<SettingsPage />} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AppProvider>
  );
}

export default App;
