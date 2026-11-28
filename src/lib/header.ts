// Header buttons are drawn by _layout.tsx (APP-CHECKLIST 27): a screen only says what its button does and what it
// reads, here; the layout's button reads this and redraws by itself. The newest action always runs, never a stale one.
import { useEffect, useRef, useSyncExternalStore } from 'react';

/** `run` returns true when it finished the screen's job and the screen is closing (Add, Save). */
type Action = { run: () => void | boolean; label: string | null };
/**
 * One entry per open copy of a screen (two Add screens can be open at once, one under the other). The newest open copy
 * is the one on top, so its button is the one shown; each copy keeps its own action and its own "finished" mark, and
 * closing one removes only its own.
 */
type Entry = { id: number; action: Action | null; finished: boolean };
const stacks = new Map<string, Entry[]>();
const listeners = new Set<() => void>();
const labels = new Map<string, string | null>();
let nextId = 0;

const top = (key: string) => { const s = stacks.get(key); return s?.[s.length - 1]; };
function changed(key: string) {
  const label = top(key)?.action?.label ?? null;
  if (labels.get(key) !== label) {
    labels.set(key, label);
    listeners.forEach(l => l());
  }
}

/** In a screen: what its header button does now, and (for buttons whose words change) what it says. */
export function useHeaderAction(key: string, run: () => void | boolean, label: string | null = null) {
  const me = useRef<Entry | null>(null);
  useEffect(() => {
    const e: Entry = { id: ++nextId, action: null, finished: false };
    me.current = e;
    stacks.set(key, [...(stacks.get(key) ?? []), e]);
    return () => {
      stacks.set(key, (stacks.get(key) ?? []).filter(x => x.id !== e.id));
      me.current = null;
      changed(key);
    };
  }, [key]);
  useEffect(() => { if (me.current) { me.current.action = { run, label }; changed(key); } });
}

export function runHeaderAction(key: string) {
  const e = top(key);
  if (!e?.action || e.finished) return;
  if (e.action.run() === true) e.finished = true;
}
/** Tests only: the label the layout's button shows right now. */
export const _label = (key: string) => labels.get(key) ?? null;
export const useHeaderLabel = (key: string): string | null =>
  useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => labels.get(key) ?? null, () => labels.get(key) ?? null);
