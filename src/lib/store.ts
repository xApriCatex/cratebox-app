// The library in memory, mirrored to storage on every change. Screens read it with useData() and refresh by themselves.
// Copied from Quarterbook's store: a read that fails never lets an empty stand-in save over the real library.
import { useSyncExternalStore } from 'react';

import * as db from './db';
import { pointsAt, type Smart, type Track } from './library';
import { blank, type Data, newId, type Playlist, type Settings } from './model';
import { isPro, NEEDS_PRO } from './pro';
import { current, dropMissing, EMPTY, type Queue } from './queue';
import { AppError } from './error-words';

export const SAVE_FAILED = "Couldn't save: there may be no room left on this phone. Nothing was changed. Free up some space and try again.";
export const READ_FAILED = "Cratebox couldn't open your library, so it isn't saving anything in case that overwrites it. Your music files are safe in the Files app. Close Cratebox fully and open it again.";
export const READ_BACK = 'Your library is back. Nothing was changed; please do that again.';

let readFailed = false;
let justRecovered = false;
// Saved rows that were damaged and left out when the library was read. They are still in the saved library, so a backup
// made now would quietly miss them. A restore rewrites the whole library, which leaves nothing damaged behind.
let damaged = 0;

function store<T>(step: () => T): T {
  if (readFailed && !retryRead()) throw new AppError(READ_FAILED);
  if (justRecovered) { justRecovered = false; throw new AppError(READ_BACK); }
  try {
    const result = step();
    if (damaged) damaged = db.loadProblem();
    setNotice({ saveFailed: false });
    return result;
  } catch (e) {
    console.warn('storage', e);
    setNotice({ saveFailed: true });
    listeners.forEach(l => l());
    throw new AppError(SAVE_FAILED);
  }
}

function firstRead(): Data {
  try { return db.loadAll(); } catch (e) { console.warn('storage read', e); readFailed = true; return blank(); }
}
let data: Data = firstRead();
damaged = readFailed ? 0 : db.loadProblem();
let visible = project(data);
let libraryVersion = 0;
const listeners = new Set<() => void>();

export function retryRead(): boolean {
  if (!readFailed && !damaged) return true;
  let next: Data;
  try { next = db.loadAll(); } catch { return false; }
  justRecovered = readFailed;
  readFailed = false;
  damaged = db.loadProblem();
  setNotice({ readFailed: false, problem: db.unreadRows() });
  commit(next);
  return true;
}

function project(next: Data, previous?: Data, previousView?: Data): Data {
  const sameTracks = previous?.tracks === next.tracks;
  const tracks = sameTracks && previousView ? previousView.tracks
    : next.tracks.some(t => t.unavailable) ? next.tracks.filter(t => !t.unavailable) : next.tracks;
  if (tracks === next.tracks) return next;
  const saved = next.settings.queue;
  let queue = saved;
  if (sameTracks && previousView && previous?.settings.queue === saved) queue = previousView.settings.queue;
  else if (saved) {
    const hidden = new Set(next.tracks.filter(t => t.unavailable).map(t => t.id));
    queue = dropMissing(saved, id => !hidden.has(id));
  }
  return { ...next, tracks, settings: queue === saved ? next.settings
    : { ...next.settings, queue, position: current(queue ?? EMPTY) === current(saved ?? EMPTY) ? next.settings.position : 0 } };
}

