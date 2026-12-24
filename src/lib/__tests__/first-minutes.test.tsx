// The first five minutes on the real Library screen: an empty crate, the first songs, the first play.
/* eslint-disable @typescript-eslint/no-require-imports -- a fake's own parts are loaded inside it */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Alert, AppState, Dimensions, StyleSheet } from 'react-native';

import Library from '../../app/(tabs)/index';
import { KEEPS_PLAYING, runImport } from '../../components/music';
import { AppError } from '../error-words';
import type { ImportResult } from '../importer';
import type { Track } from '../library';
import * as P from '../player';
import { EMPTY } from '../queue';
import { notePlay, noteTrouble } from '../rate';
import * as store from '../store';

jest.setTimeout(20_000);
const mockImport = { answer: null as null | (() => Promise<ImportResult>), scans: 0, listed: 0, unplayable: [] as string[] };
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
  return { useScanProgress: () => idle, coverUri: () => null, scan: async () => { mockImport.scans++; return 'ok'; }, listedCount: () => mockImport.listed, unplayableOf: () => mockImport.unplayable,
    importFromFiles: () => mockImport.answer!() };
});
jest.mock('../player', () => jest.requireActual('../player.ts')); // the preview's player: the queue is real, no sound
jest.mock('../pro', () => ({ ...jest.requireActual('../pro-common'), isPro: () => false, usePro: () => ({ pro: false, saveWarning: false }) }));

const T = (id: string, more: Partial<Track> = {}): Track => ({
  id, file: `${id}.mp3`, size: 1, title: `Song ${id}`, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null,
  year: null, genre: null, duration: 200, art: null, playable: true, addedAt: 1, plays: 0, lastPlayed: null, rating: 0, ...more,
});
Object.defineProperty(AppState, 'currentState', { get: () => 'active', configurable: true });
const none: ImportResult = { picked: 0, added: 0, files: [], listed: 0, skipped: [], cantPlay: [], outcome: 'ok' };
const show = (on: boolean) => act(async () => { mockFocus.on = on; mockFocus.set.forEach(l => l()); });
/** The words in the bar just now, as the bar itself reads them. */
let flash: string | undefined;
const Bar = () => { const f = store.useNotices().flash?.text; useEffect(() => { flash = f; }, [f]); return null; };
const open = () => render(<><Library /><Bar /></>);
const clearFlash = () => act(async () => store.setFlash(''));
const importing = async (r: Partial<ImportResult>) => { mockImport.answer = async () => ({ ...none, ...r }); await act(async () => { await runImport(); }); };
let alerts: string[][] = [];
const nowPlaying = () => { let on = false; const stop = P.watchNow(n => { on = n.playing; }); P.seek(0); stop(); return on; };
/** What the phone reports once the song really sounds: playing, and its clock moves. */
const sounds = () => act(async () => { if (!nowPlaying()) P.toggle(); P.seek(1); });

beforeEach(async () => {
  await importing({ picked: 1, added: 1, listed: 1 }); // the last test's empty-handed visit to Files is forgotten
  mockFocus.on = true; mockFocus.set.clear(); mockImport.scans = 0; mockImport.listed = 0; mockImport.unplayable = []; mockAsked.n = 0; alerts = [];
  jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => { alerts.push([String(title), String(message)]); buttons?.[0]?.onPress?.(); }); // Cancel
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  await act(async () => { P.seek(0); if (nowPlaying()) P.toggle(); });
  store.applyScan([], store.getSavedData().tracks.map(t => t.id));
  await act(async () => { store.setSetting('queue', { ...EMPTY }); }); // as the phone's player leaves it once the app has opened
  await clearFlash();
  noteTrouble();
});

const HELP = 'Nothing in Files to pick?';

test('back from Files with nothing: the empty crate says how to get music onto the phone, and the button stays put', async () => {
  await open();
  expect(screen.queryByText(HELP)).toBeNull();
  const before = screen.getAllByText(/./).map(e => String(e.props.children));
  await importing({});
  expect(screen.getByText(HELP)).toBeTruthy();
  expect(screen.getByText('Your crate is empty')).toBeTruthy();
  expect(screen.getByLabelText('Import from Files')).toBeTruthy();
  expect(screen.getByText(/Songs you download in Safari land in Files/)).toBeTruthy();
  // What was above the button before is above it still: nothing moved under the finger.
  const words = screen.getAllByText(/./).map(e => String(e.props.children));
  expect(words.indexOf('Import from Files')).toBeGreaterThan(words.indexOf('Your crate is empty'));
  expect(words.slice(0, words.indexOf('Import from Files'))).toEqual(before.slice(0, before.indexOf('Import from Files')));
  expect(words.indexOf(HELP)).toBeGreaterThan(words.indexOf('Import from Files'));
  expect(alerts).toEqual([]); // a change of mind is not a failure
  // Songs came in after all: the next empty crate (all deleted) starts from the beginning.
  await importing({ picked: 1, added: 1, listed: 1 });
  expect(screen.queryByText(HELP)).toBeNull();
});

