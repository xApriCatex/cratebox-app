// QA sweep 2026-11-24: saving the library backup (H2, M2, L1), with the real share code and a pretend file system.
import { backupName, planRestore, saveBackupFile } from '../backup-file';
import { makeBackup } from '../backup';
import type { Track } from '../library';

const mockShared: string[] = [];
const mockWrite = { hold: null as null | Promise<void>, text: '' };
const mockState = { pro: true, unreadable: false, damaged: 0 };
const mockSavedTracks: Track[] = [];
jest.mock('expo-file-system', () => {
  class Directory {
    exists = true;
    create() {}
    delete() {}
    list() { return []; }
  }
  class File {
    uri = 'file:///cache/shares/backup.json';
    text = '';
    create() {}
    async write(t: string) { this.text = t; mockWrite.text = t; if (mockWrite.hold) await mockWrite.hold; }
  }
  return { Directory, File, Paths: { cache: 'cache' } };
});
jest.mock('expo-sharing', () => ({ shareAsync: async (uri: string) => { mockShared.push(uri); } }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('../pro', () => ({ isPro: () => mockState.pro }));
jest.mock('../store', () => ({
  libraryUnreadable: () => mockState.unreadable,
  libraryDamaged: () => mockState.damaged,
  // What an unreadable library looks like from outside: empty.
  getData: () => ({ tracks: [], playlists: [], smart: [] }),
  getSavedData: () => ({ tracks: mockSavedTracks, playlists: [], smart: [] }),
}));


beforeEach(() => { mockShared.length = 0; mockWrite.hold = null; mockState.pro = true; mockState.unreadable = false; mockState.damaged = 0; });

test('H2: no backup is shared while the saved library could not be read', async () => {
  mockState.unreadable = true;
  expect(await saveBackupFile()).toBe('unreadable');
  expect(mockShared).toEqual([]);
});

test('re-read H2: a library read with damaged rows left out is not backed up unless the user agrees', async () => {
  mockState.damaged = 2;
  mockSavedTracks.push({ id: 'kept', file: 'kept.mp3', rating: 4 } as Track);
  expect(await saveBackupFile()).toBe('damaged');
  expect(mockShared).toEqual([]);
  expect(await saveBackupFile(new Date(), true)).toBe('shared');
  mockSavedTracks.length = 0;
  expect(mockShared).toHaveLength(1);
});

test('M2: a refund that lands while the file is being written stops the share sheet', async () => {
  let release!: () => void;
  mockWrite.hold = new Promise(r => { release = r; });
  const saving = saveBackupFile();
  await new Promise(r => setTimeout(r, 0));
  mockState.pro = false;
  release();
  expect(await saving).toBe('pro');
  expect(mockShared).toEqual([]);
});

test('a normal save with Pro opens the share sheet', async () => {
  expect(await saveBackupFile()).toBe('shared');
  expect(mockShared).toHaveLength(1);
});

test('43bt: the backup carries the rating of a temporarily unavailable song', async () => {
  mockSavedTracks.push({ id: 'old', file: 'old.m4a', title: 'Old song', rating: 4,
    artist: null, albumArtist: null, album: null, duration: 180 } as Track);
  try {
    expect(await saveBackupFile()).toBe('shared');
    expect(JSON.parse(mockWrite.text).songs).toEqual([expect.objectContaining({ file: 'old.m4a', rating: 4 })]);
  } finally { mockSavedTracks.length = 0; }
});

test("L1: the file name carries the phone's own date, not UTC's", () => {
  expect(backupName(new Date(2026, 2, 1, 0, 15))).toBe('cratebox-library-2026-03-01.json');
  expect(backupName(new Date(2026, 1, 28, 23, 50))).toBe('cratebox-library-2026-02-28.json');
});

test('L1 re-read: in summer (UK clocks an hour ahead of UTC) a save just after midnight carries the new date', () => {
  // Pinned to Europe/London for this test, whatever the machine's own zone: at 00:15 in July, UTC is still yesterday.
  const was = process.env.TZ;
  process.env.TZ = 'Europe/London';
  try {
      expect(new Date(2026, 6, 1, 0, 15).getTimezoneOffset()).toBe(-60);
    expect(backupName(new Date(2026, 6, 1, 0, 15))).toBe('cratebox-library-2026-07-01.json');
  } finally {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  }
});

test('43bt: a restore keeps the songs that are missing from the folder just now', () => {
  const gone = { id: 'gone', file: 'g.mp3', size: 1, title: 'Gone', artist: null, albumArtist: null, album: null, trackNo: null, discNo: null,
    year: null, genre: null, duration: 100, art: null, playable: true, addedAt: 1, plays: 4, lastPlayed: null, rating: 3, unavailable: true } as Track;
  mockSavedTracks.splice(0, mockSavedTracks.length, gone);
  const text = makeBackup({ tracks: [], playlists: [], smart: [] });
  expect(planRestore(text).next.tracks).toEqual([gone]);
  mockSavedTracks.length = 0;
});
