// The phone player (player.native.ts) over a fake expo-audio playlist: repeat-one with "end of this song", "Play next"
// in the first second, a damaged next song, and a queue that can't be saved. (Second outside review, 2026-11-17.)
import type { Track } from '../library';
import * as Q from '../queue';

type Status = { currentIndex: number; currentTime: number; duration: number; playing: boolean; isLoaded: boolean; isBuffering: boolean; didJustFinish: boolean };
const mockPl = {
  items: [] as string[], currentIndex: 0, currentTime: 0, playing: false, isLoaded: true, loop: 'none', playbackRate: 1,
  status: null as null | ((s: Status) => void), changed: null as null | (() => void), seeks: [] as number[],
  addListener(ev: string, f: never) { if (ev === 'playlistStatusUpdate') this.status = f; else this.changed = f; },
  setActiveForLockScreen() {}, updateLockScreenMetadata: jest.fn(),
  clear() { this.items = []; }, add(x: { uri: string }) { this.items.push(x.uri); },
  // Like the real one: inserting rebuilds the current item, which starts again from 0.
  inserts: 0,
  insert(x: { uri: string }, at: number) { this.items.splice(at, 0, x.uri); this.currentTime = 0; this.inserts++; },
  remove(at: number) { this.items.splice(at, 1); },
  skipTo(i: number) { this.currentIndex = i; this.currentTime = 0; },
  play() { this.playing = true; }, pause() { this.playing = false; },
  async seekTo(t: number) { this.currentTime = t; this.seeks.push(t); },
};
jest.mock('expo-audio', () => ({ createAudioPlaylist: () => mockPl, setAudioModeAsync: async () => {} }));
jest.mock('expo-file-system', () => ({ File: class { uri: string; constructor(...p: { uri?: string }[] | string[]) { this.uri = p.map(x => (typeof x === 'string' ? x : x.uri)).join('/'); } } }));
jest.mock('../paths.native', () => ({ music: () => ({ uri: 'doc:' }), covers: () => ({ uri: 'cov:' }) }));
jest.mock('../rate', () => ({ notePlay: () => { mockStore.noted++; } }));
const mockPro = { on: true, listeners: [] as (() => void)[] };
jest.mock('../pro', () => ({ isPro: () => mockPro.on, NEEDS_PRO: { sleep: 'Pro' }, onProChange: (f: () => void) => { mockPro.listeners.push(f); return () => {}; } }));
const mockStore = {
  data: { tracks: [] as Track[], settings: { queue: null as Q.Queue | null, position: 0, speed: 1 } },
  failSave: false, failPlay: false, noted: 0, flash: [] as string[], skips: [] as string[], positions: [] as number[],
};
jest.mock('../store', () => ({
  getData: () => mockStore.data,
  onChange: () => () => {},
  recordPlay: () => { if (mockStore.failPlay) throw new Error('SQLITE_FULL: database or disk is full'); }, recordSkip: (id: string) => mockStore.skips.push(id), savePosition: (t: number) => mockStore.positions.push(t), setSetting: () => {},
  SAVE_FAILED: 'full',
  setFlash: (t: string) => mockStore.flash.push(t),
  saveQueue: (q: Q.Queue) => { if (mockStore.failSave) throw new Error('SQLITE_FULL: database or disk is full'); mockStore.data.settings.queue = q; },
}));

const T = (id: string): Track => ({
  id, file: `${id}.mp3`, size: 1, title: id, artist: null, albumArtist: null, album: null, trackNo: null, discNo: null,
  year: null, genre: null, duration: 4, art: null, playable: true, addedAt: 1, plays: 0, lastPlayed: null, rating: 0,
});

let P: typeof import('../player.native');
const tick = (s: Partial<Status>) => mockPl.status!({
  currentIndex: mockPl.currentIndex, currentTime: mockPl.currentTime, duration: 4, playing: mockPl.playing,
  isLoaded: mockPl.isLoaded, isBuffering: false, didJustFinish: false, ...s,
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  Object.assign(mockPl, { items: [], currentIndex: 0, currentTime: 0, playing: false, isLoaded: true, seeks: [], inserts: 0 });
  mockPro.on = true;
  mockPro.listeners = [];
  mockStore.positions = [];
  mockStore.data = { tracks: ['a', 'b', 'c'].map(T), settings: { queue: null, position: 0, speed: 1 } };
  mockStore.failPlay = false;
  mockStore.noted = 0;
  mockStore.failSave = false;
  mockStore.flash = [];
  mockStore.skips = [];
  P = require('../player.native'); // eslint-disable-line @typescript-eslint/no-require-imports -- fresh module per test
  P.playList(['a', 'b', 'c'], 0);
});
afterEach(() => jest.useRealTimers());

