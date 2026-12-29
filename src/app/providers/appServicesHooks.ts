import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import type { AppServices } from '../services/AppServices';
import type { ReadableStore } from '../../shared/observableStore';

export const AppServicesContext = createContext<AppServices | null>(null);

export function useAppServices(): AppServices {
  const value = useContext(AppServicesContext);
  if (!value) {
    throw new Error('AppServicesProvider 未挂载');
  }
  return value;
}

export function useStoreSnapshot<T>(store: ReadableStore<T>): T {
  const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store]);
  const getSnapshot = useCallback(() => store.getSnapshot(), [store]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
