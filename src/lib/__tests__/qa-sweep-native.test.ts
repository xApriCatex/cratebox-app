// QA sweep 2026-11-24 (reports/qa-sweep-2026-11-24-cratebox.md): the scanner, the delete and the import, run against an
// in-memory folder. Each test names the finding it pins down.
import fs from 'fs';
import path from 'path';

import { deleteSongFile, fileVersion, importFromFiles, importOpened, invalidateScan, listedCount, NOT_FROM_THERE, PICK_TYPES, PICKER_FAILED, scan } from '../importer.native';
import type { Track } from '../library';
import type { Tags } from '../tags';

const mockFs = new Map<string, { size: number; mtime: number | null; body?: string }>();
const mockPicked: string[] = [];
const mockInbox = { hold: null as Promise<void> | null };
// The phone's own Files picker, as expo-file-system's iOS side answers.
const mockPicker = { asked: null as null | { multipleFiles: boolean; mimeTypes: string[] }, fails: null as unknown };
jest.mock('expo', () => ({ requireOptionalNativeModule: (name: string) => (name !== 'FileSystem' ? null : { pickFileAsync: async (o: { multipleFiles: boolean; mimeTypes: string[] }) => {
  mockPicker.asked = o;
  if (mockPicker.fails) throw mockPicker.fails;
  return mockPicked.map(uri => ({ uri }));
} }) }));
jest.mock('expo-file-system', () => {
  const join = (parts: unknown[]) => parts.map(p => (typeof p === 'string' ? p : (p as { path: string }).path)).filter(Boolean).join('/');
  class File {
    path: string;
    constructor(...parts: unknown[]) { this.path = join(parts); }
    get uri() { return this.path; }
    get name() { return this.path.slice(this.path.lastIndexOf('/') + 1); }
    get exists() { return mockFs.has(this.path); }
    get size() { return mockFs.get(this.path)?.size ?? 0; }
    get modificationTime() { return mockFs.get(this.path)?.mtime ?? null; }
    open() { return { close() {} }; }
    delete() { if (!mockFs.delete(this.path)) throw new Error('no such file'); }
    async move(to: File) {
      if (this.path.includes('/Inbox/') && mockInbox.hold) await mockInbox.hold;
      const v = mockFs.get(this.path)!;
      mockFs.delete(this.path);
      mockFs.set(to.path, v);
      this.path = to.path;
    }
    async copy(to: File) { if (mockInbox.hold) await mockInbox.hold; mockFs.set(to.path, { ...mockFs.get(this.path)! }); }
    async write() {}
    async digest() { const v = mockFs.get(this.path); if (!v) throw new Error('no such file'); return `md5:${v.body ?? v.size}`; }
    static async pickFileAsync() { return { canceled: false, result: mockPicked.map(p => new File(p)) }; }
  }
  class Directory {
    path: string;
    constructor(...parts: unknown[]) { this.path = join(parts); }
    get uri() { return this.path; }
    get name() { return this.path.slice(this.path.lastIndexOf('/') + 1); }
    get exists() { return [...mockFs.keys()].some(k => k.startsWith(this.path + '/')); }
    create() {}
    delete() { for (const k of [...mockFs.keys()]) if (k.startsWith(this.path + '/')) mockFs.delete(k); }
    list() {
      const pre = this.path + '/';
      const out = new Map<string, File | Directory>();
      for (const k of mockFs.keys()) {
        if (!k.startsWith(pre)) continue;
        const rest = k.slice(pre.length);
        const i = rest.indexOf('/');
        if (i < 0) out.set(rest, new File(k)); else out.set(rest.slice(0, i) + '/', new Directory(pre + rest.slice(0, i)));
      }
      return [...out.values()];
    }
  }
  // Files hands its copies over in the app's own temporary folder, here "Inbox".
  return { File, Directory, Paths: { cache: { uri: 'Inbox' }, document: { parentDirectory: { uri: 'Home' } } } };
});
jest.mock('../paths.native', () => {
  const { Directory } = jest.requireMock('expo-file-system');
  return { music: () => new Directory('Music'), covers: () => new Directory('Covers'), dirUri: (d: { uri: string }) => d.uri };
});
const mockTags = jest.fn<Promise<Tags>, [string]>();
jest.mock('../tags', () => ({ readTags: (_h: unknown, name: string) => mockTags(name) }));
const mockStore = { tracks: [] as Track[], playlists: [] as string[], failWrites: false, version: 0 };
jest.mock('../store', () => ({
  getData: () => ({ ...mockStore, tracks: mockStore.tracks.filter(t => !t.unavailable) }),
  getSavedData: () => mockStore,
  savedLibraryVersion: () => mockStore.version,
  libraryUnreadable: () => false,
  savingBlocked: () => mockStore.failWrites,
  applyScan: (put: Track[], gone: string[], hide: string[] = []) => {
    if (mockStore.failWrites) throw new Error("Couldn't save the library");
    mockStore.tracks = mockStore.tracks.filter(t => !gone.includes(t.id));
    mockStore.tracks = mockStore.tracks.map(t => hide.includes(t.id) ? { ...t, unavailable: true } : t);
    mockStore.playlists = mockStore.playlists.filter(id => !gone.includes(id));
    for (const row of put) {
      const i = mockStore.tracks.findIndex(t => t.id === row.id);
      if (i < 0) mockStore.tracks.push(row); else mockStore.tracks[i] = row;
    }
  },
}));

