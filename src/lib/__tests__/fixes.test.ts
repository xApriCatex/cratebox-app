// Regression tests for the faults the outside review found (2026-11-17): stale rows from a slow scan, files rewritten at
// the same size, damaged smart playlists, and a backup restored twice making duplicates.
import { makeBackup, restoreBackup } from '../backup';
import type { Smart, Track } from '../library';
import { isRule, isSmart, type Playlist } from '../model';
import { freshen, reconcile } from '../scan';

let n = 0;
const T = (p: Partial<Track>): Track => ({
  id: `t${++n}`, file: `x${n}.mp3`, size: 1, title: `Song ${n}`, artist: null, albumArtist: null, album: null, trackNo: null,
  discNo: null, year: null, genre: null, duration: 180, art: null, playable: true, addedAt: 1000, plays: 0, lastPlayed: null,
  rating: 0, ...p,
});

describe('freshen: rows read during a scan meet the library as it is now', () => {
  test('history comes from the latest row, tags from the file', () => {
    const cur = T({ id: 'a', plays: 9, rating: 5, lastPlayed: 77, addedAt: 3, title: 'Old' });
    const [r] = freshen([{ ...cur, plays: 0, rating: 0, lastPlayed: null, addedAt: 999, title: 'New' }], [cur], new Set(['a']));
    expect(r).toMatchObject({ title: 'New', plays: 9, rating: 5, lastPlayed: 77, addedAt: 3 });
  });
  test('a re-read song deleted meanwhile is not brought back', () => {
    expect(freshen([T({ id: 'gone' })], [], new Set(['gone']))).toEqual([]);
  });
  test('a new file already listed by now (a restored backup) is not added twice; a truly new one is', () => {
    const listed = T({ id: 'b', file: 'Rock/Song.mp3' });
    const rows = [T({ id: 'n1', file: 'rock/song.mp3' }), T({ id: 'n2', file: 'Jazz/New.mp3' })];
    expect(freshen(rows, [listed], new Set()).map(t => t.id)).toEqual(['n2']);
  });
  test('Codex 1.0.1: a song set aside at a path (A replaced by B) does not stop a third recording C there', () => {
    const a = T({ id: 'a', file: 'Rock/Song.mp3', unavailable: true });
    const c = T({ id: 'c', file: 'Rock/Song.mp3' });
    expect(freshen([c], [a], new Set()).map(t => t.id)).toEqual(['c']);
  });
});

describe('reconcile: a file rewritten at the same size', () => {
  test('a new modification time counts as changed', () => {
    const r = reconcile([{ id: '1', file: 'a.mp3', size: 10, mtime: 100 }], [{ file: 'a.mp3', size: 10, mtime: 200 }]);
    expect(r.changed.map(c => c.known.id)).toEqual(['1']);
  });
  test('same time, or no time known (older rows), counts as unchanged', () => {
    expect(reconcile([{ id: '1', file: 'a.mp3', size: 10, mtime: 100 }], [{ file: 'a.mp3', size: 10, mtime: 100 }]).same).toHaveLength(1);
    expect(reconcile([{ id: '1', file: 'a.mp3', size: 10 }], [{ file: 'a.mp3', size: 10, mtime: 100 }]).same).toHaveLength(1);
  });
});

describe('isRule / isSmart: only what the editor can make', () => {
  test('good rules pass', () => {
    for (const r of [
      { field: 'genre', op: 'is', value: 'Jazz' }, { field: 'artist', op: 'contains', value: 'a' },
      { field: 'year', op: 'atLeast', value: 1990 }, { field: 'rating', op: 'atMost', value: 5 },
      { field: 'played', op: 'never', value: 0 }, { field: 'played', op: 'notWithinDays', value: 30 },
      { field: 'added', op: 'withinDays', value: 7 },
    ]) expect(isRule(r)).toBe(true);
  });
  test('damaged rules fail', () => {
    for (const r of [
      null, 'x', { field: 'genre', op: 'atLeast', value: 'Jazz' }, { field: 'genre', op: 'is', value: 3 },
      { field: 'year', op: 'between', value: 1990 }, { field: 'rating', op: 'atLeast', value: 6 }, { field: 'plays', op: 'atLeast', value: NaN },
      { field: 'played', op: 'withinDays', value: -1 }, { field: 'added', op: 'never', value: 3 }, { field: 'length', op: 'is', value: 3 }, { field: 'playlist', op: 'in', value: '' }, { field: 'mood', op: 'is', value: 'x' },
    ]) expect(isRule(r)).toBe(false);
  });
  test('a smart playlist with one bad rule, or a zero limit, fails', () => {
    const ok: Smart = { id: 's', name: 'S', match: 'all', rules: [{ field: 'rating', op: 'atLeast', value: 4 }], limit: null, sort: 'plays' };
    expect(isSmart(ok)).toBe(true);
    expect(isSmart({ ...ok, limit: 0 })).toBe(false);
    expect(isSmart({ ...ok, rules: [...ok.rules, { field: 'year', op: 'is', value: 'x' }] })).toBe(false);
  });
});

describe('restoring the same backup twice', () => {
  test('makes no duplicate playlists or smart playlists; a different one with the same name is kept as "(backup)"', () => {
    const a = T({ file: 'a.mp3', plays: 2 }), b = T({ file: 'b.mp3', plays: 1 });
    const pl: Playlist = { id: 'p', name: 'Mix', items: [a.id, b.id], createdAt: 1, updatedAt: 1 };
    const sm: Smart = { id: 's', name: 'Faves', match: 'all', rules: [{ field: 'rating', op: 'atLeast', value: 4 }], limit: null, sort: 'plays' };
    const text = makeBackup({ tracks: [a, b], playlists: [pl], smart: [sm] });
    let k = 0;
    const id = () => `n${++k}`;
    const fresh = { tracks: [{ ...a, plays: 0 }, { ...b, plays: 0 }], playlists: [], smart: [] };
    const once = restoreBackup(text, fresh, id).next;
    const twice = restoreBackup(text, once, id).next;
    expect(twice.playlists.map(p => p.name)).toEqual(['Mix']);
    expect(twice.smart.map(s => s.name)).toEqual(['Faves']);
    // An edit on the phone stamps the list's changed time (store.ts editPlaylist), as every real edit does.
    const changed = { ...once, playlists: [{ ...once.playlists[0], items: [a.id], updatedAt: once.playlists[0].updatedAt + 1 }] };
    const third = restoreBackup(text, changed, id).next;
    expect(third.playlists.map(p => p.name).sort()).toEqual(['Mix', 'Mix (backup)']);
    expect(restoreBackup(text, third, id).next.playlists).toHaveLength(2);
  });
});
