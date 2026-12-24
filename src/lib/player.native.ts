// Plays the queue on the iPhone's audio engine (expo-audio's AudioPlaylist), with lock-screen and Control Centre
// controls and playback in the background. The queue itself (queue.ts) is the source of truth and is saved with the
// library; this file only mirrors it onto the native playlist (sync.ts) and reports back what the phone did.
import { useSyncExternalStore } from 'react';
import { createAudioPlaylist, setAudioModeAsync, type AudioPlaylist, type AudioPlaylistLoopMode, type AudioPlaylistStatus } from 'expo-audio';
import { File } from 'expo-file-system';

import { artistOf, type Track } from './library';
import { covers, music } from './paths.native';
import { isPro, NEEDS_PRO, onProChange } from './pro';
import * as Q from './queue';
import { getData, onChange, recordPlay, recordSkip, savePosition, saveQueue, SAVE_FAILED, setFlash, setSetting } from './store';
import { countsAsPlay, countsAsSkip, syncOps, type Op } from './sync';
import { notePlay } from './rate';
import { AppError, errorWords } from './error-words';

// ---- what the screens show ----
/** `failed`: the playing song wouldn't load (a damaged file, or a format the phone can't play): Now offers Try again / Skip. */
export type Now = { id: string | null; playing: boolean; time: number; duration: number; sleepAt: number | 'end' | null; failed: boolean };
let now: Now = { id: null, playing: false, time: 0, duration: 0, sleepAt: null, failed: false };
const listeners = new Set<() => void>();
function setNow(n: Partial<Now>) {
  now = { ...now, ...n };
  listeners.forEach(l => l());
}
export const useNow = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => now, () => now);
/** Every change of what is playing, outside a screen; returns how to stop. */
export const watchNow = (l: (now: Now) => void) => { const run = () => l(now); listeners.add(run); return () => { listeners.delete(run); }; };

// ---- the native side ----
let pl: AudioPlaylist | null = null;
/** Track ids in the native playlist, in its order, and the file each was loaded from. Kept in step with every change. */
let mirror: string[] = [];
let mirrorUris = new Map<string, string>();
let applying = false;
let quietUntil = 0;
/** After a reload, until the song reports playing on (or 5 s): its time-0 reports are not a finished song. */
let settleUntil = 0;

const byId = () => new Map(getData().tracks.map(t => [t.id, t]));
const uriOf = (t: Track) => new File(music(), ...t.file.split('/')).uri;
const loopOf = (q: Q.Queue): AudioPlaylistLoopMode => (q.repeat === 'one' ? 'single' : q.repeat === 'all' ? 'all' : 'none');
export const CANT_QUEUE = "This song can't be played on iPhone, so it wasn't added to the queue.";
const queue = (): Q.Queue => getData().settings.queue ?? Q.EMPTY;

/** Only songs that exist and the iPhone can play may go in the queue. */
export function playableIds(ids: readonly string[]): string[] {
  const m = byId();
  return ids.filter(id => m.get(id)?.playable);
}

function lockScreen(t: Track | undefined) {
  if (!pl || !t) return;
  const meta = {
    title: t.title,
    artist: t.artist ?? artistOf(t),
    albumTitle: t.album ?? undefined,
    artworkUrl: t.art ? new File(covers(), t.art).uri : undefined,
  };
  try { pl.updateLockScreenMetadata(meta); } catch (e) { console.warn('lock screen', e); }
}

// Play counting: seconds actually listened to this song this time (seeking does not count). Starts afresh whenever
// the song at the playing position changes, whoever changed it.
let listenId: string | null = null;
let listened = 0;
let lastTime = 0;
let counted = false;
function newListen(id: string | null = listenId) { listenId = id; listened = 0; counted = false; }

/** Leaving the current song by choice (Next, a tap in the queue, the lock-screen button): a short listen is a skip. */
function maybeSkip() {
  if (!listenId || counted || !countsAsSkip(listened)) return;
  try { recordSkip(listenId, Date.now()); } catch (e) { console.warn('skip', e); }
  counted = true; // never counted twice for one listen
}