const song: Track = {
  id: 'old', file: 'a.wav', size: 100, mtime: 1, title: 'Old song', artist: 'Artist', albumArtist: null, album: 'Album',
  trackNo: null, discNo: null, year: null, genre: null, duration: 180, art: null, playable: true,
  addedAt: 1, plays: 9, lastPlayed: 50, rating: 5, tagsOk: true,
};
const good: Tags = { title: song.title, artist: song.artist, albumArtist: null, album: song.album,
  trackNo: null, discNo: null, year: null, genre: null, duration: 180, cover: null, fromName: false };
const failed: Tags = { ...good, title: 'renamed', artist: null, album: null, duration: null, fromName: true, readFailed: true };

beforeEach(() => {
  mockFs.clear();
  mockPicked.length = 0;
  mockPicker.asked = null;
  mockPicker.fails = null;
  mockInbox.hold = null;
  mockStore.tracks = [{ ...song }];
  mockStore.playlists = ['old'];
  mockStore.failWrites = false;
  mockStore.version = 0;
  mockTags.mockReset();
  mockTags.mockResolvedValue(good);
});

test('43dy: a frozen Inbox move releases the scan but holds deletes until the move settles', async () => {
  jest.useFakeTimers();
  let release!: () => void;
  mockInbox.hold = new Promise<void>(r => { release = r; });
  try {
    mockFs.set('Music/Inbox/new.wav', { size: 20, mtime: 1 });
    mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
    const seen = await fileVersion(song);
    let answer: string | undefined;
    const initial = scan().then(outcome => { answer = outcome; });
    await jest.advanceTimersByTimeAsync(6500);
    expect(answer).toBe('failed');
    expect(await deleteSongFile(song, seen)).toBe('retry');
    expect(mockFs.has('Music/a.wav')).toBe(true);
    release();
    await initial;
    expect(await scan()).toBe('ok');
    expect(mockFs.has('Music/new.wav')).toBe(true);
  } finally {
    release();
    await jest.advanceTimersByTimeAsync(0);
    jest.useRealTimers();
  }
});

