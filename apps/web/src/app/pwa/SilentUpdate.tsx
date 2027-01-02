import { useEffect, useEffectEvent, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { updatesHeld } from '@/shared/lib/updateGuard';

const CHECK_INTERVAL_MS = 15 * 60 * 1000;
/** Pages with something to lose: the exact reading position, a half-typed sign-in. */
const NEVER_RELOAD = ['/reader/', '/auth'];

/**
 * Installs new versions without the reader noticing. A downloaded update waits until the app is out
 * of sight and only then reloads it; otherwise it takes effect the next time the app is started.
 */
export function SilentUpdate() {
  const { pathname } = useLocation();
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const {
    needRefresh: [updateReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_url, registered) => {
      registration.current = registered;
    },
  });

  const installIfUnseen = useEffectEvent(() => {
    if (!updateReady || updatesHeld() || NEVER_RELOAD.some((path) => pathname.startsWith(path))) return;
    void updateServiceWorker(true);
  });

  useEffect(() => {
    let checkedAt = Date.now();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') return installIfUnseen();
      // An installed app lives for days: look for updates when the reader comes back to it.
      if (Date.now() - checkedAt < CHECK_INTERVAL_MS) return;
      checkedAt = Date.now();
      registration.current?.update().catch(() => {}); // offline: next time
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  return null;
}
