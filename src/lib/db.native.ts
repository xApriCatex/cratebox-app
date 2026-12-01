// Phone storage: SQLite in Library/Application Support (not Documents, so the Files app shows only music).
// Nothing leaves the phone.
import * as SQLite from 'expo-sqlite';

import type { Smart, Track } from './library';
import { checkData, type Data, isTrack, type Playlist } from './model';
import { dirUri, support } from './paths.native';

// Opened on the first read, not when this file loads: an open or upgrade that fails reaches the store's guarded read,
// which shows "couldn't open your library" and refuses saves, instead of crashing the app at launch.
let handle: SQLite.SQLiteDatabase | null = null;
function open(): SQLite.SQLiteDatabase {
  if (handle) return handle;
  const d = SQLite.openDatabaseSync('cratebox.db', undefined, dirUri(support()));
  const v = d.getFirstSync<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0;
  for (let i = v; i < MIGRATIONS.length; i++) {
    d.withTransactionSync(() => {
      d.execSync(MIGRATIONS[i]);
      d.execSync(`PRAGMA user_version = ${i + 1}`);
    });
  }
  handle = d; // kept only once fully upgraded, so Try again opens and upgrades afresh
  return d;
}

// Each step runs once, in order; never edit an old step, add a new one.
const MIGRATIONS = [
  `CREATE TABLE track (id TEXT PRIMARY KEY NOT NULL, file TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, title TEXT NOT NULL,
     artist TEXT, album_artist TEXT, album TEXT, track_no INTEGER, disc_no INTEGER, year INTEGER, genre TEXT, duration REAL,
     art TEXT, playable INTEGER NOT NULL, added_at INTEGER NOT NULL, plays INTEGER NOT NULL DEFAULT 0, last_played INTEGER,
     rating INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE playlist (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, items TEXT NOT NULL, created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL);
   CREATE TABLE smart (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);
   CREATE TABLE setting (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);`,
  `ALTER TABLE track ADD COLUMN mtime INTEGER;
   ALTER TABLE track ADD COLUMN tags_ok INTEGER NOT NULL DEFAULT 1;`,
  `ALTER TABLE track ADD COLUMN skips INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE track ADD COLUMN last_skipped INTEGER;
   ALTER TABLE track ADD COLUMN no_shuffle INTEGER NOT NULL DEFAULT 0;`,
  `CREATE TABLE unavailable_track (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);`,
  // A song row that could not be read, moved here whole when its file is added again: never erased, never in the way.
  `CREATE TABLE set_aside (id TEXT NOT NULL, json TEXT NOT NULL);`,
];

// [field on Track, column]
const TRACK_COLS: [keyof Track, string][] = [
  ['id', 'id'], ['file', 'file'], ['size', 'size'], ['title', 'title'], ['artist', 'artist'], ['albumArtist', 'album_artist'],
  ['album', 'album'], ['trackNo', 'track_no'], ['discNo', 'disc_no'], ['year', 'year'], ['genre', 'genre'],
  ['duration', 'duration'], ['art', 'art'], ['playable', 'playable'], ['addedAt', 'added_at'], ['plays', 'plays'],
  ['lastPlayed', 'last_played'], ['rating', 'rating'], ['mtime', 'mtime'], ['tagsOk', 'tags_ok'],
  ['skips', 'skips'], ['lastSkipped', 'last_skipped'], ['noShuffle', 'no_shuffle'],
];
const PUT_TRACK = `INSERT INTO track (${TRACK_COLS.map(c => c[1]).join(', ')}) VALUES (${TRACK_COLS.map(() => '?').join(', ')})
  ON CONFLICT(id) DO UPDATE SET ${TRACK_COLS.slice(1).map(([, col]) => `${col} = excluded.${col}`).join(', ')}`;

function trackFrom(r: Record<string, unknown>): unknown {
  const t: Record<string, unknown> = {};
  for (const [k, c] of TRACK_COLS) t[k] = r[c];
  t.playable = r.playable === 1 || r.playable === true;
  t.tagsOk = r.tags_ok !== 0 && r.tags_ok !== false;
  t.mtime = r.mtime ?? null;
  t.skips = typeof r.skips === 'number' ? r.skips : 0;
  t.lastSkipped = r.last_skipped ?? null;
  t.noShuffle = r.no_shuffle === 1 || r.no_shuffle === true;
  return t;
}
// The phone's SQLite cuts text off at a NUL character (43db). A NUL has no meaning in a name or title, so it is dropped
// here, the one place text is stored, and the rest of the text is kept. JSON columns already store it as \u0000.
const noNul = <T>(v: T): T => (typeof v === 'string' && v.includes('\u0000') ? v.split('\u0000').join('') as T : v);
const trackRow = (t: Track) => TRACK_COLS.map(([k]) => noNul(
  k === 'playable' ? (t.playable ? 1 : 0) : k === 'tagsOk' ? (t.tagsOk === false ? 0 : 1) : k === 'noShuffle' ? (t.noShuffle ? 1 : 0)
    : k === 'skips' ? (t.skips ?? 0) : (t[k] ?? null))) as SQLite.SQLiteBindValue[];

// One transaction for a whole change (a scan's songs, playlists and queue together), so a failure or the app being
// closed halfway cannot leave songs deleted while a playlist or the queue still points at them. Steps inside share it.
let depth = 0;
function tx(f: () => void) {
  if (depth) { f(); return; }
  const d = open();
  depth++;
  try { d.withTransactionSync(f); } finally { depth--; }
}
export const batch = tx;

