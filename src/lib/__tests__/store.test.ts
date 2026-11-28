// The store over the browser storage (db.ts) with a fake localStorage: the same code paths the phone runs, minus SQLite.
// Jest runs as iOS, so '../db' would be db.native.ts (SQLite); the browser one is loaded by its full name instead.
import type { Track } from '../library';
import { checkData } from '../model';
import { playList, EMPTY } from '../queue';
import * as S from '../store';

jest.mock('../db', () => {
  const mem = new Map<string, string>();
  (globalThis as { mockMem?: unknown }).mockMem = mem;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
  return jest.requireActual('../db.ts');
});
let mockPro = false;
jest.mock('../pro', () => ({ ...jest.requireActual('../pro-common'), isPro: () => mockPro }));

const T = (id: string): Track => ({
  id, file: `${id}.mp3`, size: 1, title: id, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null,
  year: null, genre: null, duration: 100, art: null, playable: true, addedAt: 1, plays: 0, lastPlayed: null, rating: 0,
});
const saved = () => JSON.parse((globalThis as unknown as { mockMem: Map<string, string> }).mockMem.get('cratebox.v1')!);

describe('store', () => {
  test('a scan adds songs; a gone song leaves playlists and the queue', () => {
    S.applyScan([T('a'), T('b'), T('c')], []);
    const p = S.createPlaylist('  Road   trip ', ['a', 'b', 'a']);
    expect(p.name).toBe('Road trip');
    S.setSetting('queue', playList(EMPTY, ['a', 'b', 'c'], 0));
    S.applyScan([], ['a']);
    const d = S.getData();
    expect(d.tracks.map(t => t.id).sort()).toEqual(['b', 'c']);
    expect(d.playlists[0].items).toEqual(['b']);
    expect(d.settings.queue?.order).toEqual(['b', 'c']);
    expect(saved().playlists[0].items).toEqual(['b']);
    expect(saved().settings.queue.order).toEqual(['b', 'c']);
  });

  test('plays and ratings are kept and saved', () => {
    S.recordPlay('b', 500);
    S.recordPlay('b', 600);
    S.setRating('b', 7);
    const b = S.getData().tracks.find(t => t.id === 'b')!;
    expect(b).toMatchObject({ plays: 2, lastPlayed: 600, rating: 5 });
    expect(saved().tracks.find((t: Track) => t.id === 'b').plays).toBe(2);
  });

  test('playlist editing', () => {
    const p = S.createPlaylist('Mix', ['b', 'c']);
    S.addToPlaylist(p.id, ['b']);
    S.movePlaylistItem(p.id, 2, 0);
    S.removeFromPlaylist(p.id, 1);
    expect(S.getData().playlists.find(x => x.id === p.id)!.items).toEqual(['b', 'c']);
    expect(() => S.renamePlaylist(p.id, '   ')).toThrow('name');
    S.deletePlaylist(p.id);
    expect(S.getData().playlists.some(x => x.id === p.id)).toBe(false);
    expect(() => S.addToPlaylist(p.id, ['c'])).toThrow('deleted');
  });

  test('Pro gates: smart playlists, speed, themes; free settings stay free', () => {
    const s = { name: 'Jazz', match: 'all' as const, rules: [], limit: null, sort: 'title' as const };
    expect(() => S.saveSmart(s)).toThrow('Pro');
    expect(() => S.setSetting('speed', 1.5)).toThrow('Pro');
    expect(() => S.setSetting('theme', 'night')).toThrow('Pro');
    S.setSetting('speed', 1);
    mockPro = true;
    const made = S.saveSmart(s);
    S.setSetting('speed', 1.5);
    mockPro = false;
    S.deleteSmart(made.id); // deleting never needs Pro
    expect(S.getData().smart).toEqual([]);
    expect(S.getData().settings.speed).toBe(1.5);
  });

  test('damaged saved rows are left out and counted, settings fall back to defaults', () => {
    const { data, bad } = checkData({
      tracks: [T('ok'), { id: 'x' }, { ...T('y'), rating: 9 }],
      playlists: [{ id: 'p', name: 'P', items: [1], createdAt: 0, updatedAt: 0 }],
      settings: { theme: 'neon', speed: 9, queue: { order: ['a'], at: 5 } },
    });
    expect(data.tracks.map(t => t.id)).toEqual(['ok']);
    expect(bad).toBe(6); // two songs, one playlist, and three settings put back to defaults
    expect(data.settings).toMatchObject({ theme: 'paper', speed: 1, queue: null });
  });

  test('good or missing settings are not counted as damage', () => {
    expect(checkData({ settings: { theme: 'night', speed: 1.5, queue: null, samplesSeen: true } }).bad).toBe(0);
    expect(checkData({}).bad).toBe(0);
  });
});

describe('skips and shuffle choice', () => {
  test('a skip counts and is saved; a song can be kept out of shuffle', () => {
    S.applyScan([T('sk')], []);
    S.recordSkip('sk', 900);
    S.recordSkip('sk', 950);
    S.setNoShuffle('sk', true);
    expect(S.getData().tracks.find(t => t.id === 'sk')).toMatchObject({ skips: 2, lastSkipped: 950, noShuffle: true });
    expect(saved().tracks.find((t: Track) => t.id === 'sk')).toMatchObject({ skips: 2, noShuffle: true });
  });
});