describe('C1: delete checks the file is still the one confirmed', () => {
  test('43br: a confirmation from before a folder or foreground change cannot delete after the new scan', async () => {
    mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
    const seen = await fileVersion(song);
    invalidateScan();
    expect(await deleteSongFile(song, seen)).toBe('retry');
    expect(mockFs.has('Music/a.wav')).toBe(true);
    await scan();
    expect(await deleteSongFile(song, seen)).toBe('changed');
    expect(mockFs.has('Music/a.wav')).toBe(true);
  });

  test('43dv: a failed library save stops a confirmed file deletion', async () => {
    mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
    const seen = await fileVersion(song);
    mockStore.failWrites = true;
    expect(await deleteSongFile(song, seen)).toBe('retry');
    expect(mockFs.has('Music/a.wav')).toBe(true);
  });
  test('43bg: a failed fresh fingerprint asks for another check and keeps the file', async () => {
    mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
    const seen = await fileVersion(song);
    const { File } = jest.requireMock('expo-file-system');
    jest.spyOn(File.prototype, 'digest').mockRejectedValueOnce(new Error('could not read file'));
    expect(await deleteSongFile(song, seen)).toBe('retry');
    expect(mockFs.has('Music/a.wav')).toBe(true);
  });
  test('43bg: a fingerprint that never answers puts a confirmed delete back on Try again', async () => {
    jest.useFakeTimers();
    try {
      mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
      const seen = await fileVersion(song);
      const { File } = jest.requireMock('expo-file-system');
      jest.spyOn(File.prototype, 'digest').mockReturnValueOnce(new Promise<string>(() => {}));
      const deletion = deleteSongFile(song, seen);
      await jest.advanceTimersByTimeAsync(6500);
      expect(await deletion).toBe('retry');
      expect(mockFs.has('Music/a.wav')).toBe(true);
    } finally { jest.useRealTimers(); }
  });
  test('a different recording now at the path is not deleted', async () => {
    mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
    const seen = await fileVersion(song); // Delete offered
    mockFs.set('Music/a.wav', { size: 300, mtime: 2 }); // replaced from a computer while the question was open
    expect(await deleteSongFile(song, seen)).toBe('changed');
    expect(mockFs.has('Music/a.wav')).toBe(true);
    expect(mockStore.tracks.map(t => t.id)).toEqual(['old']);
  });

  test('a song the library has since moved is not deleted by its old path', async () => {
    mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
    const seen = await fileVersion(song);
    mockStore.tracks = [{ ...song, file: 'b.wav' }];
    expect(await deleteSongFile(song, seen)).toBe('changed');
    expect(mockFs.has('Music/a.wav')).toBe(true);
  });

  test('the confirmed, unchanged file is deleted and the song leaves the library', async () => {
    mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
    expect(await deleteSongFile(song, await fileVersion(song))).toBe('ok');
    expect(mockFs.has('Music/a.wav')).toBe(false);
    expect(mockStore.tracks).toEqual([]);
  });

  test('re-read: a scan that rewrote the song under the same id while the question was open stops the delete', async () => {
    mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
    const seen = await fileVersion(song);
    mockFs.set('Music/a.wav', { size: 300, mtime: 2, body: 'B' }); // B copied over A
    mockStore.tracks = [{ ...song, size: 300, mtime: 2 }]; // the scan kept the id for the new file
    expect(await deleteSongFile(song, seen)).toBe('changed');
    expect(mockFs.has('Music/a.wav')).toBe(true);
  });

  test('re-read: a different recording with the same size and date is still told apart by its contents', async () => {
    mockFs.set('Music/a.wav', { size: 100, mtime: 1, body: 'A' });
    const seen = await fileVersion(song);
    mockFs.set('Music/a.wav', { size: 100, mtime: 1, body: 'B' });
    expect(await deleteSongFile(song, seen)).toBe('changed');
    expect(mockFs.has('Music/a.wav')).toBe(true);
  });

  test('re-read: a file whose date is unknown is never deleted on trust', async () => {
    mockStore.tracks = [{ ...song, mtime: null }];
    mockFs.set('Music/a.wav', { size: 100, mtime: null });
    const t = mockStore.tracks[0];
    expect(await deleteSongFile(t, await fileVersion(t))).toBe('retry');
    expect(mockFs.has('Music/a.wav')).toBe(true);
  });

  test('43ff: a row rewritten while the fingerprint was being taken stops the delete', async () => {
    mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
    const seen = await fileVersion(song);
    const { File } = jest.requireMock('expo-file-system');
    const real = File.prototype.digest;
    jest.spyOn(File.prototype, 'digest').mockImplementation(async function (this: unknown) {
      mockStore.tracks = [{ ...song, file: 'b.wav' }]; // a scan or a restore landed during the wait
      return real.call(this);
    });
    expect(await deleteSongFile(song, seen)).toBe('changed');
    expect(mockFs.has('Music/a.wav')).toBe(true);
  });
});

test('C5: a scan leaves non-audio files in Inbox alone and still moves songs out of it', async () => {
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  mockFs.set('Music/Inbox/booklet.pdf', { size: 5, mtime: 1 });
  mockFs.set('Music/Inbox/new.mp3', { size: 7, mtime: 1 });
  expect(await scan()).toBe('ok');
  expect(mockFs.has('Music/Inbox/booklet.pdf')).toBe(true);
  expect(mockFs.has('Music/new.mp3')).toBe(true);
});

test('C2: a rename whose tag read fails just now keeps the song, then pairs it once readable', async () => {
  mockFs.set('Music/renamed.wav', { size: 100, mtime: 1 });
  mockTags.mockResolvedValueOnce(failed);
  expect(await scan()).toBe('ok');
  expect(mockStore.tracks).toHaveLength(1);
  expect(mockStore.tracks[0]).toMatchObject({ id: 'old', plays: 9, rating: 5 });
  expect(mockStore.playlists).toEqual(['old']);
  expect(await scan()).toBe('ok'); // readable now
  expect(mockStore.tracks).toHaveLength(1);
  expect(mockStore.tracks[0]).toMatchObject({ id: 'old', file: 'renamed.wav', plays: 9, rating: 5 });
  expect(mockStore.playlists).toEqual(['old']);
});

