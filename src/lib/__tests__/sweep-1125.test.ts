// Rule sweep 2026-11-25 (APP-CHECKLIST 43bw, 43cd, 43cj, 43cm), over the browser storage with a fake localStorage.
import type { Track } from '../library';
import * as S from '../store';

jest.mock('../db', () => {
  const mem = new Map<string, string>();
  (globalThis as { mockMem?: unknown }).mockMem = mem;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { (globalThis as { mockWrites?: number }).mockWrites = ((globalThis as { mockWrites?: number }).mockWrites ?? 0) + 1; mem.set(k, v); },
    removeItem: (k: string) => void mem.delete(k),
  };
  return jest.requireActual('../db.ts');
});
let mockPro = false;
jest.mock('../pro', () => ({ ...jest.requireActual('../pro-common'), isPro: () => mockPro }));

const writes = () => (globalThis as { mockWrites?: number }).mockWrites ?? 0;
const T = (id: string): Track => ({
  id, file: `${id}.mp3`, size: 1, title: id, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null,
  year: null, genre: null, duration: 100, art: null, playable: true, addedAt: 1, plays: 0, lastPlayed: null, rating: 0,
});

beforeAll(() => S.applyScan([T('a'), T('b'), T('c')], []));
beforeEach(() => { mockPro = false; });

test('43cd: one gate; the free default and the value in effect never ask for Pro, and the latter writes nothing', () => {
  expect(S.needsPaid('theme', 'moss')).toBe(true);
  expect(S.needsPaid('theme', 'paper')).toBe(false);
  expect(S.needsPaid('speed', 1)).toBe(false);
  mockPro = true;
  expect(S.needsPaid('theme', 'moss')).toBe(false);
  S.setSetting('theme', 'moss');
  mockPro = false; // Pro ends: the paid choice stays saved
  expect(S.getData().settings.theme).toBe('moss');
  S.setSetting('theme', 'paper');
  const before = writes();
  S.setSetting('theme', 'paper'); // tapping the look already in effect
  expect(writes()).toBe(before);
});

test('43cj: a new playlist never keeps a song the library no longer has', () => {
  const p = S.createPlaylist('Kept', ['a', 'gone', 'b']);
  expect(p.items).toEqual(['a', 'b']);
});

test('43bw: Move and Remove act only on the song the menu was opened on', () => {
  const p = S.createPlaylist('Order', ['a', 'b', 'c']);
  S.movePlaylistItem(p.id, 2, 0); // another tap moved c to the top: [c, a, b]
  expect(() => S.removeFromPlaylist(p.id, 2, 'c')).toThrow(/changed/); // the menu opened on c at place 2
  expect(() => S.movePlaylistItem(p.id, 1, 0, 'b')).toThrow(/changed/);
  expect(S.getData().playlists.find(x => x.id === p.id)!.items).toEqual(['c', 'a', 'b']);
  S.removeFromPlaylist(p.id, 0, 'c');
  expect(S.getData().playlists.find(x => x.id === p.id)!.items).toEqual(['a', 'b']);
});

test('43cm: a play recorded after the clock went back is still the newest', () => {
  S.recordPlay('a', 5_000);
  S.recordPlay('a', 1_000); // clock set back
  S.recordSkip('b', 5_000);
  S.recordSkip('b', 1_000);
  const d = S.getData().tracks;
  expect(d.find(t => t.id === 'a')!.lastPlayed!).toBeGreaterThan(5_000);
  expect(d.find(t => t.id === 'b')!.lastSkipped!).toBeGreaterThan(5_000);
});
