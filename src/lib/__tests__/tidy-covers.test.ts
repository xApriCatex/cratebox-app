// APP-CHECKLIST 43dh: cover pictures are deleted only when every saved song was read cleanly. A song row that could
// not be read (left out of the library as damaged) may still use a cover, so any damage skips the whole tidy, and so
// does a scan that did not finish (covers it saved belong to songs not yet stored). Each skip says why.
import { tidyCovers } from '../importer.native';

const mockDeleted: string[] = [];
const mockState = { damaged: 0, covers: ['used.jpg', 'unused.jpg'], archived: false, saveBlocked: false };
jest.mock('expo-file-system', () => {
  class File {
    name: string;
    constructor(name: string) { this.name = name; }
    delete() { mockDeleted.push(this.name); }
  }
  return { File, Directory: class { exists = true; list() { return mockState.covers.map(n => new File(n)); } } };
});
jest.mock('../paths.native', () => {
  const { Directory } = jest.requireMock('expo-file-system');
  return { music: () => new Directory(), covers: () => new Directory() };
});
jest.mock('../tags', () => ({ readTags: jest.fn() }));
jest.mock('../store', () => ({
  getData: () => ({ tracks: [{ id: 'a', art: 'used.jpg' }], playlists: [] }),
  getSavedData: () => ({ tracks: [{ id: 'a', art: 'used.jpg' }, ...(mockState.archived ? [{ id: 'b', art: 'unused.jpg' }] : [])], playlists: [] }),
  libraryUnreadable: () => false,
  savingBlocked: () => mockState.saveBlocked,
  libraryDamaged: () => mockState.damaged,
  applyScan: jest.fn(),
}));

beforeEach(() => {
  mockDeleted.length = 0;
  Object.assign(mockState, { damaged: 0, archived: false, saveBlocked: false });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('43dh: a clean library after a finished scan removes only the unused cover', () => {
  tidyCovers('ok');
  expect(mockDeleted).toEqual(['unused.jpg']);
});

test('43dh: a damaged song row skips the whole tidy and says why', () => {
  mockState.damaged = 1;
  tidyCovers('ok');
  expect(mockDeleted).toEqual([]);
  expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/skipped/i), expect.anything());
});

test('43dh: a scan that did not finish skips the tidy', () => {
  tidyCovers('failed');
  expect(mockDeleted).toEqual([]);
});

test('43bt: a temporarily unavailable song still owns its cover', () => {
  mockState.archived = true;
  tidyCovers('ok');
  expect(mockDeleted).toEqual([]);
});

test('43dv: a failed save pauses cover cleanup', () => {
  mockState.saveBlocked = true;
  tidyCovers('ok');
  expect(mockDeleted).toEqual([]);
});