describe('H1: history goes only to the same recording', () => {
  test('another recording copied over the same path is a new song', async () => {
    mockFs.set('Music/a.wav', { size: 300, mtime: 2 });
    mockTags.mockResolvedValue({ ...good, title: 'Replacement', artist: 'Someone else', duration: 300 });
    expect(await scan()).toBe('ok');
    const [added] = mockStore.tracks.filter(t => !t.unavailable);
    expect(added).toMatchObject({ file: 'a.wav', title: 'Replacement', plays: 0, rating: 0 });
    expect(added.id).not.toBe('old');
    expect(mockStore.tracks.find(t => t.id === 'old')).toMatchObject({ unavailable: true, rating: 5 });
    expect(mockStore.playlists).toEqual(['old']);
    mockFs.set('Music/a.wav', { size: 100, mtime: 3 });
    mockTags.mockResolvedValue(good);
    expect(await scan()).toBe('ok');
    expect(mockStore.tracks.filter(t => !t.unavailable)).toEqual([expect.objectContaining({ id: 'old', rating: 5 })]);
  });

  test('the same file with its title corrected in a tag editor keeps its history', async () => {
    mockFs.set('Music/a.wav', { size: 104, mtime: 2 });
    mockTags.mockResolvedValue({ ...good, title: 'Old Song (2019 mix)' });
    expect(await scan()).toBe('ok');
    expect(mockStore.tracks[0]).toMatchObject({ id: 'old', title: 'Old Song (2019 mix)', plays: 9, rating: 5 });
  });

  test('a replaced file that cannot be read just now changes nothing until it can', async () => {
    mockFs.set('Music/a.wav', { size: 300, mtime: 2 });
    mockTags.mockResolvedValue(failed);
    expect(await scan()).toBe('ok');
    expect(mockStore.tracks[0]).toMatchObject({ id: 'old', title: 'Old song', size: 100, plays: 9 });
  });

  test('two equally good copies after a move: the history is kept, on the same copy whatever the listing order', async () => {
    for (const order of [['Two', 'Three'], ['Three', 'Two']]) {
      mockFs.clear();
      mockStore.tracks = [{ ...song, file: 'One/01.wav' }];
      mockStore.playlists = ['old'];
      for (const d of order) mockFs.set(`Music/${d}/01.wav`, { size: 100, mtime: 1 });
      expect(await scan()).toBe('ok');
      expect(mockStore.tracks).toHaveLength(2);
      const kept = mockStore.tracks.filter(t => t.id === 'old');
      expect(kept).toHaveLength(1);
      expect(kept[0]).toMatchObject({ file: 'Three/01.wav', plays: 9, rating: 5 });
      expect(mockStore.playlists).toEqual(['old']);
    }
  });

  test('re-read: correcting both the title and the artist in a tag editor keeps the history', async () => {
    mockFs.set('Music/a.wav', { size: 108, mtime: 2 });
    mockTags.mockResolvedValue({ ...good, title: 'Proper Title', artist: 'Proper Artist' });
    expect(await scan()).toBe('ok');
    expect(mockStore.tracks[0]).toMatchObject({ id: 'old', title: 'Proper Title', plays: 9, rating: 5 });
  });

  test('re-read: renaming an untagged song keeps its history', async () => {
    const untagged = { ...song, file: 'Old name.wav', title: 'Old name', artist: null, album: null, size: 200_000 };
    mockStore.tracks = [untagged];
    mockFs.set('Music/New name.wav', { size: 200_000, mtime: 1 });
    mockTags.mockResolvedValue({ ...good, title: 'New name', artist: null, album: null, fromName: true });
    expect(await scan()).toBe('ok');
    expect(mockStore.tracks).toHaveLength(1);
    expect(mockStore.tracks[0]).toMatchObject({ id: 'old', file: 'New name.wav', plays: 9 });
  });

  test('re-read: a renamed song whose tags never read keeps its history when its exact size is not a coincidence', async () => {
    mockStore.tracks = [{ ...song, file: 'x.wav', size: 300_000, tagsOk: false }];
    mockFs.set('Music/y.wav', { size: 300_000, mtime: 1 });
    mockTags.mockResolvedValue(failed);
    expect(await scan()).toBe('ok');
    expect(mockStore.tracks).toHaveLength(1);
    expect(mockStore.tracks[0]).toMatchObject({ id: 'old', plays: 9 });
    expect(mockStore.playlists).toEqual(['old']);
  });
});

test('Rebuild library: a failed re-read keeps the good tags instead of the file name', async () => {
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  mockTags.mockResolvedValue(failed);
  expect(await scan(true)).toBe('ok');
  expect(mockStore.tracks[0]).toMatchObject({ id: 'old', title: 'Old song', tagsOk: true });
});

