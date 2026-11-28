// Delete-one and delete-all on songs that hold everything a song can hold (APP-CHECKLIST 43ap): plays, skips, a
// rating, "not in shuffle", places on two playlists (one twice) and in the queue. A song whose file goes leaves its
// neighbours' extras whole, in memory and on disk; every file gone clears every one of them.
import * as db from '../db';
import type { Track } from '../library';
import { EMPTY, playList } from '../queue';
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

const T = (id: string): Track => ({
  id, file: `${id}.mp3`, size: 1, title: `Song ${id}`, artist: null, albumArtist: null, album: null, trackNo: null,
  discNo: null, year: null, genre: null, duration: 180, art: null, playable: true, addedAt: 1000, plays: 0, lastPlayed: null,
  rating: 0,
});

function fullLibrary() {
  S.applyScan(['a', 'b', 'c'].map(T), []);
  ['a', 'b', 'c'].forEach((id, i) => {
    for (let k = 0; k <= i; k++) S.recordPlay(id, 5000 + i);
    S.recordSkip(id, 6000 + i);
    S.setRating(id, i + 2);
    S.setNoShuffle(id, true);
  });
  const p1 = S.createPlaylist('Mix', ['a', 'b', 'c', 'b']);
  const p2 = S.createPlaylist('Road', ['c', 'b', 'a']);
  S.saveQueue(playList(EMPTY, ['a', 'b', 'c'], 0), true);
  return { p1: p1.id, p2: p2.id };
}

const song = (id: string) => S.getData().tracks.find(t => t.id === id);
const extras = (t: Track | undefined) => t && { plays: t.plays, lastPlayed: t.lastPlayed, skips: t.skips, lastSkipped: t.lastSkipped, rating: t.rating, noShuffle: t.noShuffle };

test('one song gone: its neighbours keep every extra, on screen and on disk, and only it leaves the lists', () => {
  const { p1, p2 } = fullLibrary();
  const before = { a: extras(song('a')), c: extras(song('c')) };
  // 43as: the whole of each neighbour, every field, not only the extras
  const whole = { a: JSON.parse(JSON.stringify(song('a'))), c: JSON.parse(JSON.stringify(song('c'))) };
  expect(before.a).toEqual({ plays: 1, lastPlayed: 5000, skips: 1, lastSkipped: 6000, rating: 2, noShuffle: true });
  expect(before.c).toEqual({ plays: 3, lastPlayed: 5002, skips: 1, lastSkipped: 6002, rating: 4, noShuffle: true });
  S.applyScan([], ['b']);
  for (const lib of [S.getData(), db.loadAll()]) {
    expect(lib.tracks.map(t => t.id).sort()).toEqual(['a', 'c']);
    expect(extras(lib.tracks.find(t => t.id === 'a'))).toEqual(before.a);
    expect(extras(lib.tracks.find(t => t.id === 'c'))).toEqual(before.c);
    expect(lib.tracks.find(t => t.id === 'a')).toEqual(whole.a);
    expect(lib.tracks.find(t => t.id === 'c')).toEqual(whole.c);
    expect(lib.playlists.find(p => p.id === p1)!.items).toEqual(['a', 'c']);
    expect(lib.playlists.find(p => p.id === p2)!.items).toEqual(['c', 'a']);
    expect(lib.settings.queue!.order.filter(id => id !== 'b')).toEqual(lib.settings.queue!.order);
    expect([...lib.settings.queue!.order].sort()).toEqual(['a', 'c']);
  }
});

test('every song gone: no song, no playlist entry and no queue entry is left anywhere', () => {
  const { p1, p2 } = fullLibrary();
  S.applyScan([], ['a', 'b', 'c']);
  for (const lib of [S.getData(), db.loadAll()]) {
    expect(lib.tracks).toEqual([]);
    expect(lib.playlists.find(p => p.id === p1)!.items).toEqual([]);
    expect(lib.playlists.find(p => p.id === p2)!.items).toEqual([]);
    expect(lib.settings.queue?.order ?? []).toEqual([]);
  }
});
