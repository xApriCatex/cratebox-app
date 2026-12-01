// Browser preview storage (design review on the PC). The phone uses db.native.ts (SQLite) instead.
import type { Smart, Track } from './library';
import { blank, checkData, type Data, type Playlist } from './model';

const KEY = 'cratebox.v1';
export const RESCUE_KEY = 'cratebox.v1.unreadable';
const SAVE_FAILED = "Couldn't save: there's no room left in this browser. Nothing was changed.";

let problem = 0;
export const loadProblem = () => problem;

function storage(): Storage | undefined {
  try { return globalThis.localStorage ?? undefined; } catch { return undefined; }
}

function read(): Data {
  const raw = storage()?.getItem(KEY);
  if (!raw) return blank();
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
  const { data, bad } = parsed === undefined ? { data: blank(), bad: 1 } : checkData(parsed as Parameters<typeof checkData>[0]);
  if (bad) {
    problem = Math.max(problem, bad);
    try { if (!storage()?.getItem(RESCUE_KEY)) storage()?.setItem(RESCUE_KEY, raw); } catch { /* nowhere to keep it */ }
  }
  return data;
}

function write(d: Data) {
  const s = storage();
  if (!s) return; // private window: the preview forgets on reload
  try { s.setItem(KEY, JSON.stringify(d)); } catch { throw new Error(SAVE_FAILED); }
}

function edit(f: (d: Data) => void) {
  const d = read();
  f(d);
  write(d);
}

const upsert = <T extends { id: string }>(list: T[], items: readonly T[]) => {
  const ids = new Set(items.map(i => i.id));
  return [...list.filter(x => !ids.has(x.id)), ...items];
};

export const loadAll = (): Data => read();
export const checkWritable = () => write(read());
/** The phone runs these as one transaction; the browser preview just runs them. */
export const batch = (f: () => void) => f();
export const putTracks = (ts: readonly Track[]) => ts.length && edit(d => { d.tracks = upsert(d.tracks, ts); });
export const delTracks = (ids: readonly string[]) => ids.length && edit(d => { d.tracks = d.tracks.filter(t => !ids.includes(t.id)); });
export const putPlaylist = (p: Playlist) => edit(d => { d.playlists = upsert(d.playlists, [p]); });
export const putPlaylists = (ps: readonly Playlist[]) => ps.length && edit(d => { d.playlists = upsert(d.playlists, ps); });
export const delPlaylist = (id: string) => edit(d => { d.playlists = d.playlists.filter(p => p.id !== id); });
export const putSmart = (s: Smart) => edit(d => { d.smart = upsert(d.smart, [s]); });
export const delSmart = (id: string) => edit(d => { d.smart = d.smart.filter(s => s.id !== id); });
export const putSetting = (key: string, value: unknown) => edit(d => { (d.settings as Record<string, unknown>)[key] = value; });
export const replaceAll = (next: Data) => edit(d => { d.tracks = next.tracks; d.playlists = next.playlists; d.smart = next.smart; });