/**
 * For a move by hand: what to record once the move has really happened. If the queue can't be saved the song carries
 * on, and a skip recorded early would also stop that listen from ever counting as a play.
 */
function skipIfMoved(): () => void {
  const id = listenId, was = !!id && !counted && countsAsSkip(listened);
  return () => {
    if (!was || !id) return;
    try { recordSkip(id, Date.now()); } catch (e) { console.warn('skip', e); }
    if (listenId === id) counted = true;
  };
}

/** Shuffle that spreads artists out, plays songs you haven't heard lately first, and leaves out "Don't play in shuffle" songs. */
const mix = () => Q.mixFor(getData().tracks);

/** One more play on the song. A rating may be asked for when the person is next back on the Library (rate.ts). */
function countPlay(id: string) {
  try { recordPlay(id); } catch { return; } // a full phone: the play is lost, the music keeps playing
  notePlay();
}

/** "End of this song" on the sleep timer: also when repeat-one starts the same song again. */
function sleepAtEnd(): boolean {
  if (now.sleepAt !== 'end' || !pl) return false;
  pl.pause();
  wantPlay = false;
  setNow({ sleepAt: null, playing: false });
  return true;
}

// ---- a song that won't load ----
// Timing is the only signal here (APP-CHECKLIST 43ac, read 2026-11-18): expo-audio's iOS playlist
// (node_modules/expo-audio/ios/AudioPlaylist.swift) forwards only AVPlayerItem's readyToPlay, never .failed, and its
// repeat-one restart is a bare seek to zero with no event of its own; the status carries no error field.
/** True from a play request until a pause: lets a song that never loads be told apart from one that is paused. */
let wantPlay = false;
let stuckSince = 0;
let loadCheck: ReturnType<typeof setTimeout> | null = null;
const STUCK_MS = 4000;
// Rule 43cm: short waits are timed on the phone's steady clock, which a time-zone or manual clock change never moves.
const since = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

function checkLoad(s: { playing: boolean; isLoaded: boolean; isBuffering: boolean }) {
  const stuck = wantPlay && !!Q.current(queue()) && !s.playing && !s.isLoaded && !s.isBuffering;
  if (!stuck) {
    stuckSince = 0;
    if (now.failed && s.isLoaded) setNow({ failed: false });
    return;
  }
  stuckSince ||= since() || 1;
  if (!now.failed && since() - stuckSince >= STUCK_MS) setNow({ failed: true, playing: false });
}

/** Status updates may stop for a file that never loads, so look once more after a play request. */
function watchLoad() {
  if (loadCheck) clearTimeout(loadCheck);
  stuckSince = 0;
  loadCheck = setTimeout(() => {
    loadCheck = null;
    if (pl) checkLoad({ playing: pl.playing, isLoaded: pl.isLoaded, isBuffering: false });
    if (pl && !now.failed && wantPlay && !pl.playing && !pl.isLoaded) setNow({ failed: true, playing: false });
  }, STUCK_MS + 500);
}

function startPlaying() {
  if (!pl) return;
  wantPlay = true;
  setNow({ failed: false });
  pl.play();
  watchLoad();
}

