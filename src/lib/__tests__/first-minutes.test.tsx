// The first five minutes on the real Library screen: an empty crate, the first songs, the first play.
/* eslint-disable @typescript-eslint/no-require-imports -- a fake's own parts are loaded inside it */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';

import Library from '../../app/(tabs)/index';
import { KEEPS_PLAYING, runImport } from '../../components/music';
import { AppError } from '../error-words';
import type { ImportResult } from '../importer';
import type { Track } from '../library';
import { notePlay, noteTrouble } from '../rate';
import * as store from '../store';

jest.setTimeout(20_000);
const mockImport = { answer: null as null | (() => Promise<ImportResult>), scans: 0 };
const mockFocus = { on: true, set: new Set<() => void>() };
const mockAsked = { n: 0 };
jest.mock('expo-store-review', () => ({ isAvailableAsync: async () => true, requestReview: async () => { mockAsked.n++; } }));
jest.mock('../db', () => ({ loadAll: () => jest.requireActual('../model').blank(), loadProblem: () => 0, unreadRows: () => 0, checkWritable: () => {},
  putTracks: () => {}, delTracks: () => {}, putPlaylists: () => {}, putSetting: () => {}, batch: (f: () => void) => f() }));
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
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('../importer', () => {
  const idle = { busy: false, done: 0, total: 0, error: null, checked: true, inboxStalled: false };
  return { useScanProgress: () => idle, coverUri: () => null, scan: async () => { mockImport.scans++; return 'ok'; }, listedCount: () => 0,
    importFromFiles: () => mockImport.answer!() };
});
jest.mock('../player', () => jest.requireActual('../player.ts')); // the preview's player: the queue is real, no sound
jest.mock('../pro', () => ({ ...jest.requireActual('../pro-common'), isPro: () => false, usePro: () => ({ pro: false, saveWarning: false }) }));

const T = (id: string, more: Partial<Track> = {}): Track => ({
  id, file: `${id}.mp3`, size: 1, title: `Song ${id}`, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null,
  year: null, genre: null, duration: 200, art: null, playable: true, addedAt: 1, plays: 0, lastPlayed: null, rating: 0, ...more,
});
const none: ImportResult = { picked: 0, added: 0, files: [], listed: 0, skipped: [], cantPlay: [], outcome: 'ok' };
const show = (on: boolean) => act(async () => { mockFocus.on = on; mockFocus.set.forEach(l => l()); });
const flash = () => { let t: string | undefined; const { useNotices } = store; const { renderHook } = require('@testing-library/react-native'); return Promise.resolve(renderHook(() => useNotices())).then((r: { result: { current: { flash?: { text: string } | null } } }) => { t = r.result.current.flash?.text; return t; }); };
const importing = async (r: Partial<ImportResult>) => { mockImport.answer = async () => ({ ...none, ...r }); await act(async () => { await runImport(); }); };
let alerts: string[][] = [];

beforeEach(() => {
  mockFocus.on = true; mockFocus.set.clear(); mockImport.scans = 0; mockAsked.n = 0; alerts = [];
  jest.spyOn(Alert, 'alert').mockImplementation(((...a: string[]) => { alerts.push(a.slice(0, 2)); }) as never);
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  store.applyScan([], store.getSavedData().tracks.map(t => t.id));
  store.setSetting('queue', undefined as never);
  store.setFlash('');
  noteTrouble();
});

const HELP = 'Nothing in Files to pick?';

test('back from Files with nothing: the empty crate says how to get music onto the phone, and the button stays put', async () => {
  await render(<Library />);
  expect(screen.queryByText(HELP)).toBeNull();
  await importing({});
  expect(screen.getByText(HELP)).toBeTruthy();
  expect(screen.getByText('Your crate is empty')).toBeTruthy();
  expect(screen.getByLabelText('Import from Files')).toBeTruthy();
  expect(screen.getByText(/Songs you download in Safari land in Files/)).toBeTruthy();
  // What was above the button before is above it still: nothing moved under the finger.
  const order = JSON.stringify(screen.toJSON());
  expect(order.indexOf('Import from Files')).toBeLessThan(order.indexOf(HELP));
  expect(alerts).toEqual([]); // a change of mind is not a failure
  // Songs came in after all: the next empty crate (all deleted) starts from the beginning.
  await importing({ picked: 1, added: 1, listed: 1 });
  expect(screen.queryByText(HELP)).toBeNull();
});

