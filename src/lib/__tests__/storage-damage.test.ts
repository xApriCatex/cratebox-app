import * as db from '../db.ts';
import { blank } from '../model';

const entries = new Map<string, string>();
const KEY = 'cratebox.v1';
beforeEach(() => {
  entries.clear();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => entries.get(k) ?? null, setItem: (k: string, v: string) => entries.set(k, v) },
  });
});

test.each(['', '[', '{"tracks":{}}'])('43bp and 43dt: a corrupt preview index %j never becomes a saveable empty library', raw => {
  entries.set(KEY, raw);
  expect(() => db.loadAll()).toThrow();
  expect(() => db.putSetting('position', 23)).toThrow();
  expect(entries.get(KEY)).toBe(raw);
});

test('43bp: intact neighbours of a damaged row show, and writing preserves the original bytes', () => {
  const good = { id: 'p', name: 'Road', items: [], createdAt: 1, updatedAt: 1 };
  const raw = JSON.stringify({ ...blank(), playlists: [good, null] });
  entries.set(KEY, raw);
  expect(db.loadAll().playlists).toEqual([good]);
  expect(() => db.putPlaylist({ ...good, name: 'New' })).toThrow();
  expect(entries.get(KEY)).toBe(raw);
  expect(entries.get(db.RESCUE_KEY)).toBe(raw);
  entries.set(KEY, JSON.stringify({ ...blank(), playlists: [good] }));
  expect(db.loadAll().playlists).toEqual([good]);
  expect(db.loadProblem()).toBe(0);
});