function onStatus(s: AudioPlaylistStatus) {
  const id = mirror[s.currentIndex] ?? null;
  if (id !== listenId) { newListen(id); lastTime = s.currentTime; }
  const step = s.currentTime - lastTime;
  // Playing however it started (the lock screen, headphones, CarPlay play straight on the phone): a song that then won't
  // load gets Try again / Skip, as one started with the app's own Play button does.
  if (s.playing) wantPlay = true;
  if (s.playing && step > 0 && step < 2) listened += step;
  // Repeat-one started the song again on its own: the clock wrapped from near the end to the start (any length of song).
  // Not while our own queue changes settle: the native rebuild reports time 0 then, which is not a finished song.
  if (settleUntil && s.isLoaded && s.playing && step > 0 && step < 2) settleUntil = 0;
  const ours = applying || since() < quietUntil || since() < settleUntil;
  // Paused from outside the app (the lock screen, headphones, CarPlay) on a song that had loaded: no play request is left,
  // so the next song not loading while paused is not a failure, and nothing is watched for.
  if (!ours && id === now.id && now.playing && !s.playing && s.isLoaded && !s.isBuffering && !s.didJustFinish) {
    wantPlay = false;
    if (loadCheck) { clearTimeout(loadCheck); loadCheck = null; }
  }
  // Moved while paused (the lock screen's scrubber): saved, so the app reopens where the phone showed.
  if (!ours && id === now.id && id && !s.playing && s.isLoaded && Math.abs(s.currentTime - now.time) >= 1) savePosition(s.currentTime);
  const wrapped = step < 0 && (lastTime >= s.duration - 1.5 || step < -5);
  const restarted = !ours && queue().repeat === 'one' && (s.didJustFinish || wrapped);
  lastTime = s.currentTime;
  if (restarted) {
    newListen(id);
    if (sleepAtEnd()) return;
  }
  // The last song ended with repeat off: no next song, so no track change to spend "end of this song" on. It is spent
  // here, or it would stop the next queue after its first song.
  // A real finish counts even while a queue change settles (it is the native player's own event, never one of ours).
  if (s.didJustFinish && queue().repeat !== 'one' && Q.next(queue()) === null && now.sleepAt === 'end' && sleepAtEnd()) return;
  if (id && !counted && countsAsPlay(listened, s.duration)) { counted = true; countPlay(id); }
  if (s.playing && Math.floor(s.currentTime) % 5 === 0) savePosition(s.currentTime);
  checkLoad(s);
  if (now.id !== id || now.playing !== s.playing || Math.abs(now.time - s.currentTime) >= 0.5 || now.duration !== s.duration)
    setNow({ id, playing: s.playing, time: s.currentTime, duration: s.duration });
}

function onTrackChanged() {
  // Events from our own inserts, removes and skips can arrive after them; only the phone's own moves (a song ending,
  // the lock-screen buttons) change the queue, and the native index is read now rather than trusted from the event.
  if (applying || since() < quietUntil || !pl) return;
  const i = pl.currentIndex;
  // The lock-screen Next button moved on early (a song that ran to its end is not a skip).
  if (mirror[i] !== listenId && now.duration > 0 && lastTime < now.duration - 3) maybeSkip();
  newListen(mirror[i] ?? null);
  lastTime = 0;
  // Now shows the song the phone moved to at once, even if it then fails to load.
  setNow({ id: mirror[i] ?? null, time: 0, duration: 0 });
  const q = queue();
  if (i !== q.at && i >= 0 && i < mirror.length) {
    // The phone has already moved on; if the new place can't be saved it is picked up again at the next change.
    try { saveQueue(Q.goTo(q, i), true); } catch (e) { console.warn('queue save', e); }
  }
  lockScreen(byId().get(mirror[i]));
  if (sleepAtEnd()) return;
  if (wantPlay) watchLoad(); // a damaged next song shows Try again / Skip like one picked by hand
}

function ensure(): AudioPlaylist {
  if (pl) return pl;
  pl = createAudioPlaylist({ updateInterval: 500, loop: loopOf(queue()) });
  pl.addListener('playlistStatusUpdate', onStatus);
  pl.addListener('trackChanged', onTrackChanged);
  try { pl.setActiveForLockScreen(true, undefined, { showSeekForward: false, showSeekBackward: false }); } catch (e) { console.warn('lock screen', e); }
  return pl;
}

/**
 * Makes the native playlist match the queue. `prev` is the queue before the change. `rebuild` reloads every song
 * (after files moved, or to try a song again). When the same song stays current, its place and playing state are
 * kept, so "Play next", a reorder or a library change never restarts or stops it.
 */
