// QA sweep 2026-11-24 (reports/qa-sweep-2026-11-24-cratebox.md): the queue, the artist page, the header button, the
// open-list clock, the song menu and the starter and Pro wording. Each test names the finding it pins down.
import { act, renderHook } from '@testing-library/react-native';
import { readFileSync } from 'fs';
import { join } from 'path';

import { onePerLabel } from '../../components/menu-items';
import { CLOCK_MS, useClock } from '../clock';
import { _label, runHeaderAction, useHeaderAction } from '../header';
import { artists, artistSongs, type Track } from '../library';
import { mixFor, setShuffle, type Queue } from '../queue';
import { FREE_FOREVER } from '../pro-common';

const T = (id: string, p: Partial<Track> = {}): Track => ({
  id, file: `${id}.mp3`, size: 1, title: id, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null,
  year: null, genre: null, duration: 180, art: null, playable: true, addedAt: 1, plays: 0, lastPlayed: null, rating: 0, ...p,
});

test('H9: turning shuffle off keeps the same time a repeated song comes up', () => {
  const q: Queue = { order: ['A', 'B', 'A', 'C'], at: 2, original: ['A', 'B', 'A', 'C'], shuffle: false, repeat: 'off', nextCount: 0 };
  const on = setShuffle(q, true, () => 0.5);
  const off = setShuffle(on, false);
  expect(off.at).toBe(2);
  expect(off.order[off.at + 1]).toBe('C');
});

test('H10: the artist page lists every song the Artists tab counts for that artist', () => {
  const ts = [T('a', { artist: 'Björk' }), T('b', { artist: 'BJÖRK' })];
  const [one] = artists(ts);
  expect(one.tracks).toHaveLength(2);
  expect(artistSongs(ts, one.name)).toHaveLength(2);
});

test('M3: two taps on Add before the screen closes do the job once', async () => {
  const run = jest.fn(() => true);
  const h = await renderHook(() => useHeaderAction('qa-add', run, 'Add 1'));
  runHeaderAction('qa-add');
  runHeaderAction('qa-add');
  expect(run).toHaveBeenCalledTimes(1);
  await h.unmount();
});

test('M3: a button whose job failed (nothing added) can be tapped again', async () => {
  const run = jest.fn(() => false);
  const h = await renderHook(() => useHeaderAction('qa-retry', run, 'Add 1'));
  runHeaderAction('qa-retry');
  runHeaderAction('qa-retry');
  expect(run).toHaveBeenCalledTimes(2);
  await h.unmount();
});

test('re-read: two open copies of one screen each keep their own button and their own finished mark', async () => {
  const under = jest.fn(() => true);
  const above = jest.fn(() => true);
  const h1 = await renderHook(({ n }: { n: number }) => useHeaderAction('qa-two', under, `Add ${n}`), { initialProps: { n: 1 } });
  const h2 = await renderHook(() => useHeaderAction('qa-two', above, 'Add 2'));
  expect(_label('qa-two')).toBe('Add 2');
  // The copy underneath redrawing does not take the button over.
  await h1.rerender({ n: 3 });
  runHeaderAction('qa-two');
  expect(above).toHaveBeenCalledTimes(1);
  expect(under).not.toHaveBeenCalled();
  // The top copy closes: the one underneath gets its own button back, not finished and not removed.
  await h2.unmount();
  expect(_label('qa-two')).toBe('Add 3');
  runHeaderAction('qa-two');
  expect(under).toHaveBeenCalledTimes(1);
  await h1.unmount();
  expect(_label('qa-two')).toBe(null);
});

test('M5: an open list moves on with the clock', async () => {
  jest.useFakeTimers();
  try {
    const h = await renderHook(() => useClock());
    const first = h.result.current;
    await act(async () => { jest.advanceTimersByTime(CLOCK_MS + 1); });
    expect(h.result.current).toBeGreaterThan(first);
    await h.unmount();
  } finally { jest.useRealTimers(); }
});

test('M5: the Forgotten favourites screen uses the moving clock, and no list is handed the time as its length', () => {
  const src = readFileSync(join(__dirname, '../../app/list/[kind].tsx'), 'utf8');
  expect(src).toMatch(/useClock\(\)/);
  expect(src).not.toMatch(/Date\.now\(\)/);
  expect(src).not.toMatch(/make: (recentlyAdded|mostPlayed|recentlyPlayed|neverPlayed),/);
});

test('M9: two menu buttons never carry the same words; the screen\'s own one wins, in place', () => {
  const add = { label: 'Play next', run: () => 'copy' };
  const move = { label: 'Play next', replaces: true, run: () => 'move' };
  const out = onePerLabel([add, { label: 'Add to queue', run: () => '' }, move]);
  expect(out.map(x => x.label)).toEqual(['Play next', 'Add to queue']);
  expect(out[0]).toBe(move);
});

test('re-read M9: two different lists with the same name both stay in the menu, under different words', () => {
  const picked: string[] = [];
  const out = onePerLabel([
    { label: 'Road', run: () => picked.push('r1') },
    { label: 'Gym', run: () => picked.push('g') },
    { label: 'Road', run: () => picked.push('r2') },
    { label: 'Road', run: () => picked.push('r3') },
  ]);
  expect(out.map(x => x.label)).toEqual(['Road', 'Gym', 'Road (2)', 'Road (3)']);
  out.forEach(x => x.run());
  expect(picked).toEqual(['r1', 'g', 'r2', 'r3']);
});

test("re-read M9: the queue's own Play next is marked as the one that replaces the song menu's", () => {
  const src = readFileSync(join(__dirname, '../../app/queue.tsx'), 'utf8');
  expect(src).toMatch(/label: 'Play next', replaces: true/);
});

test('M9: both the phone and the web menu pass their buttons through that one rule', () => {
  for (const f of ['confirm.ts', 'confirm.web.ts']) {
    const src = readFileSync(join(__dirname, '../../components', f), 'utf8');
    expect(src).toMatch(/onePerLabel\(/);
  }
});

test('M4: the 30-day starter is named for what it does (not "this month")', () => {
  const src = readFileSync(join(__dirname, '../../app/smart-edit.tsx'), 'utf8');
  const line = src.split('\n').find(l => l.includes("op: 'withinDays', value: 30") && l.includes("field: 'added'"))!;
  expect(line).toMatch(/30 days/);
  expect(src).not.toMatch(/New this month/);
});

test('M7: the shuffle promise holds when every song of a list is kept out of shuffle', () => {
  const ts = [T('a', { artist: 'X', noShuffle: true }), T('b', { artist: 'X', noShuffle: true })];
  const mixed = mixFor(ts)(['a', 'b']);
  expect(mixed).toHaveLength(2); // they still play, back to back: the copy must allow for it
  const line = FREE_FOREVER.find(l => l.startsWith('Smart shuffle'))!;
  expect(line).not.toMatch(/no artist twice|any song can be kept out/);
  expect(line).toMatch(/unless a list has nothing else/);
});

test('43hs: the partial backup warning gives the number before asking permission', () => {
  const page = readFileSync(join(__dirname, '../../app/settings.tsx'), 'utf8');
  expect(page).toMatch(/confirm\('Part of your library is damaged', .*plural\(libraryDamaged\(\)/);
});

test('43hs: the smart playlist form distinguishes the required name from an optional limit', () => {
  const page = readFileSync(join(__dirname, '../../app/smart-edit.tsx'), 'utf8');
  expect(page.includes('placeholder="Name (required)"')).toBe(true);
  expect(page.includes('placeholder="No limit"')).toBe(true);
});
