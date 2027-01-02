import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import type { ReactNode } from 'react';
import { AuthProvider } from '@/features/auth';
import { LanguageProvider } from '@/shared/i18n/LanguageContext';
import { tabMemory } from '@/shared/lib/tabMemory';
import { queryClient } from './queryClient';

const persister = createSyncStoragePersister({ storage: window.localStorage, key: 'libify.query-cache' });
const forgetUserData = () => {
  queryClient.clear();
  tabMemory.clear();
};

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister,
        maxAge: 24 * 60 * 60 * 1000,
        // Only what Home shows at start. Searches are fast, and storing every one typed would make
        // each write (synchronous, the whole cache at once) slower and slower.
        dehydrateOptions: { shouldDehydrateQuery: (q) => q.queryKey[1] === 'recommendations' && q.state.status === 'success' },
      }}
    >
      <LanguageProvider>
        <AuthProvider onSignOut={forgetUserData}>{children}</AuthProvider>
      </LanguageProvider>
    </PersistQueryClientProvider>
  );
}