test('M6: a file whose bytes are not audio is listed as not playable', async () => {
  mockStore.tracks = [];
  mockFs.set('Music/notes.mp3', { size: 40, mtime: 1 });
  mockTags.mockResolvedValue({ ...good, notAudio: true });
  expect(await scan()).toBe('ok');
  expect(mockStore.tracks[0]).toMatchObject({ file: 'notes.mp3', playable: false });
});

test('H11: a copied song the library could not take in is not reported as added', async () => {
  mockStore.tracks = [];
  mockFs.set('Elsewhere/new.mp3', { size: 7, mtime: 1 });
  mockPicked.push('Elsewhere/new.mp3');
  mockStore.failWrites = true;
  const r = await importFromFiles();
  expect(r).toMatchObject({ added: 1, outcome: 'failed' });
  expect(mockFs.has('Music/new.mp3')).toBe(true);
  expect(mockFs.has('Elsewhere/new.mp3')).toBe(true); // the person's own file, not a copy of ours: never deleted
});

test('re-read H11: a scan that finished but left the copy out (it could not be read yet) does not count it as listed', async () => {
  // A missing old song of the same size makes the new copy a possible rename; its tags can't be read just now.
  mockStore.tracks = [{ ...song, file: 'gone.mp3', size: 7 }];
  mockFs.set('Elsewhere/new.mp3', { size: 7, mtime: 1 });
  mockPicked.push('Elsewhere/new.mp3');
  mockTags.mockResolvedValue(failed);
  const r = await importFromFiles();
  expect(r).toMatchObject({ added: 1, files: ['new.mp3'], outcome: 'ok', listed: 0 });
  // Once it reads, the next scan lists it and the count follows.
  mockTags.mockResolvedValue(good);
  expect(await scan()).toBe('ok');
  expect(listedCount(r.files)).toBe(1);
});

test('re-read H11: a normal import lists what it copied', async () => {
  mockStore.tracks = [];
  mockFs.set('Elsewhere/new.mp3', { size: 7, mtime: 1 });
  mockPicked.push('Elsewhere/new.mp3');
  const r = await importFromFiles();
  expect(r).toMatchObject({ added: 1, outcome: 'ok', listed: 1 });
});

test('43dp: a folder change during the app\'s own scan is looked at again, and a rebuild stays a rebuild', async () => {
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  mockTags.mockImplementationOnce(async () => {
    invalidateScan(); // the folder watcher hears the app's own copy, part-way through
    return good;
  });
  mockTags.mockResolvedValue({ ...good, title: 'Rebuilt' });
  expect(await scan(true)).toBe('ok');
  expect(mockStore.tracks[0].title).toBe('Rebuilt');
});

test('43dp: a folder that never stops changing ends the scan as not finished, without spinning', async () => {
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  mockTags.mockImplementation(async () => { invalidateScan(); return good; });
  expect(await scan(true)).toBe('failed');
  expect(mockTags.mock.calls.length).toBeLessThanOrEqual(4);
});

test('H11: an import whose own copy wakes the folder watcher still lists the song', async () => {
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  mockPicked.push('Elsewhere/new.wav');
  mockFs.set('Elsewhere/new.wav', { size: 20, mtime: 1 });
  mockTags.mockImplementationOnce(async () => { invalidateScan(); return { ...good, title: 'New' }; });
  mockTags.mockResolvedValue({ ...good, title: 'New' });
  expect(await importFromFiles()).toMatchObject({ added: 1, listed: 1, outcome: 'ok' });
});

test('43dv: a file deleted while the library cannot save is reported as gone, never as a failed delete', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  const { File } = jest.requireMock('expo-file-system');
  const real = File.prototype.delete;
  await scan();
  const seen = await fileVersion(mockStore.tracks[0]);
  jest.spyOn(File.prototype, 'delete').mockImplementation(function (this: unknown) { real.call(this); mockStore.failWrites = true; });
  expect(await deleteSongFile(mockStore.tracks[0], seen)).toBe('failed');
  expect(mockFs.has('Music/a.wav')).toBe(false);
});

test('43br: a scan that did not finish keeps deletes on Try again until one does', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  expect(await scan()).toBe('ok');
  const seen = await fileVersion(mockStore.tracks[0]);
  mockFs.set('Music/b.wav', { size: 20, mtime: 1 });
  mockStore.failWrites = true;
  expect(await scan()).toBe('failed');
  mockStore.failWrites = false;
  expect(await deleteSongFile(mockStore.tracks[0], seen)).toBe('retry');
  expect(mockFs.has('Music/a.wav')).toBe(true);
});

