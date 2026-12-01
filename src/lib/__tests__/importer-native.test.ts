import { scan } from '../importer.native';
import type { Track } from '../library';
import type { Tags } from '../tags';

const mockFiles: { name: string; size: number }[] = [];
jest.mock('expo-file-system', () => {
  class File {
    name: string; size: number; modificationTime = 1;
    constructor(name: string, size: number) { this.name = name; this.size = size; }
    open() { return { close() {} }; }
  }
  return {
    File,
    Directory: class {
      exists = false;
      list() { return mockFiles.map(f => new File(f.name, f.size)); }
    },
  };
});
jest.mock('../paths.native', () => {
  const { Directory } = jest.requireMock('expo-file-system');
  return { music: () => new Directory(), covers: () => new Directory() };
});
const mockTags = jest.fn<Promise<Tags>, []>();
jest.mock('../tags', () => ({ readTags: () => mockTags() }));
const mockStore = { tracks: [] as Track[], playlists: [] as string[] };
jest.mock('../store', () => ({
  getData: () => mockStore,
  getSavedData: () => mockStore,
  savedLibraryVersion: () => 0,
  libraryUnreadable: () => false,
  applyScan: (put: Track[], gone: string[], hide: string[] = []) => {
    mockStore.tracks = mockStore.tracks.filter(t => !gone.includes(t.id));
    mockStore.tracks = mockStore.tracks.map(t => hide.includes(t.id) ? { ...t, unavailable: true } : t);
    mockStore.playlists = mockStore.playlists.filter(id => !gone.includes(id));
    for (const row of put) {
      const i = mockStore.tracks.findIndex(t => t.id === row.id);
      if (i < 0) mockStore.tracks.push(row); else mockStore.tracks[i] = row;
    }
  },
}));

const track: Track = {
  id: 'old', file: 'old.wav', size: 100, title: 'Old song', artist: 'Artist', albumArtist: null, album: 'Album',
  trackNo: null, discNo: null, year: null, genre: null, duration: 180, art: null, playable: true,
  addedAt: 1, plays: 0, lastPlayed: null, rating: 0, tagsOk: true,
};
const tags: Tags = { title: track.title, artist: track.artist, albumArtist: null, album: track.album,
  trackNo: null, discNo: null, year: null, genre: null, duration: 180, cover: null, fromName: false };

beforeEach(() => {
  mockStore.tracks = [{ ...track }]; mockStore.playlists = ['old'];
  mockFiles.splice(0, mockFiles.length, { name: 'renamed.wav', size: 100 });
  mockTags.mockReset(); mockTags.mockResolvedValue(tags);
});

test('rename scan preserves history changed while tags are being read', async () => {
  mockTags.mockImplementationOnce(async () => {
    mockStore.tracks[0] = { ...mockStore.tracks[0], rating: 5, plays: 9, lastPlayed: 100,
      skips: 3, lastSkipped: 90, noShuffle: true };
    return tags;
  });
  expect(await scan()).toBe('ok');
  expect(mockStore.tracks[0]).toMatchObject({ id: 'old', file: 'renamed.wav', rating: 5, plays: 9,
    lastPlayed: 100, skips: 3, lastSkipped: 90, noShuffle: true });
  expect(mockStore.playlists).toEqual(['old']);
});

test('same name and size at a new path must pass tag identity before keeping history', async () => {
  mockStore.tracks[0] = { ...track, file: 'Old/01.wav', rating: 5, plays: 9 };
  mockFiles[0].name = 'New/01.wav';
  mockTags.mockResolvedValue({ ...tags, title: 'Different song', duration: 300 });
  expect(await scan()).toBe('ok');
  const [added] = mockStore.tracks.filter(t => !t.unavailable);
  expect(added).toMatchObject({ file: 'New/01.wav', title: 'Different song', plays: 0, rating: 0 });
  expect(added.id).not.toBe('old');
  expect(mockStore.tracks.find(t => t.id === 'old')).toMatchObject({ unavailable: true, rating: 5 });
  expect(mockStore.playlists).toEqual(['old']);
  expect(mockTags).toHaveBeenCalled();
});

test('a verified folder move preserves identity and playlist membership', async () => {
  mockStore.tracks[0] = { ...track, file: 'Old/01.wav', rating: 5, plays: 9 };
  mockFiles[0].name = 'New/01.wav';
  expect(await scan()).toBe('ok');
  expect(mockTags).toHaveBeenCalled();
  expect(mockStore.tracks[0]).toMatchObject({ id: 'old', file: 'New/01.wav', rating: 5, plays: 9 });
  expect(mockStore.playlists).toEqual(['old']);
});

test('a song removed during rename tag reading is not resurrected', async () => {
  mockTags.mockImplementationOnce(async () => {
    mockStore.tracks = []; mockStore.playlists = [];
    return tags;
  });
  expect(await scan()).toBe('ok');
  expect(mockStore.tracks).toEqual([]);
});

test('43dp: an old rename answer cannot overwrite a newer identity under the same id', async () => {
  mockTags.mockImplementationOnce(async () => {
    mockStore.tracks[0] = { ...track, file: 'newer.wav', mtime: 10 };
    return tags;
  });
  await scan();
  expect(mockStore.tracks[0]).toMatchObject({ id: 'old', file: 'newer.wav' });
});

test('43bt: a folder listing that omits a song leaves its playlist place and marks saved', async () => {
  mockStore.tracks[0] = { ...track, rating: 5 };
  mockFiles.length = 0;
  await scan();
  expect(mockStore.playlists).toEqual(['old']);
  expect(mockStore.tracks[0]).toMatchObject({ id: 'old', rating: 5, unavailable: true });
});
