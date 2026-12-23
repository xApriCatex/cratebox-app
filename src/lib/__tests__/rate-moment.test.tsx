// When the Library brings up Apple's rating prompt (43fx, 41r), on the real screen: back on it after the second song was
// listened to. Never on opening the app, never after something went wrong, never twice, never once the Library was left.
/* eslint-disable @typescript-eslint/no-require-imports -- a fake's own parts are loaded inside it */
import { act, render } from '@testing-library/react-native';
import { AppState } from 'react-native';

import Library from '../../app/(tabs)/index';
import type { Track } from '../library';
import { blank, checkData } from '../model';
import { askOnLibrary, notePlay, noteTrouble, totalPlays } from '../rate';
import * as store from '../store';

const mockAsked = { n: 0 };
const mockFocus = { on: true, set: new Set<() => void>() };
const mockDb = { refuse: false, start: null as unknown };
const mockNow = { failed: false, set: new Set<() => void>() };
const mockScan = { busy: false, error: null as string | null, set: new Set<() => void>() };
const mockWait = { kind: undefined as string | undefined };
jest.mock('expo-store-review', () => ({ isAvailableAsync: async () => true, requestReview: async () => { mockAsked.n++; } }));
jest.mock('../db', () => {
  const write = () => { if (mockDb.refuse) throw new Error('database or disk is full'); };
  return { loadAll: () => mockDb.start ?? jest.requireActual('../model').blank(), loadProblem: () => 0, unreadRows: () => 0, checkWritable: write, putTracks: write, putSetting: write, batch: (f: () => void) => { write(); f(); }, delTracks: write, putPlaylists: write };
});
// useFocusEffect as the phone runs it: the effect runs while the screen is showing, and is undone when it is left.
jest.mock('expo-router', () => ({
  router: { push: () => {} },
  useFocusEffect: (run: () => undefined | (() => void)) => {
    const R = require('react');
    const [on, setOn] = R.useState(mockFocus.on);
    R.useEffect(() => { const l = () => setOn(mockFocus.on); mockFocus.set.add(l); return () => { mockFocus.set.delete(l); }; }, []);
    R.useEffect(() => (on ? run() : undefined), [on, run]);
  },
}));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('../../components/music', () => ({ Art: () => null, Icon: () => null, IconButton: () => null, PlayShuffle: () => null, SongList: () => null, runImport: () => {}, useFilesWait: () => mockWait.kind }));
jest.mock('../importer', () => ({ useScanProgress: () => {
  const R = require('react');
  return JSON.parse(R.useSyncExternalStore((l: () => void) => { mockScan.set.add(l); return () => { mockScan.set.delete(l); }; }, () => JSON.stringify({ busy: mockScan.busy, error: mockScan.error, done: 0, total: 0, checked: true, inboxStalled: false })));
} }));
jest.mock('../player', () => ({ useNow: () => {
  const R = require('react');
  return { failed: R.useSyncExternalStore((l: () => void) => { mockNow.set.add(l); return () => { mockNow.set.delete(l); }; }, () => mockNow.failed) };
} }));
jest.mock('../pro', () => ({ ...jest.requireActual('../pro-common'), isPro: () => false, usePro: () => ({ pro: false, saveWarning: false }) }));

const T = (id: string, plays = 0): Track => ({
  id, file: `${id}.mp3`, size: 1, title: id, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null,
  year: null, genre: null, duration: 200, art: null, playable: true, addedAt: 1, plays, lastPlayed: null, rating: 0,
});

let foreground = 'active';
Object.defineProperty(AppState, 'currentState', { get: () => foreground, configurable: true });
let toApp: ((s: string) => void)[] = [];

const later = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const show = (on: boolean) => act(async () => { mockFocus.on = on; mockFocus.set.forEach(l => l()); });
const comeBack = () => act(async () => { foreground = 'active'; toApp.forEach(f => f('active')); });
const used = () => store.getSavedData().settings.rateAsked;

/** The app as just opened, on the Library, on a phone with this many plays; `asked` is what an earlier run stored. */
async function open(plays: number, asked?: number) {
  mockDb.start = { ...blank(), tracks: [T('a', plays), T('b')], settings: { ...blank().settings, ...(asked === undefined ? {} : { rateAsked: asked }) } };
  await act(async () => { store.applyScan([T('x')], []); (store as unknown as { retryRead: () => boolean }).retryRead(); });
  await act(async () => { load(); });
  noteTrouble();
  return render(<Library />);
}
/** Puts the phone's stored library on screen, as a launch does. */
function load() {
  const next = mockDb.start as ReturnType<typeof blank>;
  store.applyScan(next.tracks, store.getSavedData().tracks.filter(t => !next.tracks.some(n => n.id === t.id)).map(t => t.id));
  Object.assign(store.getSavedData().settings, { rateAsked: next.settings.rateAsked });
}
/** A song listened to, as player.native.ts records it. */
const play = () => act(async () => {
  const before = totalPlays(store.getData().tracks);
  store.recordPlay('a');
  notePlay(before, store.getData().settings, n => store.setSetting('rateAsked', n));
});

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  toApp = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, f: (s: string) => void) => { toApp.push(f); return { remove: () => { toApp = toApp.filter(x => x !== f); } }; }) as never);
  mockAsked.n = 0; foreground = 'active'; mockFocus.on = true; mockFocus.set.clear();
  mockDb.refuse = false; mockNow.failed = false; mockScan.busy = false; mockScan.error = null; mockWait.kind = undefined;
});
afterEach(() => { jest.useRealTimers(); });