test('43ff: a restore while the fingerprint is being taken stops the delete', async () => {
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  expect(await scan()).toBe('ok');
  const t = mockStore.tracks[0];
  const seen = await fileVersion(t);
  const { File } = jest.requireMock('expo-file-system');
  const real = File.prototype.digest;
  jest.spyOn(File.prototype, 'digest').mockImplementation(async function (this: unknown) { mockStore.version++; return real.call(this); });
  expect(await deleteSongFile(t, seen)).toBe('changed');
  expect(mockFs.has('Music/a.wav')).toBe(true);
});

test('43bt: a missing song whose file is back returns with its history, as one song', async () => {
  mockStore.tracks = [{ ...song, unavailable: true }];
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  expect(await scan()).toBe('ok');
  expect(mockStore.tracks).toEqual([expect.objectContaining({ id: 'old', plays: 9, rating: 5 })]);
  expect(mockStore.tracks[0].unavailable).toBeFalsy();
});

test('43bt: another recording with the same size and date at a missing song\'s path does not take its history', async () => {
  mockStore.tracks = [{ ...song, unavailable: true }];
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  mockTags.mockResolvedValue({ ...good, title: 'Replacement', artist: 'Someone else', duration: 300 });
  expect(await scan()).toBe('ok');
  const shown = mockStore.tracks.filter(t => !t.unavailable);
  expect(shown).toEqual([expect.objectContaining({ title: 'Replacement', plays: 0, rating: 0 })]);
  expect(shown[0].id).not.toBe('old');
  expect(mockStore.tracks.find(t => t.id === 'old')).toMatchObject({ unavailable: true, rating: 5 });
});

test('43bt: the song saved as in the folder is matched first, so the old recording copied back is one song again', async () => {
  // The order the store keeps after a replacement: the shown song first, the hidden one after it.
  const here = { ...song, id: 'here', size: 300, mtime: 2, title: 'Replacement', artist: 'Someone else', duration: 300, plays: 0, rating: 0 };
  mockStore.tracks = [here, { ...song, unavailable: true }];
  mockFs.set('Music/a.wav', { size: 100, mtime: 3 });
  expect(await scan()).toBe('ok');
  expect(mockStore.tracks.filter(t => !t.unavailable)).toEqual([expect.objectContaining({ id: 'old', rating: 5 })]);
  expect(mockStore.tracks.find(t => t.id === 'here')).toMatchObject({ unavailable: true });
});

test('43hk: giving up before Files answers discards its temporary copy', async () => {
  mockFs.set('Inbox/late.mp3', { size: 7, mtime: 1 });
  mockPicked.push('Inbox/late.mp3');
  let cancelled = false;
  const pending = importFromFiles(() => cancelled);
  cancelled = true;
  expect(await pending).toMatchObject({ added: 0 });
  expect(mockFs.has('Music/late.mp3')).toBe(false);
  expect(mockFs.has('Inbox/late.mp3')).toBe(false);
});

test('43hk: a cancelled cloud copy cannot publish over a retry', async () => {
  mockFs.set('Inbox/slow.mp3', { size: 7, mtime: 1 });
  mockPicked.push('Inbox/slow.mp3');
  let release!: () => void;
  mockInbox.hold = new Promise<void>(resolve => { release = resolve; });
  let cancelled = false;
  const slow = importFromFiles(() => cancelled);
  await Promise.resolve();
  cancelled = true;
  mockInbox.hold = null;
  mockPicked.length = 0;
  mockPicked.push('Inbox/retry.mp3');
  mockFs.set('Inbox/retry.mp3', { size: 9, mtime: 1 });
  expect(await importFromFiles()).toMatchObject({ added: 1 });
  release();
  expect(await slow).toMatchObject({ added: 0 });
  expect(mockFs.has('Music/retry.mp3')).toBe(true);
  expect([...mockFs.keys()].some(k => k.endsWith('slow.mp3'))).toBe(false);
});

// ---- the first five minutes (2026-12-24): the picker and songs opened from another app ----

