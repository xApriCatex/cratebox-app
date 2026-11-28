// Second outside review (2026-11-17): the parts of earlier fixes that still failed, and the faults the fixes introduced.
import { makeBackup, restoreBackup } from '../backup';
import type { Rule, Track } from '../library';
import { DAYS_MAX, isRule, type Playlist } from '../model';
import { EMPTY, playList } from '../queue';
import { ruleProblem } from '../smart-words';
import { memoryHandle, readTags, type ByteHandle } from '../tags';
import * as S from '../store';

jest.mock('../db', () => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
  return jest.requireActual('../db.ts');
});

let n = 0;
const T = (p: Partial<Track> = {}): Track => ({
  id: `t${++n}`, file: `x${n}.mp3`, size: 1, title: `Song ${n}`, artist: null, albumArtist: null, album: null, trackNo: null,
  discNo: null, year: null, genre: null, duration: 180, art: null, playable: true, addedAt: 1000, plays: 0, lastPlayed: null,
  rating: 0, ...p,
});

describe('M8: restoring again never adds "(backup 3)", "(backup 4)"...', () => {
  test('with "Mix" and "Mix (backup)" both taken by other lists, repeat restores keep one "Mix (backup 2)"', () => {
    const a = T({ file: 'a.mp3' }), b = T({ file: 'b.mp3' }), c = T({ file: 'c.mp3' });
    const text = makeBackup({ tracks: [a, b, c], playlists: [{ id: 'p', name: 'Mix', items: [a.id, b.id, c.id], createdAt: 1, updatedAt: 1 }], smart: [] });
    const mine: Playlist[] = [
      { id: 'm1', name: 'Mix', items: [a.id], createdAt: 1, updatedAt: 1 },
      { id: 'm2', name: 'Mix (backup)', items: [b.id], createdAt: 1, updatedAt: 1 },
    ];
    let k = 0;
    const id = () => `n${++k}`;
    let lib: Parameters<typeof restoreBackup>[1] = { tracks: [a, b, c], playlists: mine, smart: [] };
    for (let i = 0; i < 3; i++) lib = restoreBackup(text, lib, id).next;
    expect(lib.playlists.map(p => p.name).sort()).toEqual(['Mix', 'Mix (backup 2)', 'Mix (backup)']);
  });
  test('a list merely named like a copy of another ("Mix (backup) old") is not taken for one', () => {
    const a = T({ file: 'q.mp3' });
    const text = makeBackup({ tracks: [a], playlists: [{ id: 'p', name: 'Mix', items: [a.id], createdAt: 1, updatedAt: 1 }], smart: [] });
    const lib = { tracks: [a], playlists: [{ id: 'o', name: 'Mix (backup 2) old', items: [a.id], createdAt: 1, updatedAt: 1 }], smart: [] };
    expect(restoreBackup(text, lib, () => 'z').playlistsAdded).toBe(1);
  });
});

describe('new: the smart editor refuses what the saved records would refuse', () => {
  test('every rule the editor lets through is one the store keeps after reopening', () => {
    const rules: Rule[] = [
      { field: 'added', op: 'withinDays', value: DAYS_MAX + 1 },
      { field: 'played', op: 'notWithinDays', value: 36501 },
      { field: 'year', op: 'atLeast', value: 10000 },
      { field: 'plays', op: 'atLeast', value: 2e9 },
      { field: 'added', op: 'withinDays', value: DAYS_MAX },
      { field: 'year', op: 'atMost', value: 1999 },
    ];
    for (const r of rules) expect(ruleProblem(r) === null).toBe(isRule(r));
  });
});

describe('M9: a file that could not be read is told apart from one with no tags', () => {
  test('bytes that fail to read mark the tags as worth another try; a damaged file does not', async () => {
    const failing: ByteHandle = { offset: 0, size: 5000, readBytes: async () => { throw new Error('not downloaded'); } };
    expect((await readTags(failing, 'Song.mp3')).readFailed).toBe(true);
    const junk = memoryHandle(new Uint8Array(4000).fill(7));
    expect((await readTags(junk, 'Song.mp3')).readFailed).toBeUndefined();
  });
});

describe('M5: deleting the paused current song', () => {
  test('the song that takes its place starts from the beginning, not at the deleted song\'s second', () => {
    const [a, b] = [T(), T()];
    S.applyScan([a, b], []);
    S.saveQueue(playList(EMPTY, [a.id, b.id], 0), true);
    S.savePosition(95);
    expect(S.getData().settings.position).toBe(95);
    S.applyScan([], [a.id]);
    expect(S.getData().settings.position).toBe(0);
  });
  test('deleting another song keeps the place in the current one', () => {
    const [a, b] = [T(), T()];
    S.applyScan([a, b], []);
    S.saveQueue(playList(EMPTY, [a.id, b.id], 0), true);
    S.savePosition(40);
    S.applyScan([], [b.id]);
    expect(S.getData().settings.position).toBe(40);
  });
});
