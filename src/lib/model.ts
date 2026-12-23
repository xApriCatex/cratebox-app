// What the app stores besides the music files themselves: one row per song (the index of the files, plus plays and
// ratings), playlists, smart playlists and settings. The files are the truth; every song row can be rebuilt from them.
import { type Rule, type Smart, SMART_SORTS, type Track } from './library';
import type { Queue } from './queue';

export type Playlist = { id: string; name: string; items: string[]; createdAt: number; updatedAt: number };

export type Theme = 'paper' | 'night' | 'moss' | 'ember';

export type Settings = {
  theme: Theme;
  /** Pro: 0.5 to 2. */
  speed: number;
  /** The queue and where it was, so the app reopens on the same song. */
  queue: Queue | null;
  position: number;
  /** The empty-library sample tracks have been offered and turned down (or used). */
  samplesSeen: boolean;
  /** How many of the rating prompt's moments are used up (rate.ts). Missing until this version has counted a play. */
  rateAsked?: number;
};

export const DEFAULT_SETTINGS: Settings = { theme: 'paper', speed: 1, queue: null, position: 0, samplesSeen: false };

export type Data = { tracks: Track[]; playlists: Playlist[]; smart: Smart[]; settings: Settings };

export const blank = (): Data => ({ tracks: [], playlists: [], smart: [], settings: { ...DEFAULT_SETTINGS } });

export function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

const str = (v: unknown): v is string => typeof v === 'string';
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const optStr = (v: unknown) => v === null || str(v);
const optNum = (v: unknown) => v === null || num(v);

/** A rescan can recreate file details, but only a listener or a restore can supply these choices. */
export const hasSongData = (t: Track) => !!(t.plays || t.rating || t.lastPlayed || t.skips || t.lastSkipped || t.noShuffle);

export function isTrack(t: unknown): t is Track {
  const x = t as Track;
  return !!x && str(x.id) && str(x.file) && !!x.file && num(x.size) && str(x.title) && optStr(x.artist) && optStr(x.albumArtist)
    && optStr(x.album) && optNum(x.trackNo) && optNum(x.discNo) && optNum(x.year) && optStr(x.genre) && optNum(x.duration)
    && optStr(x.art) && typeof x.playable === 'boolean' && num(x.addedAt) && num(x.plays) && x.plays >= 0
    && optNum(x.lastPlayed) && num(x.rating) && x.rating >= 0 && x.rating <= 5
    && (x.mtime === undefined || optNum(x.mtime)) && (x.tagsOk === undefined || typeof x.tagsOk === 'boolean')
    && (x.skips === undefined || (num(x.skips) && x.skips >= 0)) && (x.lastSkipped === undefined || optNum(x.lastSkipped))
    && (x.noShuffle === undefined || typeof x.noShuffle === 'boolean')
    && (x.unavailable === undefined || typeof x.unavailable === 'boolean');
}

export function isPlaylist(p: unknown): p is Playlist {
  const x = p as Playlist;
  return !!x && str(x.id) && str(x.name) && Array.isArray(x.items) && x.items.every(str) && num(x.createdAt) && num(x.updatedAt);
}

/** Each field with only the tests and kind of value the editor can make: anything else would break the Playlists tab. */
export const DAYS_MAX = 36500;
export function isRule(r: unknown): r is Rule {
  const x = r as Rule;
  if (!x || typeof x !== 'object') return false;
  const n = (lo: number, hi: number) => num(x.value) && Number.isFinite(x.value as number) && (x.value as number) >= lo && (x.value as number) <= hi;
  const text = ['contains', 'is', 'notContains', 'isNot', 'startsWith'];
  const cmp = ['atLeast', 'atMost', 'is'];
  const when = ['never', 'withinDays', 'notWithinDays'];
  switch (x.field) {
    case 'title': case 'genre': case 'artist': case 'album': case 'folder': case 'format': return text.includes(x.op) && str(x.value);
    case 'year': return cmp.includes(x.op) && n(0, 9999);
    case 'plays': case 'skips': return cmp.includes(x.op) && n(0, 1e9);
    case 'rating': return cmp.includes(x.op) && n(0, 5);
    case 'length': return (x.op === 'atLeast' || x.op === 'atMost') && n(0, 6000);
    case 'played': case 'skipped': return when.includes(x.op) && n(0, DAYS_MAX);
    case 'added': return (x.op === 'withinDays' || x.op === 'notWithinDays') && n(0, DAYS_MAX);
    case 'playlist': return (x.op === 'in' || x.op === 'notIn') && str(x.value) && !!x.value;
    default: return false;
  }
}

export function isSmart(s: unknown): s is Smart {
  const x = s as Smart;
  return !!x && str(x.id) && str(x.name) && (x.match === 'all' || x.match === 'any') && Array.isArray(x.rules)
    && x.rules.every(isRule)
    && (x.limit === null || (num(x.limit) && x.limit >= 1)) && SMART_SORTS.includes(x.sort)
    && (x.limitBy === undefined || x.limitBy === 'songs' || x.limitBy === 'minutes');
}

const THEMES: Theme[] = ['paper', 'night', 'moss', 'ember'];

/** Settings with every damaged or missing value put back to its default. */
export function cleanSettings(raw: Record<string, unknown>): Settings {
  const s = { ...DEFAULT_SETTINGS };
  if (THEMES.includes(raw.theme as Theme)) s.theme = raw.theme as Theme;
  if (num(raw.speed) && raw.speed >= 0.5 && raw.speed <= 2) s.speed = raw.speed;
  const q = raw.queue as Queue | null;
  if (q && Array.isArray(q.order) && q.order.every(str) && Array.isArray(q.original) && q.original.every(str) && num(q.at)
    && q.at >= -1 && q.at < q.order.length && typeof q.shuffle === 'boolean' && ['off', 'all', 'one'].includes(q.repeat)
    && num(q.nextCount) && q.nextCount >= 0) s.queue = q;
  if (num(raw.position) && raw.position >= 0) s.position = raw.position;
  if (typeof raw.samplesSeen === 'boolean') s.samplesSeen = raw.samplesSeen;
  if (num(raw.rateAsked) && Number.isInteger(raw.rateAsked) && raw.rateAsked >= 0) s.rateAsked = raw.rateAsked;
  return s;
}

/** Keeps only rows that make sense, and counts the rest (a damaged file) so the app can say so. */
export function checkData(raw: { tracks?: unknown[]; playlists?: unknown[]; smart?: unknown[]; settings?: Record<string, unknown> }) {
  const tracks = (raw.tracks ?? []).filter(isTrack);
  const playlists = (raw.playlists ?? []).filter(isPlaylist);
  const smart = (raw.smart ?? []).filter(isSmart);
  const rawSettings = raw.settings ?? {};
  const settings = cleanSettings(rawSettings);
  // A saved setting that had to be put back to its default counts as damage too, so the repair notice tells the truth.
  const resetSettings = (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[])
    .filter(k => rawSettings[k] !== undefined && rawSettings[k] !== settings[k]).length;
  const bad = (raw.tracks?.length ?? 0) - tracks.length + (raw.playlists?.length ?? 0) - playlists.length + (raw.smart?.length ?? 0) - smart.length
    + resetSettings;
  return { data: { tracks, playlists, smart, settings } as Data, bad };
}
