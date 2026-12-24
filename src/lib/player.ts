// The web preview: the queue still works (so the screens can be checked), nothing sounds.
import { useSyncExternalStore } from 'react';

import { isPro, NEEDS_PRO } from './pro';
import * as Q from './queue';
import { getData, setFlash, setSetting } from './store';
import { AppError } from './error-words';

export type Now = { id: string | null; playing: boolean; time: number; duration: number; sleepAt: number | 'end' | null; failed: boolean };
let now: Now = { id: null, playing: false, time: 0, duration: 0, sleepAt: null, failed: false };
const listeners = new Set<() => void>();
const setNow = (n: Partial<Now>) => { now = { ...now, ...n }; listeners.forEach(l => l()); };
export const useNow = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => now, () => now);
/** Every change of what is playing, outside a screen; returns how to stop. */
export const watchNow = (l: (now: Now) => void) => { const run = () => l(now); listeners.add(run); return () => { listeners.delete(run); }; };

const queue = (): Q.Queue => getData().settings.queue ?? Q.EMPTY;
const apply = (q: Q.Queue): boolean => { setSetting('queue', q); setNow({ id: Q.current(q) }); return true; };
export const playableIds = (ids: readonly string[]) => { const m = new Map(getData().tracks.map(t => [t.id, t])); return ids.filter(id => m.get(id)?.playable); };

const mix = () => Q.mixFor(getData().tracks);
export const playList = (ids: readonly string[], start: number) => { const can = new Set(playableIds(ids)); const k = Q.keepPlayable(ids, start, id => can.has(id)); apply(Q.playList(queue(), k.ids, k.at, Math.random, mix())); };
export const shuffleAll = (ids: readonly string[]) => apply(Q.shuffleAll({ ...queue(), shuffle: true }, playableIds(ids), Math.random, mix()));
export const CANT_QUEUE = "This song can't be played on iPhone, so it wasn't added to the queue.";
const canQueue = (id: string) => { if (playableIds([id]).length) return true; setFlash(CANT_QUEUE); return false; };
export const playNext = (id: string) => canQueue(id) && apply(Q.playNext(queue(), id));
export const addToQueue = (id: string) => canQueue(id) && apply(Q.addToQueue(queue(), id));
export const removeAt = (i: number, shown = queue()) => shown === queue() && apply(Q.removeAt(shown, i));
export const moveInQueue = (from: number, to: number, shown = queue()) => shown === queue() && apply(Q.move(shown, from, to));
export const jumpTo = (i: number) => apply(Q.goTo(queue(), i));
export const setShuffle = (on: boolean) => apply(Q.setShuffle(queue(), on, Math.random, mix()));
export const clearUpcoming = (shown: Q.Queue) => shown === queue() && apply(Q.clearUpcoming(shown));
export const cycleRepeat = () => apply({ ...queue(), repeat: Q.cycleRepeat(queue().repeat) });
export const toggle = () => setNow({ playing: !now.playing && !!Q.current(queue()) });
export const next = () => { const i = Q.next(queue()); if (i !== null) apply(Q.goTo(queue(), i)); };
export const previous = () => { const r = Q.previous(queue(), now.time); if (r !== 'restart') apply(Q.goTo(queue(), r)); };
export const seek = (seconds: number) => setNow({ time: seconds });
export const setSpeed = (rate: number) => setSetting('speed', rate);
export function setSleep(after: number | 'end' | null) {
  if (after !== null && !isPro()) throw new AppError(NEEDS_PRO.sleep);
  setNow({ sleepAt: typeof after === 'number' ? Date.now() + after * 60_000 : after });
}
// Opens where the last song was left, like the phone does.
export const startPlayer = async () => { const q = queue(); setNow({ id: Q.current(q), time: Q.current(q) ? getData().settings.position ?? 0 : 0 }); };
export const resync = () => {};
export const retry = () => setNow({ failed: false, playing: true });
