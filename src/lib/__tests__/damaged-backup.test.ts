// Outside re-read 2026-11-24 (H2): the saved library read, but some rows were damaged and left out. The real store and
// the real Save path: no backup that quietly misses them, and a restore (which rewrites everything) clears the block.
import { act, renderHook } from '@testing-library/react-native';

import { saveBackupFile } from '../backup-file';
import { libraryDamaged, replaceLibrary, useNotices } from '../store';

const mockShared: string[] = [];
jest.mock('../db', () => ({
  loadAll: () => ({ tracks: [], playlists: [], smart: [], settings: jest.requireActual('../model').DEFAULT_SETTINGS }),
  loadProblem: () => 2,
  replaceAll: () => {},
}));
jest.mock('../pro', () => ({ isPro: () => true }));
jest.mock('../share', () => ({ shareText: async (_t: string, name: string) => { mockShared.push(name); return true; } }));

test('a library read with damaged rows left out is not backed up until a restore rewrites it', async () => {
  const notice = await renderHook(() => useNotices());
  expect(libraryDamaged()).toBe(2);
  expect(notice.result.current.problem).toBe(2);
  expect(await saveBackupFile()).toBe('damaged');
  expect(mockShared).toEqual([]);
  await act(() => { replaceLibrary({ tracks: [], playlists: [], smart: [] }); });
  expect(libraryDamaged()).toBe(0);
  expect(notice.result.current.problem).toBe(0); // 43ch: the notice about those rows goes with them
  expect(await saveBackupFile()).toBe('shared');
  expect(mockShared).toHaveLength(1);
});
