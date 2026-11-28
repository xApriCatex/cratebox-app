/* eslint-disable @typescript-eslint/no-require-imports -- each test loads a fresh store over the same SQLite file */
// APP-CHECKLIST 43db: the phone's SQLite cuts a text value off at a NUL character. A playlist name or song title holding
// one (a pasted name, a restored backup, an odd tag) must still come back whole after the app restarts.
import type { Track } from '../library';

// The real fake, but every text value is cut at its first NUL on the way in, as on the phone.
jest.mock('expo-sqlite', () => {
  const real = require('../../../test-support/fake-expo-sqlite');
  const cut = (v: unknown) => (typeof v === 'string' && v.includes('\u0000') ? v.slice(0, v.indexOf('\u0000')) : v);
  const flat = (p: unknown[]) => (p.length === 1 && Array.isArray(p[0]) ? p[0] : p);
  return {
    ...real,
    openDatabaseSync: (...a: unknown[]) => {
      const h = real.openDatabaseSync(...a);
      return { ...h, runSync: (sql: string, ...p: unknown[]) => h.runSync(sql, ...flat(p).map(cut)) };
    },
  };
});
jest.mock('../paths.native', () => ({ support: () => ({}), dirUri: () => '' }));
jest.mock('../pro', () => ({ ...jest.requireActual('../pro-common'), isPro: () => true }));

type Store = typeof import('../store');
function launch(): Store {
  let store!: Store;
  jest.isolateModules(() => { store = require('../store'); });
  return store;
}

const T: Track = {
  id: 'a', file: 'a.mp3', size: 1, title: 'Side A\u0000Side B', artist: 'The\u0000Band', albumArtist: null, album: null,
  trackNo: null, discNo: null, year: null, genre: null, duration: 100, art: null, playable: true, addedAt: 1, plays: 0,
  lastPlayed: null, rating: 0,
};

beforeEach(() => {
  require('expo-sqlite').__fake.reset();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

it('43db: names and titles holding a NUL are not cut off when the app opens again', () => {
  const s = launch();
  s.applyScan([T], []);
  s.replaceLibrary({ ...s.getData(), playlists: [{ id: 'p1', name: 'Road\u0000trip mix', items: ['a'], createdAt: 1, updatedAt: 1 }] });

  const again = launch().getData();
  expect(again.tracks[0].title).toBe('Side ASide B');
  expect(again.tracks[0].artist).toBe('TheBand');
  expect(again.playlists.map(p => p.name)).toEqual(['Roadtrip mix']);
});
