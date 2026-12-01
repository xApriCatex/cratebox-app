import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text } from 'react-native';

import RootLayout from '../../app/_layout';
import { Missing } from '../../components/detail';
import { createPlaylist } from '../store';

const mockRoute: { name: string; page: () => ReactNode; busy: boolean } = {
  name: 'queue', page: () => <Text>Queue is empty</Text>, busy: false,
};
jest.mock('expo-router', () => ({
  DefaultTheme: { colors: {} }, DarkTheme: { colors: {} },
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
  router: { replace: jest.fn() },
  Stack: Object.assign(
    ({ screenLayout }: { screenLayout?: (p: { children: ReactNode; options: object; route: object }) => ReactNode }) => {
      const children = mockRoute.page();
      return screenLayout?.({ children, options: { headerShown: false }, route: { name: mockRoute.name } }) ?? children;
    },
    { Screen: () => null },
  ),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../../components/music', () => ({ IconButton: () => null, Art: () => null, PlayShuffle: () => null }));
jest.mock('../importer', () => ({
  useScanProgress: () => ({ checked: true, busy: mockRoute.busy }),
  scan: () => Promise.resolve('ok'), tidyCovers: jest.fn(), watchFolder: () => jest.fn(),
  invalidateScan: jest.fn(),
}));
jest.mock('../player', () => ({ startPlayer: jest.fn() }));
jest.mock('../pro', () => ({ startPro: jest.fn(), usePro: () => ({ pro: false }) }));
jest.mock('../share', () => ({ sweepShares: jest.fn() }));
jest.mock('../db', () => {
  const db = { refuse: true };
  const write = () => { if (db.refuse) throw new Error('disk full'); };
  return { db, loadAll: () => jest.requireActual('../model').blank(), loadProblem: () => 0, putPlaylist: write, checkWritable: write };
});

test('43bm: the existing save warning follows a failed write to an empty or missing route, and Try again clears it', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  const db = jest.requireMock('../db').db;
  const route = await render(<RootLayout />);
  await act(() => { expect(() => createPlaylist('Road')).toThrow(/couldn't save/i); });
  expect(screen.getByText(/couldn't save/i)).toBeOnTheScreen();
  mockRoute.name = 'playlist/[id]';
  mockRoute.page = () => <Missing text="This playlist isn't here." />;
  await route.rerender(<RootLayout />);
  expect(screen.getByText("This playlist isn't here.")).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByText(/couldn't save/i)).toBeOnTheScreen();
  db.refuse = false;
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.queryByText(/couldn't save/i)).toBeNull();
});

test('43bs: a later folder scan puts a missing screen back into loading until it answers', async () => {
  mockRoute.page = () => <Missing text="This album isn't here." />;
  mockRoute.busy = true;
  const route = await render(<RootLayout />);
  expect(screen.queryByRole('button', { name: 'Go to Library' })).toBeNull();
  expect(screen.queryByText("This album isn't here.")).toBeNull();
  mockRoute.busy = false;
  await route.rerender(<RootLayout />);
  expect(screen.getByText("This album isn't here.")).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Go to Library' })).toBeOnTheScreen();
});
