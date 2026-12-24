// When the Library brings up Apple's rating prompt (43fx, 41r), on the real screen: back on it after the second song was
// listened to. Never on opening the app, never after something went wrong, never twice, never once the Library was left.
/* eslint-disable @typescript-eslint/no-require-imports -- a fake's own parts are loaded inside it */
import { act, render } from '@testing-library/react-native';
import { ActionSheetIOS, Alert, AppState } from 'react-native';

import Library from '../../app/(tabs)/index';
import { confirm, menu, notify } from '../../components/confirm';
import type { Track } from '../library';
import { FRESH_MS, notePlay, noteTrouble } from '../rate';
import * as store from '../store';

jest.setTimeout(20_000); // the first test draws the whole screen for the first time: over 5 s on a busy PC
const mockAsked = { n: 0, refuses: false };
const mockFocus = { on: true, set: new Set<() => void>() };
const mockDb = { refuse: false };
const mockNow = { failed: false, set: new Set<() => void>() };
const mockScan = { busy: false, error: null as string | null, set: new Set<() => void>() };
const mockWait = { kind: undefined as string | undefined };
jest.mock('expo-store-review', () => ({ isAvailableAsync: async () => true, requestReview: async () => { if (mockAsked.refuses) throw new Error('no window'); mockAsked.n++; } }));
jest.mock('../db', () => {
  const write = () => { if (mockDb.refuse) throw new Error('database or disk is full'); };
  return { loadAll: () => jest.requireActual('../model').blank(), loadProblem: () => 0, unreadRows: () => 0, checkWritable: write,
    putTracks: write, delTracks: write, putPlaylists: write, putSetting: write, batch: (f: () => void) => { write(); f(); } };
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
jest.mock('../../components/music', () => ({ Art: () => null, Icon: () => null, IconButton: () => null, PlayShuffle: () => null, SongList: () => null, runImport: () => {}, useFilesWait: () => mockWait.kind, useNothingPicked: () => false }));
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
const leave = () => act(async () => { foreground = 'background'; toApp.forEach(f => f('background')); });
const comeBack = () => act(async () => { foreground = 'active'; toApp.forEach(f => f('active')); });
const used = () => store.getSavedData().settings.rateAsked;

/** The app as just opened, on the Library, on a phone with this many plays; `asked` is what an earlier run stored. */
async function open(plays: number, asked?: number) {
  store.applyScan([T('a', plays), T('b')], []);
  store.setSetting('rateAsked', asked as number);
  noteTrouble(); // no play counted in this run yet
  await render(<Library />);
}
/** A song listened to, as player.native.ts records it. */
const play = () => act(async () => {
  store.recordPlay('a');
  notePlay();
});

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  toApp = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, f: (s: string) => void) => { toApp.push(f); return { remove: () => { toApp = toApp.filter(x => x !== f); } }; }) as never);
  mockAsked.n = 0; mockAsked.refuses = false; foreground = 'active'; mockFocus.on = true; mockFocus.set.clear();
  mockDb.refuse = false; mockNow.failed = false; mockScan.busy = false; mockScan.error = null; mockWait.kind = undefined;
});
afterEach(() => { jest.useRealTimers(); });

test('the first song asks nothing; back on the Library after the second it asks once, and later plays never', async () => {
  await open(0);
  await play();
  await show(false);
  await show(true);
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await play(); // the phone locked in a pocket, or the Library in full view: nothing pops up by itself
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await comeBack();
  await later(1000);
  expect(mockAsked.n).toBe(0);
  await later(1000);
  expect(mockAsked.n).toBe(1);
  expect(used()).toBe(1);
  for (let i = 0; i < 40; i++) await play();
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
});

test('back from another screen of the app counts too', async () => {
  await open(1);
  await show(false); // the player screen
  await play();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await show(true);
  await later(2000);
  expect(mockAsked.n).toBe(1);
});

test('opening the app never asks, however much it has played', async () => {
  await open(90, 0);
  await later(60_000);
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
});

test('someone the older version asked at 25 is not asked again until 150', async () => {
  await open(30);
  await play();
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  expect(used()).toBe(1);
  for (let i = 31; i < 150; i++) await play();
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
  expect(used()).toBe(2);
});

test('someone the older version never reached (10 plays) is asked, and passing 25 before that loses nothing', async () => {
  await open(10);
  expect(used()).toBe(0); // written down at once: past 25 it would look like the older version had asked
  for (let i = 10; i < 30; i++) await play();
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
  expect(used()).toBe(1);
});

test('asked by the older version, then songs deleted until fewer than 25 plays are left: still not asked again', async () => {
  await open(30);
  await act(async () => { store.applyScan([T('a', 3)], []); });
  await play();
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
});

test.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
  ['the Library left for another screen', () => show(false), () => show(true)],
  ['the app left', () => leave(), () => comeBack()],
])('%s before the prompt came: it is dropped, not kept for later, and the next song earns it again', async (_, away, back) => {
  await open(1, 0);
  await play();
  await comeBack();
  await later(500);
  await away();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await back();
  await later(60_000);
  expect(mockAsked.n).toBe(0);
  expect(used()).toBe(0); // and nothing is remembered as asked
  await play();
  await comeBack();
  await later(2000);
  expect(mockAsked.n).toBe(1);
});

