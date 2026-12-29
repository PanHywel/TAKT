import type { ReactNode } from 'react';
import type { AppServices } from '../services/AppServices';
import { AppServicesContext } from './appServicesHooks';

export function AppServicesProvider({
  services,
  children,
}: {
  readonly services: AppServices;
  readonly children: ReactNode;
}) {
  return <AppServicesContext.Provider value={services}>{children}</AppServicesContext.Provider>;
}