test('the picker that would not open is a failure said in words, not "nothing picked"', async () => {
  await open();
  mockImport.answer = async () => { throw new AppError("The Files app couldn't open just now."); };
  await act(async () => { await runImport(); });
  expect(alerts).toEqual([["Couldn't import", "The Files app couldn't open just now."]]);
  expect(screen.queryByText(HELP)).toBeNull();
});

test('songs that came in and play: one line. Songs that won\'t play: a message that names them', async () => {
  await open();
  await importing({ picked: 3, added: 3, listed: 3 });
  expect(flash).toBe('Added 3 songs.');
  expect(alerts).toEqual([]);
  await clearFlash();
  await importing({ picked: 1, added: 1, listed: 1, cantPlay: ['Old tape.wma'] });
  expect(alerts).toEqual([["Added, but this iPhone can't play it", expect.stringContaining('Old tape.wma: WMA files')]]);
  expect(flash).toBe('');
});

test('copied but not listed yet is still a question, with the other files\' reasons in it', async () => {
  await importing({ picked: 2, added: 1, listed: 0, files: ['a.mp3'], skipped: ['b.pdf: not an audio file'] });
  expect(alerts[0][0]).toBe('Copied 1 song, not listed yet');
  expect(alerts[0][1]).toContain('b.pdf: not an audio file.');
});

describe('Try again after a copy the library could not take in', () => {
  const retry = async (after: { listed: number; unplayable?: string[] }, added = 1) => {
    jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
      alerts.push([String(title), String(message)]);
      mockImport.listed = after.listed; mockImport.unplayable = after.unplayable ?? [];
      buttons?.[1]?.onPress?.(); // Try again
    });
    await importing({ picked: added, added, listed: 0, files: ['a.mp3', 'b.mp3'].slice(0, added), outcome: 'failed' });
    expect(alerts[0][0]).toMatch(/^Copied \d songs?, not listed yet$/);
    expect(mockImport.scans).toBe(1);
  };
  test('a song the iPhone can\'t play is named then too, not just "Added"', async () => {
    await open();
    await retry({ listed: 1, unplayable: ['a.mp3'] });
    expect(alerts[1]).toEqual(["Added, but this iPhone can't play it", expect.stringContaining('a.mp3: The name says it is music')]);
    expect(flash).toBe('');
  });
  test('one of two came in and won\'t play: how many, which one, and what happens to the rest', async () => {
    await open();
    await retry({ listed: 1, unplayable: ['a.mp3'] }, 2);
    expect(alerts[1]).toEqual(['Added 1 of 2', expect.stringMatching(/a\.mp3: The name says[^]*tries the rest again/)]);
    expect(flash).toBe('');
  });
  test('it came in and plays: one line; some still out, or all: said so', async () => {
    await open();
    await retry({ listed: 1 });
    expect(flash).toBe('Added 1 song.');
    alerts = []; mockImport.scans = 0;
    await retry({ listed: 1 }, 2);
    expect(flash).toMatch(/^Added 1 of 2\./);
    alerts = []; mockImport.scans = 0;
    await retry({ listed: 0 });
    expect(flash).toMatch(/^Still couldn't update/);
    expect(alerts).toHaveLength(1);
  });
});

test('every song is in the library though the check of the folder was cut short: that is "Added", not "not listed yet"', async () => {
  await open();
  await importing({ picked: 1, added: 1, listed: 1, outcome: 'failed' });
  expect(flash).toBe('Added 1 song.');
  expect(alerts).toEqual([]);
});

test('the first songs stand alone; the lists about listening come once something was played, and only on the way back', async () => {
  store.applyScan([T('a'), T('b')], []);
  await open();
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
  await open();
  expect(screen.getByLabelText('Recently added')).toBeTruthy();
});

test('at large text the lists stand two to a row with all their words, never "Recen tly …"', async () => {
  const at = async (fontScale: number) => {
    const window = { width: 375, height: 667, scale: 2, fontScale };
    await act(async () => { Dimensions.set({ window, screen: window }); });
    const tile = screen.getByLabelText('Recently added'), words = screen.getByText('Recently added');
    return { basis: StyleSheet.flatten(tile.props.style).flexBasis, lines: words.props.numberOfLines };
  };
  store.applyScan([T('a', { plays: 3, lastPlayed: 5 })], []);
  await open();
  expect(await at(2)).toEqual({ basis: '45%', lines: undefined });
  expect(await at(1)).toEqual({ basis: '30%', lines: 2 });
});

