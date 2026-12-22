// Phone storage: SQLite in Library/Application Support (not Documents, so the Files app shows only music).
// Nothing leaves the phone.
import * as SQLite from 'expo-sqlite';

import type { Smart, Track } from './library';
import { checkData, type Data, DEFAULT_SETTINGS, hasSongData, isPlaylist, isSmart, isTrack, newId, type Playlist } from './model';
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
  if (![r.playable, r.tags_ok, r.no_shuffle].every(v => v === 0 || v === 1 || typeof v === 'boolean')) return null;
  t.playable = r.playable === 1 || r.playable === true;
  t.tagsOk = r.tags_ok !== 0 && r.tags_ok !== false;
  t.mtime = r.mtime ?? null;
  t.skips = r.skips;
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
  const before = damage;
  if (before.size) damage = new Map(before);
  try { d.withTransactionSync(f); }
  catch (e) { damage = before; throw e; }
  finally { depth--; }
}
export const batch = tx;

/** A write and its rollback exercise the main database without changing any stored choices. */
export function checkWritable() {
  const d = open();
  d.execSync('BEGIN IMMEDIATE');
  try { d.runSync("INSERT OR REPLACE INTO setting (key, value) VALUES ('storage_probe', 'null')"); }
  finally { d.execSync('ROLLBACK'); }
}

// A raw row stays in place until its replacement is ready. A rescan can
// restore a song's file without recovering any of its saved plays or ratings.
type Damage = { raw: string; file?: string; size?: number } | { archived: string };
let damage = new Map<string, Damage>();
export const loadProblem = () => damage.size;
/** Of those, the ones still in their place: a row already set aside was told about once, not at every start (43ec). */
export const unreadRows = () => [...damage.values()].filter(r => 'raw' in r).length;
const rowKey = (table: string, id: string) => JSON.stringify([table, id]);

export function loadAll(): Data {
  const d = open();
  const bad = new Map<string, Damage>();
  const settings: Record<string, unknown> = {};
  for (const r of d.getAllSync<{ key: string; value: string }>('SELECT * FROM setting')) {
    try {
      settings[r.key] = JSON.parse(r.value);
      if (!checkData({ settings: { [r.key]: settings[r.key] } }).bad) continue;
    } catch { /* preserve the unparsed value */ }
    bad.set(rowKey('setting', r.key), { raw: r.value });
  }
  const playlists = d.getAllSync<Record<string, unknown>>('SELECT * FROM playlist').map(r => {
    try {
      const p = { id: r.id, name: r.name, items: JSON.parse(String(r.items)), createdAt: r.created_at, updatedAt: r.updated_at };
      if (isPlaylist(p)) return p;
    } catch { /* preserve the entire row */ }
    bad.set(rowKey('playlist', String(r.id)), { raw: JSON.stringify(r) });
    return null;
  });
  const smart = d.getAllSync<{ id: string; json: string }>('SELECT * FROM smart').map(r => {
    try { const s = JSON.parse(r.json); if (isSmart(s)) return s; } catch { /* keep original */ }
    bad.set(rowKey('smart', r.id), { raw: r.json });
    return null;
  });
  const unavailable = d.getAllSync<{ id: string; json: string }>('SELECT * FROM unavailable_track').map(r => {
    try { const t = { ...JSON.parse(r.json), unavailable: true }; if (isTrack(t)) return t; } catch { /* keep original */ }
    bad.set(rowKey('unavailable_track', r.id), { raw: r.json });
    return null;
  });
  const rows = d.getAllSync<Record<string, unknown>>('SELECT * FROM track');
  for (const r of rows) if (!isTrack(trackFrom(r))) {
    bad.set(rowKey('track', String(r.id)), { raw: JSON.stringify(r), file: r.file as string, size: r.size as number });
  }
  const { data } = checkData({ tracks: [...rows.map(trackFrom), ...unavailable], playlists, smart, settings });
  // Earlier versions used the song id alone for a rescan's archive.
  const archives = d.getAllSync<{ id: string }>("SELECT id FROM set_aside WHERE id NOT LIKE 'saved:%'");
  const empty = archives.length ? new Set(data.tracks.filter(t => !hasSongData(t)).map(t => t.id)) : null;
  for (const { id } of archives) {
    const legacy = !id.startsWith('missing:');
    if (legacy && !empty?.has(id)) continue;
    const key = legacy ? rowKey('track', id) : id.slice(id.indexOf(':', 8) + 1);
    if (!bad.has(key)) bad.set(key, { archived: id });
  }
  damage = bad;
  return data;
}