function commit(next: Partial<Data>) {
  const previous = data;
  data = { ...data, ...next };
  visible = project(data, previous, visible);
  listeners.forEach(l => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export const onChange = (l: () => void) => subscribe(l);
export const useData = (): Data => useSyncExternalStore(subscribe, () => visible, () => visible);
export const getData = (): Data => visible;
export const getSavedData = (): Data => data;
export const savedLibraryVersion = () => libraryVersion;
/** True while the saved library could not be read: nothing may be deleted on the strength of the empty stand-in. */
export const libraryUnreadable = () => readFailed;
/** How many saved items were damaged and left out of the library as read (0 when all of it read cleanly). */
export const libraryDamaged = () => (readFailed ? 0 : damaged);

type Notice = { flash: { text: string; at: number } | null; problem: number; readFailed: boolean; saveFailed: boolean };
let notice: Notice = { flash: null, problem: readFailed ? 0 : db.unreadRows(), readFailed, saveFailed: false };
function setNotice(n: Partial<Notice>) { notice = { ...notice, ...n }; }
export const useNotices = (): Notice => useSyncExternalStore(subscribe, () => notice, () => notice);
export const savingBlocked = () => notice.readFailed || notice.saveFailed;

export function retrySaving() {
  if (!retryRead()) return false;
  justRecovered = false;
  if (!notice.saveFailed) return true;
  try { store(db.checkWritable); } catch { return false; }
  listeners.forEach(l => l());
  return true;
}
/** The damaged-entries notice has been read; the entries themselves stay as they are. */
export function dismissProblem() { setNotice({ problem: 0 }); commit({}); }
export function setFlash(text: string) { setNotice({ flash: { text, at: Date.now() } }); commit({}); }

// ---- songs ----
/**
 * Discovery hides unavailable songs without removing their saved choices. Only a user-confirmed deletion prunes
 * the saved queue and playlists.
 */
export function applyScan(found: readonly Track[], gone: readonly string[], hide: readonly string[] = []) {
  // A damaged row never stops the rest of the library (it is kept as it is). Its file found again keeps its id.
  const known = new Set(data.tracks.map(t => t.id));
  const put = damaged ? found.map(t => {
    const id = known.has(t.id) ? undefined : db.damagedId(t);
    return id && !known.has(id) ? { ...t, id } : t;
  }) : found;
  const putIds = new Set(put.map(t => t.id));
  const goneSet = new Set(gone);
  const hidden = new Set(hide);
  const sidelined = data.tracks.filter(t => hidden.has(t.id) && !t.unavailable && !putIds.has(t.id) && !goneSet.has(t.id))
    .map(t => ({ ...t, unavailable: true }));
  if (!put.length && !gone.length && !sidelined.length) return;
  const playlists = data.playlists
    .filter(p => p.items.some(id => goneSet.has(id)))
    .map(p => ({ ...p, items: p.items.filter(id => !goneSet.has(id)), updatedAt: Date.now() }));
  const q = data.settings.queue;
  const queue = q && gone.length ? dropMissing(q, id => !goneSet.has(id)) : q;
  // The playing song gone: the one that takes its place starts from the beginning, not at the gone song's second.
  const resetPosition = !!q && current(queue ?? EMPTY) !== current(q);
  store(() => db.batch(() => {
    db.putTracks(sidelined);
    db.putTracks(put);
    db.delTracks(gone);
    db.putPlaylists(playlists);
    if (queue !== q) db.putSetting('queue', queue);
    if (resetPosition) db.putSetting('position', 0);
  }));
  for (const t of sidelined) putIds.add(t.id);
  const changed = new Map(playlists.map(p => [p.id, p]));
  commit({
    tracks: [...data.tracks.filter(t => !putIds.has(t.id) && !goneSet.has(t.id)), ...put, ...sidelined],
    playlists: data.playlists.map(p => changed.get(p.id) ?? p),
    settings: { ...data.settings, queue, ...(resetPosition ? { position: 0 } : {}) },
  });
}

function updateTrack(id: string, f: (t: Track) => Track) {
  const t = data.tracks.find(x => x.id === id);
  if (!t) return;
  const next = f(t);
  store(() => db.putTracks([next]));
  commit({ tracks: data.tracks.map(x => (x.id === id ? next : x)) });
}

// A clock set back never makes a play or skip look older than the last one recorded (43cm).
const later = (now: number, last: number | null | undefined) => (last != null && last > now ? last + 1 : now);
/** Counted once a song has played most of the way (the player decides when). */
export const recordPlay = (id: string, now = Date.now()) => updateTrack(id, t => ({ ...t, plays: t.plays + 1, lastPlayed: later(now, t.lastPlayed) }));
/** An early skip (the player decides what counts). */
export const recordSkip = (id: string, now = Date.now()) => updateTrack(id, t => ({ ...t, skips: (t.skips ?? 0) + 1, lastSkipped: later(now, t.lastSkipped) }));
/** "Don't play in shuffle" on or off for a song. */
export const setNoShuffle = (id: string, on: boolean) => updateTrack(id, t => ({ ...t, noShuffle: on }));
export const setRating = (id: string, stars: number) => updateTrack(id, t => ({ ...t, rating: Math.max(0, Math.min(5, Math.round(stars))) }));

// ---- playlists (free, without limit) ----
const cleanName = (s: string) => s.trim().replace(/\s+/g, ' ');

function savePlaylist(p: Playlist) {
  store(() => db.putPlaylist(p));
  commit({ playlists: [...data.playlists.filter(x => x.id !== p.id), p] });
  return p;
}

export function createPlaylist(name: string, items: string[] = []): Playlist {
  const n = cleanName(name);
  if (!n) throw new AppError('Give the playlist a name.');
  const now = Date.now();
  // Read at the moment of saving: a song a scan or restore removed meanwhile never becomes a dead entry (43cj).
  const have = new Set(visible.tracks.map(t => t.id));
  return savePlaylist({ id: newId(), name: n, items: items.filter(t => have.has(t)), createdAt: now, updatedAt: now });
}

function editPlaylist(id: string, f: (p: Playlist) => Partial<Playlist>) {
  const p = data.playlists.find(x => x.id === id);
  if (!p) throw new AppError('That playlist has been deleted.');
  return savePlaylist({ ...p, ...f(p), updatedAt: Date.now() });
}

export function renamePlaylist(id: string, name: string) {
  const n = cleanName(name);
  if (!n) throw new AppError('Give the playlist a name.');
  return editPlaylist(id, () => ({ name: n }));
}

/** Adds songs to the end. A song can be on a playlist more than once, as in every music app. */
/** Only songs still in the library go on: a song a scan removed while it was ticked never becomes a dead entry. */
export function addToPlaylist(id: string, trackIds: readonly string[]) {
  const have = new Set(getData().tracks.map(t => t.id));
  const ok = trackIds.filter(t => have.has(t));
  if (!ok.length) throw new AppError(trackIds.length === 1 ? 'That song is no longer in your library.' : 'Those songs are no longer in your library.');
  return editPlaylist(id, p => ({ items: [...p.items, ...ok] }));
}

/** `expected` is the song the menu was opened on: if the playlist changed since, nothing moves (43bw). */
const MOVED = 'That playlist changed since you opened the menu. Nothing was changed; try again.';
export const removeFromPlaylist = (id: string, index: number, expected?: string) =>
  editPlaylist(id, p => {
    if (expected !== undefined && p.items[index] !== expected) throw new AppError(MOVED);
    return { items: p.items.filter((_, i) => i !== index) };
  });

export function movePlaylistItem(id: string, from: number, to: number, expected?: string) {
  return editPlaylist(id, p => {
    const items = p.items.slice();
    if (expected !== undefined && items[from] !== expected) throw new AppError(MOVED);
    if (from < 0 || from >= items.length || to < 0 || to >= items.length) return {};
    const [x] = items.splice(from, 1);
    items.splice(to, 0, x);
    return { items };
  });
}

export function deletePlaylist(id: string) {
  store(() => db.delPlaylist(id));
  commit({ playlists: data.playlists.filter(p => p.id !== id) });
}

// ---- smart playlists (Pro) ----
export function saveSmart(s: Omit<Smart, 'id'> & { id?: string }): Smart {
  if (!isPro()) throw new AppError(NEEDS_PRO.smart);
  const name = cleanName(s.name);
  if (!name) throw new AppError('Give the smart playlist a name.');
  const next: Smart = { ...s, name, id: s.id ?? newId() };
  // A list that, through others, would contain itself can never be worked out: refused before it is saved.
  const others = [...data.smart.filter(x => x.id !== next.id), next];
  if (next.rules.some(r => r.field === 'playlist' && pointsAt(others, r.value, next.id)))
    throw new AppError("A smart playlist can't include itself, or a smart playlist that already includes this one.");
  store(() => db.putSmart(next));
  commit({ smart: [...data.smart.filter(x => x.id !== next.id), next] });
  return next;
}

/** Anyone can delete one, Pro or not. */
export function deleteSmart(id: string) {
  store(() => db.delSmart(id));
  commit({ smart: data.smart.filter(s => s.id !== id) });
}

// ---- settings ----
/**
 * The one paid gate for settings (43cd): only a paid choice asks for Pro while Pro isn't owned. Turning a paid feature
 * off or choosing the free default never does, and a saved paid choice stays saved after Pro ends.
 */
export const needsPaid = <K extends keyof Settings>(key: K, value: Settings[K]): boolean =>
  !isPro() && ((key === 'speed' && value !== 1) || (key === 'theme' && value !== 'paper'));

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  if (needsPaid(key, value)) throw new AppError(key === 'speed' ? NEEDS_PRO.speed : NEEDS_PRO.theme);
  if (typeof value !== 'object' && value === data.settings[key]) return; // the value already in effect: nothing to write
  store(() => db.putSetting(key, value));
  commit({ settings: { ...data.settings, [key]: value } });
}

/** The queue, saved together with its position going back to 0 when the playing song changed. Throws if it can't save. */
export function saveQueue(q: Queue | null, resetPosition: boolean) {
  store(() => db.batch(() => { db.putSetting('queue', q); if (resetPosition) db.putSetting('position', 0); }));
  commit({ settings: { ...data.settings, queue: q, ...(resetPosition ? { position: 0 } : {}) } });
}

/** Where in the song the player is, saved every few seconds. Playback can continue when the write is refused. */
export function savePosition(seconds: number) {
  if (readFailed || !Number.isFinite(seconds) || seconds < 0) return;
  if (current(data.settings.queue ?? EMPTY) !== current(visible.settings.queue ?? EMPTY)) return;
  if (seconds === data.settings.position) return;
  try { store(() => db.putSetting('position', seconds)); } catch { return; }
  commit({ settings: { ...data.settings, position: seconds } });
}

/** Restoring a library backup: the songs' plays and ratings, playlists and smart playlists. */
export function replaceLibrary(next: Pick<Data, 'tracks' | 'playlists' | 'smart'>) {
  store(() => {
    if (damaged) {
      const changed = <T extends { id: string }>(before: T[], after: T[]) => {
        const byId = new Map(before.map(item => [item.id, item]));
        return after.filter(item => byId.get(item.id) !== item);
      };
      db.mergeAll({ tracks: changed(data.tracks, next.tracks), playlists: changed(data.playlists, next.playlists),
        smart: changed(data.smart, next.smart) });
    } else {
      db.replaceAll({ ...data, ...next });
    }
  });
  libraryVersion++;
  commit(next);
}
