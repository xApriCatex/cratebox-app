import { readFileSync } from 'fs';
import { join } from 'path';

import { blank } from '../model';

const db: typeof import('../db') = jest.requireActual('../db.ts');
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
  expect(entries.get('cratebox.v1.unreadable')).toBe(raw);
  entries.set(KEY, JSON.stringify({ ...blank(), playlists: [good] }));
  expect(db.loadAll().playlists).toEqual([good]);
  expect(db.loadProblem()).toBe(0);
});

test('43di: the library snapshot has one writer after initial loading', () => {
  const source = readFileSync(join(__dirname, '../store.ts'), 'utf8');
  const assignments = source.match(/^\s*data(?:\.\w+)*\s*=(?!=).+$/gm);
  expect(assignments).toEqual(['  data = { ...data, ...next };']);
  expect(source).toMatch(/function commit\(next: Partial<Data>\) \{\s*const previous = data;\s*data = /);
});

test('43bp: a preview batch that fails halfway leaves the complete pre-write snapshot', () => {
  const raw = JSON.stringify(blank());
  entries.set(KEY, raw);
  expect(() => db.batch(() => {
    db.putSetting('position', 23);
    throw new Error('second step refused');
  })).toThrow('second step refused');
  expect(entries.get(KEY)).toBe(raw);
});