test('half a song listened to is noted for the rating prompt, once; a play that could not be saved is not (43fx)', () => {
  const listen = (to: number) => { for (let at = 0; at <= to; at += 0.5) tick({ currentTime: at, playing: true }); };
  jest.advanceTimersByTime(6000); // the new queue has settled
  listen(1.5);
  expect(mockStore.noted).toBe(0);
  listen(3.5);
  expect(mockStore.noted).toBe(1);
  mockStore.failPlay = true;
  mockPl.currentIndex = 1;
  mockPl.changed!();
  listen(3.5);
  expect(mockStore.noted).toBe(1);
});

test('a song counts as sounding once its clock moves while it plays, not while it is asked for or loading', () => {
  const heard: boolean[] = [];
  const stop = P.watchNow(n => { heard.push(n.playing && n.time > 0); });
  P.playList(['b', 'c'], 0);
  tick({ playing: false, isLoaded: false, isBuffering: true });
  tick({ playing: false, currentTime: 0 });
  expect(heard).not.toContain(true);
  tick({ playing: true, currentTime: 0.5 });
  expect(heard).toContain(true);
  stop();
  const n = heard.length;
  tick({ playing: true, currentTime: 2 });
  expect(heard).toHaveLength(n);
});

test('end-of-song sleep saves the new index and metadata before Next', () => {
  P.setSleep('end');
  jest.advanceTimersByTime(1000);
  mockPl.currentIndex = 1;
  mockPl.changed!();
  expect(mockPl.playing).toBe(false);
  expect(mockStore.data.settings.queue!.at).toBe(1);
  expect(mockPl.updateLockScreenMetadata).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'b' }));
  P.next();
  expect(mockPl.currentIndex).toBe(2);
  expect(mockStore.data.settings.queue!.at).toBe(2);
});

describe('repeat-one with "end of this song"', () => {
  test('a 4-second song that loops by itself stops at its end', () => {
    P.cycleRepeat(); P.cycleRepeat(); // off -> all -> one
    expect(mockStore.data.settings.queue!.repeat).toBe('one');
    P.setSleep('end');
    jest.advanceTimersByTime(1000);
    tick({ currentTime: 0.5 }); tick({ currentTime: 1 }); // a fresh load settles once the song is heard playing on
    tick({ currentTime: 3.6 });
    tick({ currentTime: 0.1 }); // wrapped round: the native single loop sends no "finished"
    expect(mockPl.playing).toBe(false);
  });
  test('"Play next" while it plays does not count as the end', () => {
    P.cycleRepeat(); P.cycleRepeat();
    P.setSleep('end');
    jest.advanceTimersByTime(1000);
    tick({ currentTime: 3.2 });
    P.playNext('c');
    tick({ currentTime: 0 }); // the rebuild's own status
    expect(mockPl.playing).toBe(true);
  });
});

test('"Play next" in the first second keeps the song where it was', () => {
  mockPl.currentTime = 0.6;
  P.playNext('c');
  expect(mockPl.seeks).toContain(0.6);
});

test('a damaged song the phone moves on to by itself shows Try again / Skip', () => {
  jest.advanceTimersByTime(10_000);
  mockPl.currentIndex = 1; mockPl.isLoaded = false; mockPl.playing = false;
  mockPl.changed!(); // the phone moved on; no status updates follow
  jest.advanceTimersByTime(5000);
  expect(useNowOutsideReact().failed).toBe(true);
});

test('a queue change that cannot be saved says so and reports failure', () => {
  mockStore.failSave = true;
  expect(P.playNext('c')).toBe(false);
  expect(mockStore.flash).toEqual(['full']); // 43ht: the app's words, not the phone's
});

