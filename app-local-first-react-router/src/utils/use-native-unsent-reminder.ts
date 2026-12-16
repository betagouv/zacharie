import { useEffect } from 'react';
import useZustandStore from '@app/zustand/store';

// App native seulement : programme les rappels « Fiche pas encore envoyée » (8h et 20h) tant que
// l'appareil est hors ligne avec des données à envoyer, et les annule sinon. Le natif annule tout puis
// reprogramme à chaque message (cf expo/services/unsent-reminders.ts) : on envoie donc l'état complet,
// au démarrage, à chaque changement et à chaque retour au premier plan, pour qu'un rappel ne reste
// jamais armé par erreur. Avec du réseau, rien n'est programmé : une donnée que le serveur refuse ne
// déclenche pas de rappel (`dataIsSynced` ignore les envois refusés).
export function useNativeUnsentReminder() {
  const hasHydrated = useZustandStore((state) => state._hasHydrated);
  const pending = useZustandStore((state) => !state.dataIsSynced && !state.isOnline);

  useEffect(() => {
    if (!hasHydrated || !window.ReactNativeWebView) return;
    const send = () =>
      window.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'unsent-reminder', pending }));
    send();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') send();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [hasHydrated, pending]);
}