test('the picker that would not open is a failure said in words, not "nothing picked"', async () => {
  await render(<Library />);
  mockImport.answer = async () => { throw new AppError("The Files app couldn't open just now."); };
  await act(async () => { await runImport(); });
  expect(alerts).toEqual([["Couldn't import", "The Files app couldn't open just now."]]);
  expect(screen.queryByText(HELP)).toBeNull();
});

test('songs that came in and play: one line. Songs that won\'t play: a message that names them', async () => {
  await importing({ picked: 3, added: 3, listed: 3 });
  expect(await flash()).toBe('Added 3 songs.');
  expect(alerts).toEqual([]);
  store.setFlash('');
  await importing({ picked: 1, added: 1, listed: 1, cantPlay: ['Old tape.wma'] });
  expect(alerts).toEqual([["Added, but this iPhone can't play it", expect.stringContaining('Old tape.wma: WMA files')]]);
  expect(await flash()).toBe('');
});

test('copied but not listed yet is still a question, with the other files\' reasons in it', async () => {
  void importing({ picked: 2, added: 1, listed: 0, files: ['a.mp3'], skipped: ['b.pdf: not an audio file'] });
  await act(async () => {});
  expect(alerts[0][0]).toBe('Copied 1 song, not listed yet');
  expect(alerts[0][1]).toContain('b.pdf: not an audio file.');
});

test('the first songs stand alone; the lists about listening come once something was played, and only on the way back', async () => {
  store.applyScan([T('a'), T('b')], []);
  await render(<Library />);
  expect(screen.getByLabelText('Play')).toBeTruthy();
  expect(screen.getByLabelText(/^Song a,/)).toBeTruthy();
  expect(screen.queryByLabelText('Recently added')).toBeNull();
  await act(async () => { store.recordPlay('a'); });
  expect(screen.queryByLabelText('Recently added')).toBeNull(); // the rows do not move while the person looks at them
  await show(false);
  await show(true);
  for (const l of ['Recently added', 'Most played', 'Recently played', 'Forgotten favourites', 'Never played']) expect(screen.getByLabelText(l)).toBeTruthy();
});

test('someone who has listened before (an update) sees the lists at once', async () => {
  store.applyScan([T('a', { plays: 3, lastPlayed: 5 })], []);
  await render(<Library />);
  expect(screen.getByLabelText('Recently added')).toBeTruthy();
});

test.each<[string, () => Promise<unknown>]>([
  ['a song', async () => { await fireEvent.press(screen.getByLabelText(/^Song a,/)); }],
  ['Play', async () => { await fireEvent.press(screen.getByLabelText('Play')); }],
  ['Shuffle', async () => { await fireEvent.press(screen.getByLabelText('Shuffle')); }],
])('the very first play (%s) says the music goes on with the phone locked; later plays say nothing', async (_, tap) => {
  store.applyScan([T('a'), T('b')], []);
  await render(<Library />);
  await tap();
  expect(store.getData().settings.queue?.at).toBeGreaterThanOrEqual(0);
  expect(await flash()).toBe(KEEPS_PLAYING);
  store.setFlash('');
  await tap();
  expect(await flash()).toBe('');
});

test('a song that can\'t play says so, is not a first play, and ends a waiting rating moment', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    store.applyScan([T('a', { plays: 5, lastPlayed: 1 }), T('b', { playable: false })], []);
    store.setSetting('rateAsked', 0);
    await render(<Library />);
    await act(async () => { notePlay(); });
    await show(false);
    await show(true);
    await fireEvent.press(screen.getByLabelText(/^Song b,.*cannot play/));
    expect(await flash()).toMatch(/can't play Song b/);
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    expect(mockAsked.n).toBe(0);
  } finally { jest.useRealTimers(); }
});

test('bringing music in ends a waiting rating moment, whatever comes of it', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    store.applyScan([T('a', { plays: 5, lastPlayed: 1 })], []);
    store.setSetting('rateAsked', 0);
    await render(<Library />);
    for (const r of [{}, { picked: 1, added: 1, listed: 1 }, { picked: 1, skipped: ['b.pdf: not an audio file'] }]) {
      await act(async () => { notePlay(); });
      await show(false);
      await show(true);
      await importing(r);
      await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
      expect(mockAsked.n).toBe(0);
    }
    // The same moment with nothing in the way does ask: the checks above would mean nothing otherwise.
    await act(async () => { notePlay(); });
    await show(false);
    await show(true);
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    expect(mockAsked.n).toBe(1);
  } finally { jest.useRealTimers(); }
});
