import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { preloadAllPages, preloadPageAt } from './routes'
import { initServices } from '@/shared/services'

declare global {
  interface Window {
    libifyStarted?: boolean;
  }
}

// In parallel with opening the local database, not after it.
preloadPageAt(window.location.pathname);

/** The first page has drawn and asked for its data by then. */
const PRELOAD_PAGES_AFTER_MS = 1_000;
const container = document.getElementById('root')!;

initServices()
  .then(() => {
    createRoot(container).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    // Errors from here on are not boot errors (see the recovery script in index.html).
    window.libifyStarted = true;
    setTimeout(() => void preloadAllPages(), PRELOAD_PAGES_AFTER_MS);
  })
  .catch((err: unknown) => {
    console.error('Failed to start Libify', err);
    container.textContent = 'Libify could not open local storage. Disable private mode or free up space and reload.';
  });