test.each<[string, () => Promise<unknown>]>([
  ['a song', async () => { await fireEvent.press(screen.getByLabelText(/^Song a,/)); }],
  ['Play', async () => { await fireEvent.press(screen.getByLabelText('Play')); }],
  ['Shuffle', async () => { await fireEvent.press(screen.getByLabelText('Shuffle')); }],
])('the very first play (%s) says the music goes on with the phone locked; later plays say nothing', async (_, tap) => {
  store.applyScan([T('a'), T('b')], []);
  await open();
  await tap();
  expect(store.getData().settings.queue?.at).toBeGreaterThanOrEqual(0);
  await sounds();
  expect(flash).toBe(KEEPS_PLAYING);
  await clearFlash();
  await tap();
  await sounds();
  expect(flash).toBe('');
});

test('someone who listened before is told nothing, also when the queue has run empty', async () => {
  store.applyScan([T('a', { plays: 1, lastPlayed: 5 })], []);
  await open();
  await fireEvent.press(screen.getByLabelText(/^Song a,/));
  await sounds();
  expect(flash).toBe('');
});

test('the first-play line waits for sound, not for the saved queue: a first song that never starts leaves it to the next', async () => {
  store.applyScan([T('a'), T('b')], []);
  await open();
  await fireEvent.press(screen.getByLabelText(/^Song a,/));
  expect(store.getData().settings.queue?.at).toBe(0); // saved, and still loading
  expect(flash).toBe('');
  await act(async () => { P.toggle(); }); // asked to play, and its clock stands at 0:00
  expect(flash).toBe('');
  await act(async () => { P.toggle(); P.seek(5); }); // moved along while paused: no sound either
  expect(flash).toBe('');
  await fireEvent.press(screen.getByLabelText(/^Song b,/));
  expect(flash).toBe('');
  await sounds();
  expect(flash).toBe(KEEPS_PLAYING);
  await clearFlash();
  await act(async () => { P.seek(2); });
  expect(flash).toBe(''); // once
});

test('a song that can\'t play says so, is not a first play, and ends a waiting rating moment', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    store.applyScan([T('a', { plays: 5, lastPlayed: 1 }), T('b', { playable: false })], []);
    store.setSetting('rateAsked', 0);
    await open();
    await act(async () => { notePlay(); });
    await show(false);
    await show(true);
    await fireEvent.press(screen.getByLabelText(/^Song b,.*cannot play/));
    expect(flash).toMatch(/can't play Song b/);
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    expect(mockAsked.n).toBe(0);
    // The same moment with nothing in the way does ask: the check above would mean nothing otherwise.
    await act(async () => { notePlay(); });
    await show(false);
    await show(true);
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    expect(mockAsked.n).toBe(1);
  } finally { jest.useRealTimers(); }
});

test('bringing music in ends a waiting rating moment, whatever comes of it', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    store.applyScan([T('a', { plays: 5, lastPlayed: 1 })], []);
    store.setSetting('rateAsked', 0);
    await open();
    for (const r of [{}, { picked: 1, added: 1, listed: 1 }, { picked: 1, skipped: ['b.pdf: not an audio file'] }]) {
      await act(async () => { notePlay(); });
      await show(false);
      await show(true);
      await importing(r);
      await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
      expect(mockAsked.n).toBe(0);
    }
    // And with nothing in the way it does ask.
    await act(async () => { notePlay(); });
    await show(false);
    await show(true);
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    expect(mockAsked.n).toBe(1);
  } finally { jest.useRealTimers(); }
});

test.each<[string, Partial<ImportResult>]>([
  ['Files closed with nothing', {}],
  ['a song brought in', { picked: 1, added: 1, listed: 1 }],
])('a song that counted while Files was open does not bring the prompt up as the import ends (%s)', async (_, r) => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    store.applyScan([T('a', { plays: 5, lastPlayed: 1 })], []);
    store.setSetting('rateAsked', 0);
    await open();
    let answer!: (r: ImportResult) => void;
    mockImport.answer = () => new Promise(res => { answer = res; });
    await act(async () => { void runImport(); });
    await act(async () => { await jest.advanceTimersByTimeAsync(5000); notePlay(); }); // Files is open, the music goes on
    await act(async () => { answer({ ...none, ...r }); });
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    expect(mockAsked.n).toBe(0);
  } finally { jest.useRealTimers(); }
});

test('nor when the person stops waiting for Files, nor when Files answers after that', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    store.applyScan([T('a', { plays: 5, lastPlayed: 1 })], []);
    store.setSetting('rateAsked', 0);
    await open();
    let answer!: (r: ImportResult) => void;
    mockImport.answer = () => new Promise(res => { answer = res; });
    await act(async () => { void runImport(); });
    await act(async () => { await jest.advanceTimersByTimeAsync(5000); notePlay(); });
    await act(async () => { await runImport(); }); // the × that stops waiting
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    expect(mockAsked.n).toBe(0);
    await act(async () => { answer(none); });
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    expect(mockAsked.n).toBe(0);
  } finally { jest.useRealTimers(); }
});