test('the phone put to sleep while the prompt was on its way: hours later nothing pops up', async () => {
  await open(1, 0);
  await play();
  await comeBack();
  await later(500);
  foreground = 'inactive'; // the app stands still from here: its timers run on only once it wakes
  await act(async () => { toApp.forEach(f => f('inactive')); });
  jest.setSystemTime(Date.now() + 5 * 3600_000);
  await comeBack();
  await later(60_000);
  expect(mockAsked.n).toBe(0);
});

test('a song that ended while the person was away counts on return, but not when they return much later', async () => {
  await open(1, 0);
  await leave();
  await play();
  await later(FRESH_MS + 1000);
  await comeBack();
  await later(60_000);
  expect(mockAsked.n).toBe(0);
  await leave();
  await play();
  await later(FRESH_MS - 60_000);
  await comeBack();
  await later(2000);
  expect(mockAsked.n).toBe(1);
});

test('the same when the phone slept meanwhile, which stops its steady clock', async () => {
  await open(1, 0);
  await leave();
  await play();
  jest.setSystemTime(Date.now() + 5 * 3600_000); // only the wall clock moved on
  await comeBack();
  await later(60_000);
  expect(mockAsked.n).toBe(0);
});

test('an app just started (or just updated) has no moment waiting, however much was played before', async () => {
  let rate!: typeof import('../rate');
  jest.isolateModules(() => {
    Object.defineProperty(require('react-native').AppState, 'currentState', { get: () => 'active', configurable: true });
    rate = require('../rate');
  });
  store.applyScan([T('a', 90)], []);
  store.setSetting('rateAsked', 0);
  const ask = () => { void rate.askOnLibrary(store.getData, () => true, () => true); return later(10_000); };
  await ask();
  expect(mockAsked.n).toBe(0);
  rate.notePlay(); // and it is this alone that was missing
  await ask();
  expect(mockAsked.n).toBe(1);
});

test('coming back reads the music folder again: the prompt waits for that and still comes, once', async () => {
  await open(1, 0);
  await leave();
  await play();
  await comeBack();
  await act(async () => { mockScan.busy = true; redraw(mockScan.set); });
  await later(3000);
  expect(mockAsked.n).toBe(0);
  await act(async () => { mockScan.busy = false; redraw(mockScan.set); });
  await later(5000);
  expect(mockAsked.n).toBe(1);
});

test.each<[string, () => unknown]>([
  ['a message', () => notify('x', 'y')],
  ['a question', () => void confirm('x', 'y', 'OK')],
  ['a song menu', () => menu('x', [])],
])('%s over the Library ends the moment, before it or during the wait', async (_, opens) => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(() => {});
  await open(1, 0);
  await play();
  await act(async () => { opens(); });
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await play();
  await comeBack();
  await later(500);
  await act(async () => { opens(); });
  await later(5000);
  expect(mockAsked.n).toBe(0);
  expect(used()).toBe(0);
});

const redraw = (set: Set<() => void>) => set.forEach(l => l());
test.each<[string, () => void, () => void]>([
  ['a song would not load', () => { mockNow.failed = true; redraw(mockNow.set); }, () => { mockNow.failed = false; redraw(mockNow.set); }],
  ['the music folder could not be read', () => { mockScan.error = 'x'; redraw(mockScan.set); }, () => { mockScan.error = null; redraw(mockScan.set); }],
  ['a save was refused', () => { mockDb.refuse = true; try { store.setSetting('position', 5); } catch { /* refused */ } }, () => { mockDb.refuse = false; store.retrySaving(); }],
])('after something went wrong (%s) nothing is asked, even once put right, until another song has played', async (_, breaks, mends) => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  await open(1, 0);
  await play();
  await act(async () => breaks());
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await act(async () => mends());
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await play();
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
});

test('a phone too full to keep the mark: nothing is asked, nothing counts as asked, and it comes once there is room', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  await open(1, 0);
  await play();
  mockDb.refuse = true;
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  mockDb.refuse = false;
  await act(async () => { store.retrySaving(); });
  expect(used()).toBe(0);
  await play();
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
  expect(used()).toBe(1);
});

test('iOS refuses the prompt at the last moment: not remembered as asked, and the next song earns it again', async () => {
  await open(1, 0);
  await play();
  mockAsked.refuses = true;
  await comeBack();
  await later(5000);
  expect(used()).toBe(0);
  mockAsked.refuses = false;
  await play();
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(1);
  expect(used()).toBe(1);
});

test('while music is being read in it waits', async () => {
  await open(1, 0);
  await play();
  await act(async () => { mockScan.busy = true; redraw(mockScan.set); });
  await comeBack();
  await later(5000);
  expect(mockAsked.n).toBe(0);
  await act(async () => { mockScan.busy = false; redraw(mockScan.set); });
  await later(2000);
  expect(mockAsked.n).toBe(1);
});