function sync(q: Q.Queue, prev: Q.Queue, rebuild = false) {
  const p = ensure();
  const m = byId();
  const ids = q.order.filter(id => m.has(id));
  const playingId = mirror[p.currentIndex] ?? null;
  const keepSong = playingId !== null && playingId === Q.current(q);
  const was = { time: p.currentTime, playing: p.playing };
  // Anchor on what the phone is actually playing, so a reorder or "Play next" never cuts the song.
  const from = playingId === Q.current(prev) ? p.currentIndex : -1;
  const ops: Op[] = rebuild ? [{ kind: 'reset', ids }] : syncOps(mirror, ids, { from, to: q.at });
  const uris = new Map<string, string>();
  applying = true;
  try {
    for (const op of ops) {
      if (op.kind === 'reset') {
        p.clear();
        for (const id of op.ids) { const u = uriOf(m.get(id)!); uris.set(id, u); p.add({ uri: u }); }
      } else if (op.kind === 'remove') p.remove(op.at);
      else { const u = uriOf(m.get(op.id)!); uris.set(op.id, u); p.insert({ uri: u }, op.at); }
    }
    mirror = ids;
    mirrorUris = new Map(ids.map(id => [id, uris.get(id) ?? mirrorUris.get(id) ?? uriOf(m.get(id)!)]));
    p.loop = loopOf(q);
    if (q.at >= 0 && p.currentIndex !== q.at) p.skipTo(q.at);
    if (keepSong && ops.length) {
      if (Math.abs(p.currentTime - was.time) > 0.25) void p.seekTo(was.time);
      if (was.playing && !p.playing) p.play();
    }
  } finally {
    applying = false;
    quietUntil = since() + 400;
    if (ops.some(o => o.kind === 'reset')) settleUntil = since() + 5000;
  }
  if (!keepSong) { newListen(Q.current(q)); lastTime = 0; }
  lockScreen(m.get(Q.current(q) ?? ''));
}

/**
 * Every queue change goes through here: saved (with the song position going back to 0 when the song changes),
 * mirrored, and optionally started. If it can't be saved, nothing changes and the reason is shown.
 */
function apply(next: Q.Queue, play?: boolean): boolean {
  const prev = queue();
  try { saveQueue(next, Q.current(next) !== Q.current(prev)); } catch (e) {
    console.warn('queue save', e);
    setFlash(errorWords(e, SAVE_FAILED));
    return false;
  }
  sync(next, prev);
  if (Q.current(next) === null) { pl?.pause(); wantPlay = false; setNow({ id: null, playing: false, time: 0, failed: false }); return true; }
  if (play) startPlaying();
  return true;
}

// ---- what the buttons do ----
export const playList = (ids: readonly string[], start: number) => {
  const can = new Set(playableIds(ids));
  const k = Q.keepPlayable(ids, start, id => can.has(id));
  apply(Q.playList(queue(), k.ids, k.at, Math.random, mix()), true);
};
export const shuffleAll = (ids: readonly string[]) => apply(Q.shuffleAll({ ...queue(), shuffle: true }, playableIds(ids), Math.random, mix()), true);
/** A song that is gone or can't play never goes in the queue, where it would stop the songs after it. */
const canQueue = (id: string) => {
  if (playableIds([id]).length) return true;
  setFlash(CANT_QUEUE);
  return false;
};
export const playNext = (id: string) => canQueue(id) && apply(Q.playNext(queue(), id));
export const addToQueue = (id: string) => canQueue(id) && apply(Q.addToQueue(queue(), id));
export const removeAt = (i: number, shown = queue()) => shown === queue() && apply(Q.removeAt(shown, i));
export const moveInQueue = (from: number, to: number, shown = queue()) => shown === queue() && apply(Q.move(shown, from, to));
export const jumpTo = (i: number) => { const skip = i !== queue().at ? skipIfMoved() : () => {}; if (apply(Q.goTo(queue(), i), true)) skip(); };
export const setShuffle = (on: boolean) => apply(Q.setShuffle(queue(), on, Math.random, mix()));
/** Empties Up Next in one tap; the playing song carries on. */
export const clearUpcoming = (shown: Q.Queue) => shown === queue() && apply(Q.clearUpcoming(shown));
export const cycleRepeat = () => apply({ ...queue(), repeat: Q.cycleRepeat(queue().repeat) });

