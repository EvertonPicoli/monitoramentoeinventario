import { Navigate, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { useAuth } from '@/contexts/AuthContext';
import { AppLayout } from '@/components/layout/AppLayout';
import { LoginPage } from '@/pages/LoginPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { DevicesPage } from '@/pages/DevicesPage';
import { DeviceDetailPage } from '@/pages/DeviceDetailPage';
import { RemoteAccessPage } from '@/pages/RemoteAccessPage';
import { MonitoringPage } from '@/pages/MonitoringPage';
import { SensorsPage } from '@/pages/SensorsPage';
import { ProcessesPage } from '@/pages/ProcessesPage';
import { AlertsPage } from '@/pages/AlertsPage';
import { TicketsPage } from '@/pages/TicketsPage';
import { EventsPage } from '@/pages/EventsPage';
import { DiagnosticsPage } from '@/pages/DiagnosticsPage';
import { AiKnowledgePage } from '@/pages/AiKnowledgePage';
import { CompaniesPage } from '@/pages/CompaniesPage';
import { InventoryPage } from '@/pages/InventoryPage';
import { ChangesPage } from '@/pages/ChangesPage';
import { SoftwarePage } from '@/pages/SoftwarePage';
import { MaintenancesPage } from '@/pages/MaintenancesPage';
import { WarrantiesPage } from '@/pages/WarrantiesPage';
import { ServicesPage } from '@/pages/ServicesPage';
import { BackupsPage } from '@/pages/BackupsPage';
import { ReportsPage } from '@/pages/ReportsPage';
import { AgentsPage } from '@/pages/AgentsPage';
import { UsersPage } from '@/pages/UsersPage';
import { AuditPage } from '@/pages/AuditPage';
import { SettingsPage } from '@/pages/SettingsPage';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

export function App() {
  const { isAuthenticated, isClientPortal } = useAuth();

  return (
    <MotionConfig reducedMotion="user">
        <Routes>
      <Route
        path="/login"
        element={isAuthenticated ? <Navigate to={isClientPortal ? '/devices' : '/'} replace /> : <LoginPage />}
      />

      <Route
        path="/devices/:id/remote"
        element={
          <ProtectedRoute>
            <RemoteAccessPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        {/* Monitoramento */}
        <Route index element={isClientPortal ? <Navigate to="/devices" replace /> : <DashboardPage />} />
        <Route path="devices" element={<DevicesPage />} />
        <Route path="devices/:id" element={<DeviceDetailPage />} />
        <Route path="monitoring" element={<MonitoringPage />} />
        <Route path="sensors" element={<SensorsPage />} />
        <Route path="processes" element={isClientPortal ? <Navigate to="/devices" replace /> : <ProcessesPage />} />
        <Route path="alerts" element={isClientPortal ? <Navigate to="/devices" replace /> : <AlertsPage />} />
        <Route path="tickets" element={isClientPortal ? <Navigate to="/devices" replace /> : <TicketsPage />} />
        <Route path="events" element={<EventsPage />} />
        <Route path="diagnostics" element={<DiagnosticsPage />} />
        <Route path="ai-knowledge" element={<AiKnowledgePage />} />

        {/* Patrimônio & Inventário */}
        <Route path="companies" element={<CompaniesPage />} />
        <Route path="sites" element={<Navigate to="/companies" replace />} />
        <Route path="inventory" element={<InventoryPage />} />
        <Route path="changes" element={<ChangesPage />} />
        <Route path="software" element={<SoftwarePage />} />
        <Route path="maintenances" element={<MaintenancesPage />} />
        <Route path="warranties" element={<WarrantiesPage />} />

        {/* Operações */}
        <Route path="rmm" element={<Navigate to="/devices" replace />} />
        <Route path="services" element={<ServicesPage />} />
        <Route path="backups" element={<BackupsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="agents" element={<AgentsPage />} />

        {/* Administração */}
        <Route path="users" element={<UsersPage />} />
        <Route path="audit" element={<AuditPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
    </MotionConfig>
  );
}