/** A write and its rollback exercise the main database without changing any stored choices. */
export function checkWritable() {
  const d = open();
  d.execSync('BEGIN IMMEDIATE');
  try { d.runSync("INSERT OR REPLACE INTO setting (key, value) VALUES ('storage_probe', 'null')"); }
  finally { d.execSync('ROLLBACK'); }
}

let problem = 0;
// Song rows left out of the last read as damaged. Their file can be found again by a scan.
let damagedSongs: Record<string, unknown>[] = [];
/** How many stored rows couldn't be read when the app started (0 when all is well). */
export const loadProblem = () => problem;

export function loadAll(): Data {
  const d = open();
  const settings: Record<string, unknown> = {};
  let unparsed = 0;
  for (const r of d.getAllSync<{ key: string; value: string }>('SELECT * FROM setting')) {
    try { settings[r.key] = JSON.parse(r.value); } catch { unparsed++; }
  }
  const playlists = d.getAllSync<Record<string, unknown>>('SELECT * FROM playlist').map(r => {
    try { return { id: r.id, name: r.name, items: JSON.parse(String(r.items)), createdAt: r.created_at, updatedAt: r.updated_at }; } catch { return null; }
  });
  const smart = d.getAllSync<{ json: string }>('SELECT json FROM smart').map(r => {
    try { return JSON.parse(r.json); } catch { return null; }
  });
  const unavailable = d.getAllSync<{ json: string }>('SELECT json FROM unavailable_track').map(r => {
    try { return { ...JSON.parse(r.json), unavailable: true }; } catch { return null; }
  });
  const rows = d.getAllSync<Record<string, unknown>>('SELECT * FROM track');
  damagedSongs = rows.filter(r => !isTrack(trackFrom(r)));
  const tracks = [...rows.map(trackFrom), ...unavailable];
  const { data, bad } = checkData({ tracks, playlists, smart, settings });
  problem = bad + unparsed;
  return data;
}

/** The id a damaged row has for this very file, so the song found again keeps its places on playlists. */
export const damagedId = (t: Pick<Track, 'file' | 'size'>): string | undefined => {
  const r = damagedSongs.find(x => x.file === t.file && x.size === t.size);
  return typeof r?.id === 'string' && r.id ? r.id : undefined;
};

/** The damaged row holding this file or id moves aside as it is, or the healthy one could never be saved beside it. */
function setAside(d: SQLite.SQLiteDatabase, t: Track) {
  for (const r of damagedSongs) {
    if (r.file !== t.file && r.id !== t.id) continue;
    if (!d.runSync('DELETE FROM track WHERE id IS ? AND file IS ? AND added_at IS ?', r.id as string, r.file as string, r.added_at as number).changes) continue;
    d.runSync('INSERT INTO set_aside (id, json) VALUES (?, ?)', String(r.id), JSON.stringify(r));
  }
}

/** Adds or updates many songs in one go (a scan of hundreds of files is one write, not hundreds). */
export function putTracks(ts: readonly Track[]) {
  if (!ts.length) return;
  const d = open();
  tx(() => {
    for (const t of ts) {
      if (t.unavailable) {
        d.runSync('INSERT OR REPLACE INTO unavailable_track (id, json) VALUES (?, ?)', t.id, JSON.stringify(t));
        d.runSync('DELETE FROM track WHERE id = ?', t.id);
      } else {
        setAside(d, t);
        d.runSync(PUT_TRACK, trackRow(t));
        d.runSync('DELETE FROM unavailable_track WHERE id = ?', t.id);
      }
    }
  });
}

export function delTracks(ids: readonly string[]) {
  if (!ids.length) return;
  const d = open();
  tx(() => { for (const id of ids) {
    d.runSync('DELETE FROM track WHERE id = ?', id);
    d.runSync('DELETE FROM unavailable_track WHERE id = ?', id);
  } });
}

export function putPlaylist(p: Playlist) {
  open().runSync('INSERT OR REPLACE INTO playlist (id, name, items, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    noNul(p.id), noNul(p.name), JSON.stringify(p.items), p.createdAt, p.updatedAt);
}

/** Several playlists at once (a song deleted from the library leaves every playlist it was on). */
export function putPlaylists(ps: readonly Playlist[]) {
  if (!ps.length) return;
  tx(() => ps.forEach(putPlaylist));
}

export const delPlaylist = (id: string) => open().runSync('DELETE FROM playlist WHERE id = ?', id);

export const putSmart = (s: Smart) => open().runSync('INSERT OR REPLACE INTO smart (id, json) VALUES (?, ?)', s.id, JSON.stringify(s));
export const delSmart = (id: string) => open().runSync('DELETE FROM smart WHERE id = ?', id);

export function putSetting(key: string, value: unknown) {
  open().runSync('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)', key, JSON.stringify(value));
}

/** Replaces playlists, smart playlists and the song rows in one step (restoring a library backup). */
export function replaceAll(next: Data) {
  const d = open();
  tx(() => {
    d.runSync('DELETE FROM track');
    d.runSync('DELETE FROM unavailable_track');
    d.runSync('DELETE FROM playlist');
    d.runSync('DELETE FROM smart');
    putTracks(next.tracks);
    next.playlists.forEach(putPlaylist);
    next.smart.forEach(putSmart);
  });
}

/** A partial read can accept healthy updates without rewriting the unreadable rows. */
export function mergeAll(next: Pick<Data, 'tracks' | 'playlists' | 'smart'>) {
  tx(() => {
    putTracks(next.tracks);
    putPlaylists(next.playlists);
    next.smart.forEach(putSmart);
  });
}