test('the picker is asked for types iOS knows, as MIME types: Apple type names there are not read at all', async () => {
  await importFromFiles();
  expect(mockPicker.asked).toEqual({ multipleFiles: true, mimeTypes: PICK_TYPES });
  // expo-file-system's own iOS code: these wildcards it maps itself, anything else goes to UTType(mimeType:).
  const swift = fs.readFileSync(path.join(__dirname, '../../../node_modules/expo-file-system/ios/FilePickingUtils.swift'), 'utf8');
  const wild = [...swift.matchAll(/case "([a-z*]+\/\*)"/g)].map(m => m[1]);
  expect(wild).toEqual(expect.arrayContaining(['*/*', 'audio/*']));
  expect(swift).toMatch(/UTType\(mimeType: /);
  for (const t of PICK_TYPES) expect(wild.includes(t) || /^(audio|video)\/[a-z0-9.+-]+$/.test(t)).toBe(true);
  // Every file: a song is never greyed out for what the app it lies in (Google Drive, Dropbox) calls it.
  expect(PICK_TYPES).toContain('*/*');
});

test('what is no song is left out with its reason, and an album still in a .zip with what to do about it', async () => {
  mockStore.tracks = [];
  for (const n of ['booklet.pdf', 'Album.ZIP', 'song.mp3']) { mockFs.set(`Elsewhere/${n}`, { size: 9, mtime: 1 }); mockPicked.push(`Elsewhere/${n}`); }
  expect(await importFromFiles()).toMatchObject({ picked: 3, added: 1, listed: 1, skipped: ['booklet.pdf: not an audio file',
    'Album.ZIP: a packed folder. Tap it in the Files app to unpack it, then choose the songs'] });
  expect(mockStore.tracks.map(t => t.file)).toEqual(['song.mp3']);
});

test('a picker closed again adds nothing and is no failure; one that breaks is a failure in words', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockPicker.fails = Object.assign(new Error('File picking was cancelled by the user'), { code: 'ERR_FILE_PICKING_CANCELLED' });
  expect(await importFromFiles()).toMatchObject({ picked: 0, added: 0, skipped: [], outcome: 'ok' });
  mockPicker.fails = Object.assign(new Error('Missing view controller'), { code: 'ERR_MISSING_VIEW_CONTROLLER' });
  await expect(importFromFiles()).rejects.toMatchObject({ ours: true, message: PICKER_FAILED });
});

test('an import names the songs the iPhone can\'t play: by type, and by a name that is not true', async () => {
  mockStore.tracks = [];
  for (const n of ['a.mp3', 'b.wma', 'c.mp3']) { mockFs.set(`Elsewhere/${n}`, { size: n.length + n.charCodeAt(0), mtime: 1 }); mockPicked.push(`Elsewhere/${n}`); }
  mockTags.mockImplementation(async name => ({ ...good, title: name, notAudio: name === 'c.mp3' }));
  const r = await importFromFiles();
  expect(r).toMatchObject({ picked: 3, added: 3, listed: 3, skipped: [], outcome: 'ok' });
  expect([...r.cantPlay].sort()).toEqual(['b.wma', 'c.mp3']);
});

const none = { skipped: [], cantPlay: [], outcome: 'ok' };
test('opened from another app: a copy iOS left in the Inbox is taken in and counted, by this scan or the one at the start', async () => {
  mockStore.tracks = [];
  mockFs.set('Music/Inbox/New song.mp3', { size: 7, mtime: 1 });
  expect(await importOpened(['Music/Inbox/New%20song.mp3'.replace('%20', ' ')])).toMatchObject({ ...none, picked: 1, added: 1, listed: 1 });
  expect(mockStore.tracks.map(t => t.file)).toEqual(['New song.mp3']);
  mockFs.set('Music/Inbox/two.wma', { size: 8, mtime: 1 });
  await scan(); // as the app opened
  expect(await importOpened(['Music/Inbox/two.wma'])).toMatchObject({ added: 1, listed: 1, cantPlay: ['two.wma'] });
});

test('opened where it lies (Files): copied in, the original stays', async () => {
  mockStore.tracks = [];
  mockFs.set('iCloud/New.mp3', { size: 7, mtime: 1 });
  expect(await importOpened(['iCloud/New.mp3'])).toMatchObject({ ...none, picked: 1, added: 1, listed: 1 });
  expect(mockFs.has('iCloud/New.mp3')).toBe(true);
  expect(mockFs.has('Music/New.mp3')).toBe(true);
});

test('opened where it lies and iOS won\'t let it be read: nothing is claimed, and the person is told what works', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockStore.tracks = [];
  const { File } = jest.requireMock('expo-file-system');
  const spy = jest.spyOn(File.prototype, 'copy').mockRejectedValue(new Error('not permitted'));
  const r = await importOpened(['iCloud/New.mp3']);
  spy.mockRestore();
  expect(r).toMatchObject({ picked: 1, added: 0, listed: 0, skipped: [`New.mp3: ${NOT_FROM_THERE}`] });
});

test('opened from Cratebox\'s own folder: left as it is, never a second copy', async () => {
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  expect(await importOpened(['Music/a.wav'])).toMatchObject({ ...none, picked: 1, added: 0 });
  expect([...mockFs.keys()]).toEqual(['Music/a.wav']);
});

