import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text } from 'react-native';

import RootLayout from '../../app/_layout';
import NotFound from '../../app/+not-found';
import ProScreen from '../../app/pro';
import QueuePage from '../../app/queue';
import SmartEdit from '../../app/smart-edit';
import { Missing } from '../../components/detail';
import { createPlaylist } from '../store';

const mockRoute: { name: string; page: () => ReactNode; busy: boolean } = {
  name: 'queue', page: () => <QueuePage />, busy: false,
};
jest.mock('expo-router', () => ({
  DefaultTheme: { colors: {} }, DarkTheme: { colors: {} },
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
  router: { replace: jest.fn() },
  useLocalSearchParams: () => ({}),
  Stack: Object.assign(
    ({ screenLayout }: { screenLayout?: (p: { children: ReactNode; options: object; route: object }) => ReactNode }) => {
      const children = mockRoute.page();
      return screenLayout?.({ children, options: { headerShown: false }, route: { name: mockRoute.name } }) ?? children;
    },
    { Screen: () => null },
  ),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../../components/music', () => ({ IconButton: () => null, Art: () => null, PlayShuffle: () => null }));
jest.mock('../importer', () => ({
  useScanProgress: () => ({ checked: true, busy: mockRoute.busy }),
  scan: () => Promise.resolve('ok'), tidyCovers: jest.fn(), watchFolder: () => jest.fn(),
  invalidateScan: jest.fn(),
}));
jest.mock('../player', () => ({ startPlayer: jest.fn() }));
const mockPaywall = { pro: false, price: null as string | null, product: 'loading' };
jest.mock('../pro', () => ({
  ...jest.requireActual('../pro-common'), startPro: jest.fn(), usePro: () => mockPaywall,
  loadPrice: jest.fn(), checkIfUnsure: jest.fn(),
}));
jest.mock('../share', () => ({ sweepShares: jest.fn() }));
jest.mock('../db', () => {
  const db = { refuse: true, readRefused: true };
  const write = () => { if (db.refuse) throw new Error('disk full'); };
  const loadAll = () => {
    if (db.readRefused) throw new Error('library unavailable');
    return jest.requireActual('../model').blank();
  };
  return { db, loadAll, loadProblem: () => 0, unreadRows: () => 0, putPlaylist: write, checkWritable: write };
});

test('43bm: the existing save warning follows a failed write and an unread library to empty, missing and locked routes', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  const db = jest.requireMock('../db').db;
  const route = await render(<RootLayout />);
  const branches = [
    { name: 'queue', page: () => <QueuePage />, text: /queue is empty/i },
    { name: 'smart-edit', page: () => <SmartEdit />, text: /smart playlists are part of/i },
    { name: '+not-found', page: () => <NotFound />, text: /page not found/i },
    { name: 'playlist/[id]', page: () => <Missing text="This playlist isn't here." />, text: /playlist isn't here/i },
    { name: 'settings', page: () => <Text>Settings</Text>, text: /^Settings$/ },
  ];
  async function checkRoutes(warning: RegExp) {
    for (const { name, page, text } of branches) {
      Object.assign(mockRoute, { name, page });
      await route.rerender(<RootLayout />);
      expect(screen.getByText(text)).toBeOnTheScreen();
      expect(screen.getByText(warning)).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
    }
  }
  await checkRoutes(/couldn't open your library/i);
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByText(/couldn't open your library/i)).toBeOnTheScreen();
  db.readRefused = false;
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.queryByText(/couldn't open your library/i)).toBeNull();
  await act(() => { expect(() => createPlaylist('Road')).toThrow(/couldn't save/i); });
  await checkRoutes(/couldn't save/i);
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByText(/couldn't save/i)).toBeOnTheScreen();
  db.refuse = false;
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.queryByText(/couldn't save/i)).toBeNull();
}, 20_000);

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

test('43bj: the paywall only shows a Buy button for a ready price', async () => {
  mockRoute.page = () => <ProScreen />;
  const route = await render(<RootLayout />);
  expect(screen.queryByRole('button', { name: /Get Pro/ })).toBeNull();
  expect(screen.getByText(/Getting the price/)).toBeOnTheScreen();
  Object.assign(mockPaywall, { price: '4.99', product: 'ready' });
  await route.rerender(<RootLayout />);
  expect(screen.getByRole('button', { name: 'Get Pro for 4.99' })).toBeOnTheScreen();
  Object.assign(mockPaywall, { price: null, product: 'failed' });
  await route.rerender(<RootLayout />);
  expect(screen.queryByRole('button', { name: /Get Pro/ })).toBeNull();
  expect(screen.getByText(/Couldn't get the price/)).toBeOnTheScreen();
});
