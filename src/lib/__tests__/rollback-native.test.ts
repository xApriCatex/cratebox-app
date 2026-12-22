/* eslint-disable @typescript-eslint/no-require-imports -- each test loads a fresh store over the same real SQLite file */
// APP-CHECKLIST 43ak on the phone's own storage (db.native.ts against a real SQLite file): a folder scan or a backup
// restore that the disk refuses part-way (after its first write has landed) leaves the library exactly as it was,
// says "Couldn't save", and works once the disk takes writes again.
import type { Track } from '../library';

jest.mock('expo-sqlite', () => require('../../../test-support/fake-expo-sqlite'));
jest.mock('../paths.native', () => ({ support: () => ({}), dirUri: () => '' }));
jest.mock('../pro', () => ({ ...jest.requireActual('../pro-common'), isPro: () => true }));

type Store = typeof import('../store');
type Fake = { reset(): void; raw(file: string): { exec(sql: string): void; prepare(sql: string): { get(): unknown }; close(): void } };
const fake = (): Fake => require('expo-sqlite').__fake;

function launch(): Store {
  let store!: Store;
  jest.isolateModules(() => { store = require('../store'); });
  return store;
}

const T = (id: string, plays = 0): Track => ({
  id, file: `${id}.mp3`, size: 1, title: `Song ${id}`, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null,
  year: null, genre: null, duration: 100, art: null, playable: true, addedAt: 1, plays, lastPlayed: null, rating: 0,
});

function block(sql: string) {
  const raw = fake().raw('cratebox.db');
  raw.exec(sql);
  raw.close();
}
const refuse = (when: string) => block(`CREATE TRIGGER robot_block ${when} BEGIN SELECT RAISE(FAIL, 'disk full (test)'); END`);
const unblock = () => block('DROP TRIGGER IF EXISTS robot_block');

it('43bt: songs hidden by discovery retain their playlist place and rating across a restart and a return', () => {
  const s = seeded();
  s.setRating('a', 5);
  s.applyScan([], [], ['a']);
  const restarted = launch();
  expect(restarted.getData().tracks.map(t => t.id)).toEqual(['b', 'c']);
  expect(restarted.getData().playlists[0].items).toEqual(['a', 'b']);
  const kept = restarted.getSavedData().tracks.find(t => t.id === 'a')!;
  expect(kept).toMatchObject({ id: 'a', rating: 5, unavailable: true });
  restarted.applyScan([{ ...kept, unavailable: false }], []);
  expect(launch().getData().tracks.find(t => t.id === 'a')?.rating).toBe(5);
});

it('43bp: a backup restore preserves an unreadable row and still presents its healthy neighbours', () => {
  const first = seeded();
  block("INSERT INTO playlist VALUES ('bad', 'Damaged', '[', 1, 2)");
  const s = launch();
  let before = s.getSavedData();
  expect(s.libraryDamaged()).toBe(1);
  expect(before.playlists).toEqual(first.getData().playlists);
  s.applyScan([T('c', 2)], []); // damage elsewhere stops no scan
  before = s.getSavedData();
  s.replaceLibrary({ ...before, playlists: [...before.playlists, { id: 'new', name: 'New', items: ['a'], createdAt: 3, updatedAt: 3 }] });
  const next = launch();
  expect(next.libraryDamaged()).toBe(1);
  expect(next.getData().playlists.map(p => p.name)).toEqual(['Road trip', 'New']);
  const raw = fake().raw('cratebox.db');
  expect(raw.prepare("SELECT items FROM playlist WHERE id = 'bad'").get()).toEqual({ items: '[' });
  raw.close();
});

/** The library as stored: every song by id with its title and plays, every playlist by id with its songs. */
const shape = (s: Store) => ({
  tracks: s.getData().tracks.map(t => [t.id, t.title, t.plays]).sort(),
  playlists: s.getData().playlists.map(p => [p.id, p.name, p.items.join(',')]).sort(),
});

function seeded() {
  const s = launch();
  s.applyScan([T('a', 3), T('b'), T('c')], []);
  s.createPlaylist('Road trip', ['a', 'b']);
  return s;
}

