// Outside re-read 2026-11-24 (H2): the saved library read, but some rows were damaged and left out. The real store and
// the real Save path: no backup that quietly misses them, even after a healthy restore merges into the library.
import { act, renderHook } from '@testing-library/react-native';

import { saveBackupFile } from '../backup-file';
import { libraryDamaged, replaceLibrary, useNotices } from '../store';

const mockShared: string[] = [];
jest.mock('../db', () => ({
  loadAll: () => ({ tracks: [], playlists: [], smart: [], settings: jest.requireActual('../model').DEFAULT_SETTINGS }),
  loadProblem: () => 2,
  unreadRows: () => 2,
  mergeAll: () => {},
}));
jest.mock('../pro', () => ({ isPro: () => true }));
jest.mock('../share', () => ({ shareText: async (_t: string, name: string) => { mockShared.push(name); return true; } }));

test('a restore keeps the damaged rows and an incomplete export still requires permission', async () => {
  const notice = await renderHook(() => useNotices());
  expect(libraryDamaged()).toBe(2);
  expect(notice.result.current.problem).toBe(2);
  expect(await saveBackupFile()).toBe('unreadable');
  expect(mockShared).toEqual([]);
  await act(() => { replaceLibrary({ tracks: [], playlists: [], smart: [] }); });
  expect(libraryDamaged()).toBe(2);
  expect(notice.result.current.problem).toBe(2);
  expect(await saveBackupFile(new Date(), true)).toBe('unreadable');
  expect(mockShared).toEqual([]);
  await act(() => { replaceLibrary({ tracks: [], playlists: [{ id: 'a', name: 'Road', items: [], createdAt: 1, updatedAt: 1 }], smart: [] }); });
  expect(await saveBackupFile()).toBe('damaged');
  expect(await saveBackupFile(new Date(), true)).toBe('shared');
  expect(mockShared).toHaveLength(1);
});