test('opened, but the Inbox could not be emptied or the library not saved: not called added; a booklet is named as no song', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockStore.tracks = [];
  mockFs.set('Music/Inbox/New.mp3', { size: 7, mtime: 1 });
  // Out of the Inbox and in the folder, but not in the library: "copied, not listed yet", with Try again (tellImport).
  mockStore.failWrites = true;
  expect(await importOpened(['Music/Inbox/New.mp3'])).toMatchObject({ added: 1, files: ['New.mp3'], listed: 0, skipped: [], outcome: 'failed' });
  mockStore.failWrites = false;
  mockFs.set('Music/Inbox/Stuck.mp3', { size: 9, mtime: 1 });
  const { File } = jest.requireMock('expo-file-system');
  const spy = jest.spyOn(File.prototype, 'move').mockRejectedValue(new Error('busy'));
  expect(await importOpened(['Music/Inbox/Stuck.mp3'])).toMatchObject({ added: 0, listed: 0, skipped: [expect.stringMatching(/^Stuck\.mp3: couldn't be taken in just now/)] });
  spy.mockRestore();
  mockFs.set('Music/Inbox/booklet.pdf', { size: 7, mtime: 1 });
  expect(await importOpened(['Music/Inbox/booklet.pdf'])).toMatchObject({ added: 0, skipped: ['booklet.pdf: not an audio file'] });
  expect(mockFs.has('Music/Inbox/booklet.pdf')).toBe(true);
});

test('opened through the Inbox, music by name only: judged by the library\'s own row, by this scan or the one at the start', async () => {
  mockStore.tracks = [];
  mockTags.mockImplementation(async name => ({ ...good, title: name, notAudio: true }));
  mockFs.set('Music/Inbox/broken.mp3', { size: 7, mtime: 1 });
  expect(await importOpened(['Music/Inbox/broken.mp3'])).toMatchObject({ added: 1, listed: 1, cantPlay: ['broken.mp3'], skipped: [] });
  mockFs.set('Music/Inbox/early.mp3', { size: 8, mtime: 1 });
  await scan(); // as the app opened
  expect(await importOpened(['Music/Inbox/early.mp3'])).toMatchObject({ added: 1, listed: 1, cantPlay: ['early.mp3'], skipped: [] });
});

test('opened through the Inbox under a name already taken: followed to the name it got, never mixed up with the other song', async () => {
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 }); // the library's own, which plays
  mockTags.mockImplementation(async name => ({ ...good, title: name, notAudio: name === 'a 2.wav' }));
  mockFs.set('Music/Inbox/a.wav', { size: 7, mtime: 2 });
  expect(await importOpened(['Music/Inbox/a.wav'])).toMatchObject({ added: 1, files: ['a 2.wav'], listed: 1, cantPlay: ['a 2.wav'], skipped: [] });
});

test('opened from Cratebox\'s own folder: "already in your library" only when a row says so', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  // Listed: true even when this check of the folder fails.
  mockFs.set('Music/a.wav', { size: 100, mtime: 1 });
  mockFs.set('Music/new.mp3', { size: 7, mtime: 1 });
  mockStore.failWrites = true;
  expect(await importOpened(['Music/a.wav'])).toMatchObject({ added: 0, skipped: [] });
  // Not listed: the check failed, or it finished and had to leave the song out.
  expect(await importOpened(['Music/new.mp3'])).toMatchObject({ added: 0, listed: 0, skipped: [expect.stringMatching(/^new\.mp3: is in Cratebox's folder, but the library couldn't take it in/)] });
  mockStore.failWrites = false;
  mockStore.tracks = [{ ...song, file: 'gone.mp3', size: 7 }];
  mockTags.mockResolvedValue(failed);
  expect(await importOpened(['Music/new.mp3'])).toMatchObject({ outcome: 'ok', added: 0, skipped: [expect.stringMatching(/^new\.mp3: is in Cratebox's folder/)] });
  // No song at all, and no file at all.
  mockFs.set('Music/booklet.pdf', { size: 7, mtime: 1 });
  expect(await importOpened(['Music/booklet.pdf'])).toMatchObject({ added: 0, skipped: ['booklet.pdf: not an audio file'] });
  expect(await importOpened(['Music/vanished.mp3', 'Music/Inbox/vanished.mp3'])).toMatchObject({ added: 0, listed: 0,
    skipped: [expect.stringMatching(/^vanished\.mp3: couldn't be found/), expect.stringMatching(/^vanished\.mp3: couldn't be found/)] });
});
