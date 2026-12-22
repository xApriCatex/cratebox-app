// Browser preview storage (design review on the PC). The phone uses db.native.ts (SQLite) instead.
import type { Smart, Track } from './library';
import { blank, checkData, type Data, type Playlist } from './model';
import { AppError } from './error-words';

const KEY = 'cratebox.v1';
export const RESCUE_KEY = 'cratebox.v1.unreadable';
const SAVE_FAILED = "Couldn't save: there's no room left in this browser. Nothing was changed.";

let problem = 0;
export const loadProblem = () => problem;
export const unreadRows = loadProblem;
export const damagedId = (_t: Pick<Track, 'file' | 'size'>): string | undefined => undefined;

function storage(): Storage | undefined {
  try { return globalThis.localStorage ?? undefined; } catch { return undefined; }
}

function read(): Data {
  const s = storage();
  const raw = s?.getItem(KEY) ?? null;
  if (raw === null) { problem = 0; return blank(); }
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
  const record = parsed as Partial<Data> | undefined;
  const valid = record && Array.isArray(record.tracks) && Array.isArray(record.playlists) && Array.isArray(record.smart)
    && record.settings && typeof record.settings === 'object' && !Array.isArray(record.settings);
  const checked = valid ? checkData(record) : null;
  problem = checked?.bad ?? 1;
  if (problem) {
    try { if (s?.getItem(RESCUE_KEY) === null) s.setItem(RESCUE_KEY, raw); }
    catch (e) { console.warn('library rescue', e); } // the original remains locked in place
  }
  if (!checked) throw new Error("Couldn't read the saved library");
  return checked.data;
}

function write(d: Data) {
  const s = storage();
  if (!s) throw new AppError(SAVE_FAILED);
  try { s.setItem(KEY, JSON.stringify(d)); } catch { throw new AppError(SAVE_FAILED); }
}

function editable() {
  const d = read();
  if (problem) throw new Error("Couldn't read the whole saved library");
  return d;
}

let pending: Data | undefined;
function edit(f: (d: Data) => void) {
  if (pending) { f(pending); return; }
  batch(() => f(pending!));
}

const upsert = <T extends { id: string }>(list: T[], items: readonly T[]) => {
  const ids = new Set(items.map(i => i.id));
  return [...list.filter(x => !ids.has(x.id)), ...items];
};

export const loadAll = (): Data => read();
export const checkWritable = () => write(editable());
/** A group of edits shares one snapshot and publishes only after every edit succeeds. */
export function batch(f: () => void) {
  if (pending) { f(); return; }
  pending = editable();
  try { f(); write(pending); } finally { pending = undefined; }
}
export const putTracks = (ts: readonly Track[]) => ts.length && edit(d => { d.tracks = upsert(d.tracks, ts); });
export const delTracks = (ids: readonly string[]) => ids.length && edit(d => { d.tracks = d.tracks.filter(t => !ids.includes(t.id)); });
export const putPlaylist = (p: Playlist) => edit(d => { d.playlists = upsert(d.playlists, [p]); });
export const putPlaylists = (ps: readonly Playlist[]) => ps.length && edit(d => { d.playlists = upsert(d.playlists, ps); });
export const delPlaylist = (id: string) => edit(d => { d.playlists = d.playlists.filter(p => p.id !== id); });
export const putSmart = (s: Smart) => edit(d => { d.smart = upsert(d.smart, [s]); });
export const delSmart = (id: string) => edit(d => { d.smart = d.smart.filter(s => s.id !== id); });
export const putSetting = (key: string, value: unknown) => edit(d => { (d.settings as Record<string, unknown>)[key] = value; });
export const replaceAll = (next: Data) => edit(d => { d.tracks = next.tracks; d.playlists = next.playlists; d.smart = next.smart; });
export const mergeAll = (next: Pick<Data, 'tracks' | 'playlists' | 'smart'>) => edit(d => {
  d.tracks = upsert(d.tracks, next.tracks);
  d.playlists = upsert(d.playlists, next.playlists);
  d.smart = upsert(d.smart, next.smart);
});
