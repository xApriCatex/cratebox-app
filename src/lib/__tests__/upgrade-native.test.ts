/* eslint-disable @typescript-eslint/no-require-imports -- each launch loads a fresh store over the same SQLite file */
// APP-CHECKLIST 43cu: a library saved by the first build (storage version 1) is upgraded once, in place, and reads the
// same on every later launch: songs keep their plays, ratings and tags, playlists keep their songs.
jest.mock('expo-sqlite', () => require('../../../test-support/fake-expo-sqlite'));
jest.mock('../paths.native', () => ({ support: () => ({}), dirUri: () => '' }));
jest.mock('../pro', () => ({ ...jest.requireActual('../pro-common'), isPro: () => true }));

type Store = typeof import('../store');
const fake = () => require('expo-sqlite').__fake;
function launch(): Store {
  let store!: Store;
  jest.isolateModules(() => { store = require('../store'); });
  return store;
}

// The first build's tables, exactly as it made them.
const V1 = `CREATE TABLE track (id TEXT PRIMARY KEY NOT NULL, file TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, title TEXT NOT NULL,
     artist TEXT, album_artist TEXT, album TEXT, track_no INTEGER, disc_no INTEGER, year INTEGER, genre TEXT, duration REAL,
     art TEXT, playable INTEGER NOT NULL, added_at INTEGER NOT NULL, plays INTEGER NOT NULL DEFAULT 0, last_played INTEGER,
     rating INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE playlist (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, items TEXT NOT NULL, created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL);
   CREATE TABLE smart (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);
   CREATE TABLE setting (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
   INSERT INTO track VALUES ('a', 'Blue.mp3', 10, 'Blue', 'Joni', NULL, 'Blue', 3, 1, 1971, 'Folk', 180.5, NULL, 1, 5, 7, 99, 4);
   INSERT INTO playlist VALUES ('p1', 'Sunday', '["a"]', 1, 2);
   INSERT INTO setting VALUES ('speed', '1');
   PRAGMA user_version = 1;`;

const shape = (s: Store) => {
  const d = s.getData();
  const t = d.tracks[0];
  return { songs: d.tracks.length, t: [t.id, t.file, t.title, t.artist, t.trackNo, t.year, t.duration, t.plays, t.lastPlayed, t.rating, t.skips ?? 0, !!t.noShuffle],
    lists: d.playlists.map(p => [p.id, p.name, p.items]), damaged: s.libraryDamaged() };
};

beforeEach(() => fake().reset());

it('43cu: an old library reads the same on the first launch after the update and every launch after', () => {
  const raw = fake().raw('cratebox.db');
  raw.exec(V1);
  raw.close();

  const first = shape(launch());
  expect(first).toEqual({ songs: 1, t: ['a', 'Blue.mp3', 'Blue', 'Joni', 3, 1971, 180.5, 7, 99, 4, 0, false], lists: [['p1', 'Sunday', ['a']]], damaged: 0 });
  expect(shape(launch())).toEqual(first);

  const check = fake().raw('cratebox.db');
  const version = (check.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  check.close();
  expect(version).toBe(4);
});