beforeEach(() => {
  fake().reset();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

// The scan writes the new song first, then removes the gone one, then rewrites the playlist that held it.
describe.each([
  ['removing the gone song (second write)', 'BEFORE DELETE ON track'],
  ['rewriting the playlist (third write)', 'BEFORE INSERT ON playlist'],
])('43ak: a folder scan refused at %s', (_, when) => {
  it('keeps every song and playlist exactly, says so, and the same scan works once there is room', () => {
    const s = seeded();
    const before = shape(s);
    refuse(when);

    expect(() => s.applyScan([T('d')], ['a'])).toThrow(/Couldn't save/);
    expect(shape(s)).toEqual(before); // the screens did not move
    expect(shape(launch())).toEqual(before); // and the file holds the old library, whole: no song d, a still listed

    unblock();
    const again = launch();
    again.applyScan([T('d')], ['a']);
    const after = shape(launch());
    expect(after.tracks.map(t => t[0])).toEqual(['b', 'c', 'd']);
    expect(after.playlists).toEqual([[before.playlists[0][0], 'Road trip', 'b']]);
  });
});

it('43ak: a restore refused after the old songs were cleared keeps the whole old library', () => {
  const s = seeded();
  const before = shape(s);
  refuse('BEFORE INSERT ON playlist');

  const next = { tracks: [T('x', 9)], playlists: [{ id: 'p9', name: 'Kept', items: ['x'], createdAt: 1, updatedAt: 1 }], smart: [] };
  expect(() => s.replaceLibrary(next)).toThrow(/Couldn't save/);
  expect(shape(s)).toEqual(before);
  expect(shape(launch())).toEqual(before);

  unblock();
  launch().replaceLibrary(next);
  expect(shape(launch())).toEqual({ tracks: [['x', 'Song x', 9]], playlists: [['p9', 'Kept', 'x']] });
});

it('43bp: a damaged song row is set aside whole, its file found again keeps the playlist places, and nothing else stops', () => {
  const first = seeded();
  block("UPDATE track SET rating = 'x', plays = 7 WHERE id = 'a'");
  const s = launch();
  expect(s.libraryDamaged()).toBe(1);
  expect(s.savingBlocked()).toBe(false);
  s.applyScan([{ ...T('found'), file: 'a.mp3' }, T('new')], []);
  const next = launch();
  expect(next.libraryDamaged()).toBe(1); // 43hn: the scan put back only the file
  next.setRating('a', 4);
  expect(next.libraryDamaged()).toBe(0);
  expect(launch().libraryDamaged()).toBe(0);
  expect(next.getData().tracks.map(t => t.id).sort()).toEqual(['a', 'b', 'c', 'new']);
  expect(next.getData().playlists).toEqual(first.getData().playlists);
  const raw = fake().raw('cratebox.db');
  expect(raw.prepare("SELECT json FROM set_aside WHERE id LIKE 'saved:%'").get()).toEqual({ json: expect.stringMatching(/"plays":7.*"rating":"x"/) });
  raw.close();
});

it('43bp: another recording at a damaged row\'s path is a new song, and the damaged row is still kept', () => {
  seeded();
  block("UPDATE track SET rating = 'x' WHERE id = 'a'");
  const s = launch();
  s.applyScan([{ ...T('other'), file: 'a.mp3', size: 99 }], []);
  expect(launch().getData().tracks.map(t => t.id).sort()).toEqual(['b', 'c', 'other']);
  const raw = fake().raw('cratebox.db');
  expect(raw.prepare('SELECT COUNT(*) AS n FROM set_aside').get()).toEqual({ n: 1 });
  raw.close();
});

it('43bp: a failed save of the file found again leaves the damaged row where it was', () => {
  seeded();
  block("UPDATE track SET rating = 'x' WHERE id = 'a'");
  const s = launch();
  refuse('BEFORE INSERT ON track');
  expect(() => s.applyScan([{ ...T('found'), file: 'a.mp3' }], [])).toThrow(/Couldn't save/);
  unblock();
  const raw = fake().raw('cratebox.db');
  expect(raw.prepare("SELECT rating FROM track WHERE id = 'a'").get()).toEqual({ rating: 'x' });
  expect(raw.prepare('SELECT COUNT(*) AS n FROM set_aside').get()).toEqual({ n: 0 });
  raw.close();
});

it('43bp: one damaged setting stops no scan, no delete and no retry, and its notice can be put away', () => {
  seeded();
  block("INSERT OR REPLACE INTO setting VALUES ('position', '\"x\"')");
  const s = launch();
  expect(s.libraryDamaged()).toBe(1);
  expect(s.savingBlocked()).toBe(false);
  expect(s.retrySaving()).toBe(true);
  s.dismissProblem();
  expect(s.libraryDamaged()).toBe(1);
  s.applyScan([T('new')], ['b']);
  expect(launch().getData().tracks.map(t => t.id).sort()).toEqual(['a', 'c', 'new']);
});

it('43bp: an unreadable library refuses every save, and the first save after it comes back is refused once', () => {
  seeded();
  block('ALTER TABLE track RENAME TO track_away');
  const s = launch();
  expect(s.libraryUnreadable()).toBe(true);
  expect(s.savingBlocked()).toBe(true);
  expect(() => s.createPlaylist('Lost')).toThrow(/couldn't open your library/);
  block('ALTER TABLE track_away RENAME TO track');
  expect(() => s.createPlaylist('Lost')).toThrow(/Your library is back/);
  s.createPlaylist('Kept');
  expect(launch().getData().playlists.map(p => p.name)).toEqual(['Road trip', 'Kept']);
});

it('43dv: a save the disk refused blocks deletes until a save works', () => {
  const s = seeded();
  refuse('BEFORE UPDATE ON track');
  expect(() => s.setRating('a', 4)).toThrow(/Couldn't save/);
  expect(s.savingBlocked()).toBe(true);
  unblock();
  s.setRating('a', 4);
  expect(s.savingBlocked()).toBe(false);
});

it('43ff: a restore counts as a new library version, so a delete asked before it is asked again', () => {
  const s = seeded();
  const v = s.savedLibraryVersion();
  s.replaceLibrary(s.getSavedData());
  expect(s.savedLibraryVersion()).toBeGreaterThan(v);
});

it('43bt: a hidden song stays in the saved library and queue, and only leaves what is shown', () => {
  const s = seeded();
  const { playList, EMPTY } = require('../queue');
  s.setSetting('queue', playList(EMPTY, ['a', 'b'], 0));
  s.applyScan([], [], ['a']);
  expect(s.getSavedData().tracks.find(t => t.id === 'a')).toMatchObject({ unavailable: true, plays: 3 });
  expect(s.getData().tracks.map(t => t.id)).toEqual(['b', 'c']);
  expect(s.getSavedData().settings.queue?.order).toEqual(['a', 'b']);
  expect(s.getData().settings.queue?.order).toEqual(['b']);
});

it('43bt: a hidden song brought back, deleted or restored is saved once, never twice', () => {
  const s = seeded();
  s.applyScan([], [], ['a']);
  s.applyScan([{ ...s.getSavedData().tracks.find(t => t.id === 'a')!, unavailable: false }], []);
  expect(launch().getSavedData().tracks.filter(t => t.id === 'a')).toEqual([expect.objectContaining({ plays: 3 })]);
  s.applyScan([], [], ['a']);
  s.replaceLibrary({ ...s.getSavedData(), tracks: s.getSavedData().tracks.map(t => ({ ...t, unavailable: false })) });
  expect(launch().getSavedData().tracks.filter(t => t.id === 'a')).toHaveLength(1);
  s.applyScan([], [], ['a']);
  s.applyScan([], ['a']);
  expect(launch().getSavedData().tracks.map(t => t.id)).toEqual(['b', 'c']);
});

it('43bp: one unreadable missing-song entry is counted as damaged, not as a library that cannot be opened', () => {
  seeded();
  block("INSERT INTO unavailable_track VALUES ('z', '{')");
  const s = launch();
  expect(s.libraryUnreadable()).toBe(false);
  expect(s.libraryDamaged()).toBe(1);
});

it('43dv: Try again after a refused save checks the disk really takes a write, and leaves no trace of the check', () => {
  const s = seeded();
  refuse('BEFORE INSERT ON setting');
  expect(() => s.setSetting('samplesSeen', true)).toThrow(/Couldn't save/);
  expect(s.retrySaving()).toBe(false);
  unblock();
  expect(s.retrySaving()).toBe(true);
  const raw = fake().raw('cratebox.db');
  expect(raw.prepare("SELECT COUNT(*) AS n FROM setting WHERE key = 'storage_probe'").get()).toEqual({ n: 0 });
  raw.close();
});

it('43hn: separate damaged settings are kept verbatim before replacement', () => {
  seeded();
  for (const raw of ['{broken', 'false']) {
    block(`INSERT OR REPLACE INTO setting VALUES ('position', '${raw}')`);
    launch().setSetting('position', 3);
  }
  const db = fake().raw('cratebox.db');
  expect(db.prepare("SELECT COUNT(DISTINCT id) AS n FROM set_aside WHERE json IN ('{broken', 'false')").get()).toEqual({ n: 2 });
  db.close();
});

it('43hn: a damaged skip count is not silently converted to a healthy zero', () => {
  seeded();
  block("UPDATE track SET skips = 'broken' WHERE id = 'a'");
  expect(launch().libraryDamaged()).toBe(1);
});

it('43hn: an older rescan stand-in stays missing until the listener rates the song', () => {
  seeded();
  block("INSERT INTO set_aside VALUES ('b', '{\"id\":\"b\",\"plays\":\"x\"}')");
  const s = launch();
  expect(s.libraryDamaged()).toBe(1);
  s.setRating('b', 3);
  expect(launch().libraryDamaged()).toBe(0);
});