test('43dm: Clear Up Next cannot clear a song that was added since the tap target was drawn', () => {
  const shown = mockStore.data.settings.queue!;
  P.playNext('a');
  const withNewSong = mockStore.data.settings.queue;
  expect(P.clearUpcoming(shown)).toBe(false);
  expect(mockStore.data.settings.queue).toBe(withNewSong);
  expect(P.clearUpcoming(withNewSong!)).toBe(true);
  expect(mockStore.data.settings.queue!.order).toEqual(['a']);
});

test('43dm: the queue menu cannot remove a newer song that took the old row’s place', () => {
  const shown = mockStore.data.settings.queue!;
  P.playNext('a');
  const withNewSong = mockStore.data.settings.queue;
  expect(P.removeAt(1, shown)).toBe(false);
  expect(P.moveInQueue(1, 2, shown)).toBe(false);
  expect(mockStore.data.settings.queue).toBe(withNewSong);
});

test('Next after a short listen is a skip, but only once the move has really happened', () => {
  mockPl.playing = true;
  for (let t = 0; t <= 6; t += 0.5) { mockPl.currentTime = t; tick({ currentTime: t, playing: true, duration: 300 }); jest.advanceTimersByTime(500); }
  mockStore.failSave = true;
  P.next(); // can't be saved: the song carries on, so no skip yet
  expect(mockStore.skips).toEqual([]);
  mockStore.failSave = false;
  P.next();
  expect(mockStore.skips).toEqual(['a']);
});

// useNow is a hook; outside React its store can be read through useSyncExternalStore's getSnapshot by calling it in a
// tiny render-free way: the module exposes `now` only through the hook, so mock React's hook to return the snapshot.
function useNowOutsideReact(): { failed: boolean; sleepAt: number | 'end' | null } {
  const react = require('react'); // eslint-disable-line @typescript-eslint/no-require-imports -- the same fresh copy the player uses
  const spy = jest.spyOn(react, 'useSyncExternalStore').mockImplementation(((_s: unknown, get: () => unknown) => get()) as never);
  try { return P.useNow(); } finally { spy.mockRestore(); }
}

// APP-CHECKLIST 43aq: every speed on the menu reaches the player as exactly that rate, each one different, so one
// wrong speed cannot pass as another (the real clock is timed only by a robot run, not here).
describe('playback speeds', () => {
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]; // the menu in app/now.tsx
  test('each speed sets exactly its own rate, in either order', () => {
    const got: number[] = [];
    for (const r of [...SPEEDS, ...[...SPEEDS].reverse()]) { P.setSpeed(r); got.push(mockPl.playbackRate); }
    expect(got).toEqual([...SPEEDS, ...[...SPEEDS].reverse()]);
    expect(new Set(SPEEDS.map(r => { P.setSpeed(r); return mockPl.playbackRate; })).size).toBe(SPEEDS.length);
  });
  test('the saved speed is the one the player starts at', async () => {
    mockPl.playbackRate = 1;
    mockStore.data.settings.speed = 1.25;
    await P.startPlayer();
    expect(mockPl.playbackRate).toBe(1.25);
  });
});

