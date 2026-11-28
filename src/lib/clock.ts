// The moment date rules ("not played for 60 days", "played in the last 30 days") are worked out against, for a screen
// that stays open. Renewed when the app comes back to the front and every quarter hour, so a list keeps up with the
// calendar without being redrawn (or a random order drawn again) every second.
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

export const CLOCK_MS = 15 * 60_000;

export function useClock(): number {
  const [at, setAt] = useState(() => Date.now());
  useEffect(() => {
    const renew = () => setAt(Date.now());
    const sub = AppState.addEventListener('change', st => { if (st === 'active') renew(); });
    const timer = setInterval(renew, CLOCK_MS);
    return () => { sub.remove(); clearInterval(timer); };
  }, []);
  return at;
}