function preserve(table: string, id: string, empty = false) {
  if (!damage.size) return;
  const key = rowKey(table, id);
  const row = damage.get(key);
  if (!row) return;
  const d = open();
  if ('raw' in row) {
    const name = (empty ? 'missing:' : 'saved:') + newId() + ':' + key;
    d.runSync('INSERT INTO set_aside (id, json) VALUES (?, ?)', name, row.raw);
    if (empty) damage.set(key, { archived: name });
  } else if (!empty) {
    d.runSync('UPDATE set_aside SET id = ? WHERE id = ?', 'saved:' + newId() + ':' + key, row.archived);
  }
  if (!empty) damage.delete(key);
}

/** The id a damaged row has for this very file, so the song found again keeps its places on playlists. */
export const damagedId = (t: Pick<Track, 'file' | 'size'>): string | undefined => {
  for (const [key, row] of damage) {
    if ('raw' in row && row.file === t.file && row.size === t.size) return JSON.parse(key)[1];
  }
  return undefined;
};

function preserveSong(t: Track) {
  if (!damage.size) return;
  const empty = !hasSongData(t);
  for (const [key, row] of damage) {
    if (!('raw' in row) || row.file !== t.file) continue;
    const id = JSON.parse(key)[1];
    preserve('track', id, true);
    open().runSync('DELETE FROM track WHERE id = ?', id);
  }
  preserve('track', t.id, empty);
  preserve('unavailable_track', t.id, empty);
}

/** Adds or updates many songs in one go (a scan of hundreds of files is one write, not hundreds). */
export function putTracks(ts: readonly Track[]) {
  if (!ts.length) return;
  const d = open();
  tx(() => {
    for (const t of ts) {
      preserveSong(t);
      if (t.unavailable) {
        d.runSync('INSERT OR REPLACE INTO unavailable_track (id, json) VALUES (?, ?)', t.id, JSON.stringify(t));
        d.runSync('DELETE FROM track WHERE id = ?', t.id);
      } else {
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
    preserve('track', id);
    preserve('unavailable_track', id);
    d.runSync('DELETE FROM track WHERE id = ?', id);
    d.runSync('DELETE FROM unavailable_track WHERE id = ?', id);
  } });
}

export function putPlaylist(p: Playlist) {
  tx(() => {
    preserve('playlist', noNul(p.id));
    open().runSync('INSERT OR REPLACE INTO playlist (id, name, items, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      noNul(p.id), noNul(p.name), JSON.stringify(p.items), p.createdAt, p.updatedAt);
  });
}

/** Several playlists at once (a song deleted from the library leaves every playlist it was on). */
export function putPlaylists(ps: readonly Playlist[]) {
  if (!ps.length) return;
  tx(() => ps.forEach(putPlaylist));
}

export const delPlaylist = (id: string) => open().runSync('DELETE FROM playlist WHERE id = ?', id);

export const putSmart = (s: Smart) => tx(() => {
  preserve('smart', s.id);
  open().runSync('INSERT OR REPLACE INTO smart (id, json) VALUES (?, ?)', s.id, JSON.stringify(s));
});
export const delSmart = (id: string) => open().runSync('DELETE FROM smart WHERE id = ?', id);

export function putSetting(key: string, value: unknown) {
  const write = () => open().runSync('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)', key, JSON.stringify(value));
  if (!damage.has(rowKey('setting', key))) { write(); return; }
  tx(() => {
    preserve('setting', key, value === DEFAULT_SETTINGS[key as keyof typeof DEFAULT_SETTINGS]);
    write();
  });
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