describe('QA sweep 2026-11-24: the player', () => {
  test('H5: starting a big queue from nothing loads it in one go, not song by song', () => {
    jest.resetModules();
    Object.assign(mockPl, { items: [], currentIndex: 0, currentTime: 0, inserts: 0 });
    const ids = Array.from({ length: 2000 }, (_, i) => `s${i}`);
    mockStore.data = { tracks: ids.map(T), settings: { queue: null, position: 0, speed: 1 } };
    P = require('../player.native'); // eslint-disable-line @typescript-eslint/no-require-imports -- fresh module
    P.playList(ids, 0);
    expect(mockPl.inserts).toBe(0);
    expect(mockPl.items).toHaveLength(2000);
  });

  test('H6: a seek while paused is saved, so the app reopens at the chosen place', () => {
    mockPl.playing = false;
    P.seek(89);
    expect(mockStore.positions).toContain(89);
  });

  test('H7: playing started from the lock screen still shows Try again / Skip for a song that will not load', () => {
    jest.advanceTimersByTime(6000);
    P.toggle(); // paused in the app: no play request of the app's own is left
    expect(mockPl.playing).toBe(false);
    mockPl.playing = true;
    tick({ playing: true, currentTime: 1 }); // the lock screen's Play
    mockPl.currentIndex = 1; mockPl.isLoaded = false; mockPl.playing = false;
    mockPl.changed!();
    jest.advanceTimersByTime(6000);
    expect(useNowOutsideReact().failed).toBe(true);
  });

  test('H8: "end of this song" on the last song is spent when it ends, not on the next queue', () => {
    P.jumpTo(2);
    P.setSleep('end');
    jest.advanceTimersByTime(6000);
    mockPl.playing = false;
    tick({ currentIndex: 2, currentTime: 4, playing: false, didJustFinish: true });
    expect(useNowOutsideReact().sleepAt).toBeNull();
    P.playList(['a', 'b'], 0);
    jest.advanceTimersByTime(1000);
    mockPl.currentIndex = 1;
    mockPl.changed!();
    expect(mockPl.playing).toBe(true);
  });

  test('re-read H6: going back to the start of a paused song is saved', () => {
    P.jumpTo(1);
    jest.advanceTimersByTime(6000);
    P.toggle();
    expect(mockPl.playing).toBe(false);
    mockPl.currentTime = 6;
    tick({ currentTime: 6, duration: 10, playing: false }); // well into the song: Previous goes back to its start
    mockStore.positions = [];
    P.previous();
    expect(mockStore.positions).toEqual([0]);
  });

  test('re-read H6: moving a paused song on the lock screen is saved', () => {
    P.jumpTo(1);
    jest.advanceTimersByTime(6000);
    P.toggle();
    tick({ currentTime: 1, playing: false });
    mockStore.positions = [];
    tick({ currentTime: 3.5, playing: false }); // the lock screen's scrubber, while paused
    expect(mockStore.positions).toEqual([3.5]);
  });

  test('re-read: paused from the lock screen, a next song that will not load is not shown as a failure', () => {
    P.jumpTo(0);
    jest.advanceTimersByTime(6000);
    tick({ playing: true, currentTime: 1 });
    mockPl.playing = false;
    tick({ playing: false, currentTime: 1.2 }); // the lock screen's Pause
    mockPl.currentIndex = 1; mockPl.isLoaded = false;
    mockPl.changed!(); // then its Next, onto a song that won't load
    tick({ currentIndex: 1, playing: false, isLoaded: false, currentTime: 0 });
    jest.advanceTimersByTime(6000);
    tick({ currentIndex: 1, playing: false, isLoaded: false, currentTime: 0 });
    expect(useNowOutsideReact().failed).toBe(false);
  });

  test('re-read H8: the last song really ending just after a queue change still spends "end of this song"', () => {
    P.jumpTo(2);
    P.setSleep('end');
    jest.advanceTimersByTime(6000);
    P.addToQueue('a'); // a queue change: its settling window is open now
    P.removeAt(3);
    mockPl.playing = false;
    tick({ currentIndex: 2, currentTime: 4, playing: false, didJustFinish: true });
    expect(useNowOutsideReact().sleepAt).toBeNull();
  });

  test('M1: a refund turns a running sleep timer off', () => {
    P.setSleep(30);
    jest.advanceTimersByTime(10);
    return P.startPlayer().then(() => {
      mockPro.on = false;
      mockPro.listeners.forEach(f => f());
      expect(useNowOutsideReact().sleepAt).toBeNull();
      mockPl.playing = true;
      jest.advanceTimersByTime(31 * 60_000);
      expect(mockPl.playing).toBe(true);
    });
  });
});

test('43cm: a song stuck loading still shows Try again / Skip when the phone clock is set back meanwhile', () => {
  jest.advanceTimersByTime(6000);
  mockPl.isLoaded = false; mockPl.playing = false;
  tick({ isLoaded: false, playing: false }); // stuck: status updates keep coming, the song never loads
  jest.setSystemTime(Date.now() - 3_600_000); // the clock goes back an hour (time zone, manual change)
  jest.advanceTimersByTime(5000);
  tick({ isLoaded: false, playing: false });
  expect(useNowOutsideReact().failed).toBe(true);
});
