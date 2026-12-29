import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

import { HomePage } from '../features/home/HomePage';
import { PlansPage } from '../features/plans/PlansPage';
import { QuickSetupPage } from '../features/quick-setup/QuickSetupPage';
import { HistoryDetailPage } from '../features/workout-history/HistoryDetailPage';
import { HistoryPage } from '../features/workout-history/HistoryPage';
import { WorkoutBuilderPage } from '../features/workout-editor/WorkoutBuilderPage';
import { WorkoutPlayerPage } from '../features/workout-player/WorkoutPlayerPage';
import { WorkoutSummaryPage } from '../features/workout-summary/WorkoutSummaryPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { AppServicesProvider } from './providers/AppServicesContext';
import { useAppServices, useStoreSnapshot } from './providers/appServicesHooks';
import type { AppServices } from './services/AppServices';
import { PwaUpdateBanner } from './components/PwaUpdateBanner';
import { ToastViewport } from './components/ToastViewport';

function AppRoutes() {
  const services = useAppServices();
  const settings = useStoreSnapshot(services.settings);

  useEffect(() => {
    document.documentElement.dataset.motion = settings.ui.motion;
  }, [settings.ui.motion]);

  return (
    <div className="app-root" data-motion={settings.ui.motion}>
      <PwaUpdateBanner />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/quick/:mode" element={<QuickSetupPage />} />
        <Route path="/plans" element={<PlansPage />} />
        <Route path="/history" element={<HistoryPage />} />
        <Route path="/history/:sessionId" element={<HistoryDetailPage />} />
        <Route path="/builder" element={<WorkoutBuilderPage />} />
        <Route path="/builder/:planId" element={<WorkoutBuilderPage />} />
        <Route path="/player" element={<WorkoutPlayerPage />} />
        <Route path="/summary" element={<WorkoutSummaryPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <ToastViewport />
    </div>
  );
}

export function App({ services }: { readonly services: AppServices }) {
  return (
    <AppServicesProvider services={services}>
      <AppRoutes />
    </AppServicesProvider>
  );
}