export function toggle() {
  const p = ensure();
  if (p.playing) { p.pause(); wantPlay = false; }
  else if (Q.current(queue())) startPlaying();
}

export function next() {
  const i = Q.next(queue());
  if (i === null) { pl?.pause(); wantPlay = false; return; }
  const skip = skipIfMoved();
  if (apply(Q.goTo(queue(), i), now.playing || now.failed)) skip();
}

export function previous() {
  const r = Q.previous(queue(), now.time);
  if (r === 'restart') seek(0); // the start of the song, saved like any chosen place (paused too)
  else apply(Q.goTo(queue(), r), now.playing);
}

/** A song that wouldn't load: load it again and play. */
export function retry() {
  const q = queue();
  if (!Q.current(q)) return;
  sync(q, q, true);
  startPlaying();
}

/** A chosen place is saved at once, playing or paused, so the app reopens where Now Playing showed. */
export const seek = (seconds: number) => {
  const t = Math.max(0, seconds);
  void pl?.seekTo(t);
  lastTime = t;
  if (Q.current(queue())) savePosition(t);
};

/** Pro: 0.5x to 2x, for podcasts and practice. */
export function setSpeed(rate: number) {
  setSetting('speed', rate); // refuses without Pro
  if (pl) pl.playbackRate = rate;
}

/** The saved speed, once Pro is known (the purchase check can finish after the player started). */
function applySpeed() {
  const s = getData().settings.speed;
  if (pl) pl.playbackRate = s !== 1 && isPro() ? s : 1;
}

let sleepTimer: ReturnType<typeof setTimeout> | null = null;
/** Pro: stop after some minutes, or at the end of this song. Null turns it off. */
export function setSleep(after: number | 'end' | null) {
  if (after !== null && !isPro()) throw new AppError(NEEDS_PRO.sleep);
  if (sleepTimer) clearTimeout(sleepTimer);
  sleepTimer = null;
  if (typeof after === 'number') {
    sleepTimer = setTimeout(() => { pl?.pause(); wantPlay = false; setNow({ sleepAt: null }); }, after * 60_000);
    setNow({ sleepAt: Date.now() + after * 60_000 });
  } else setNow({ sleepAt: after });
}

/** After a scan changed the library: gone songs leave the native list, and moved files are loaded from where they are now. */
export function resync() {
  if (!pl || applying) return;
  const q = queue();
  const m = byId();
  const moved = mirror.some(id => { const t = m.get(id); return !!t && mirrorUris.get(id) !== uriOf(t); });
  const ids = q.order.filter(id => m.has(id));
  if (moved || ids.length !== mirror.length || ids.some((id, i) => mirror[i] !== id)) sync(q, q, moved);
}

let started = false;
/** At launch: background audio, the lock screen, and the queue as it was left (paused, at the same second). */
export async function startPlayer() {
  if (started) return;
  started = true;
  try {
    await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' });
  } catch (e) { console.warn('audio mode', e); }
  const q = queue();
  const m = byId(); // once, not once per song in the queue
  const valid = Q.dropMissing(q, id => !!m.get(id)?.playable);
  if (valid !== q) { try { saveQueue(valid, Q.current(valid) !== Q.current(q)); } catch (e) { console.warn('queue save', e); } }
  sync(queue(), { ...Q.EMPTY });
  applySpeed();
  // Pro ending (a refund) takes its extras away at once: the speed goes back to 1x and a sleep timer is turned off, since
  // its Off control sits behind Pro too.
  onProChange(() => { applySpeed(); if (!isPro() && now.sleepAt !== null) setSleep(null); });
  const s = getData().settings;
  if (pl && Q.current(queue()) && s.position > 0) { lastTime = s.position; void pl.seekTo(s.position); }
  let tracks = getData().tracks;
  onChange(() => {
    const t = getData().tracks;
    if (t === tracks) return;
    tracks = t;
    resync();
  });
}
