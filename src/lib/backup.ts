// Library backup (Pro): play counts, ratings, playlists and smart playlists in one small file, for a new phone or a
// reinstall. The music files themselves are not in it: they are yours in the Files app and get copied over as files.
// Restoring merges, so restoring the same backup twice changes nothing the second time.
// Version 2 adds skips, "Don't play in shuffle" and smart rules that point at other lists (written as "p:3" for the
// fourth playlist in the file, "s:0" for the first smart playlist, since ids differ from phone to phone).
import { artistOf, type Rule, type Smart, sortKey, type Track } from './library';
import { type Data, isSmart, newId, type Playlist } from './model';
import { AppError } from './error-words';

export const BACKUP_KIND = 'cratebox-library';
/** A rule's list that no longer exists: matches no song, and the editor asks for another list. */
const GONE = 'gone';

type Song = {
  file: string; title: string; artist: string; album: string | null; duration: number | null; plays: number; lastPlayed: number | null; rating: number; addedAt: number;
  skips?: number; lastSkipped?: number | null; noShuffle?: boolean;
};
type Backup = { kind: typeof BACKUP_KIND; version: 1 | 2; savedAt: number; songs: Song[]; playlists: { name: string; songs: number[] }[]; smart: Omit<Smart, 'id'>[] };

/** A song is found again by its place in the music folder, or failing that by its title, artist, album and length. */
const looseKey = (s: { title: string; artist: string; album: string | null; duration: number | null }) =>
  `${sortKey(s.title)}|${sortKey(s.artist)}|${sortKey(s.album)}|${Math.round(s.duration ?? -1)}`;

export const hasSongData = (t: Track) => !!(t.plays || t.rating || t.lastPlayed || t.skips || t.lastSkipped || t.noShuffle);

export function makeBackup(d: Pick<Data, 'tracks' | 'playlists' | 'smart'>, now = Date.now()): string {
  const songs: Song[] = [];
  const at = new Map<string, number>();
  const ref = (t: Track) => {
    let i = at.get(t.id);
    if (i === undefined) {
      i = songs.length;
      at.set(t.id, i);
      songs.push({ file: t.file, title: t.title, artist: artistOf(t), album: t.album, duration: t.duration, plays: t.plays, lastPlayed: t.lastPlayed, rating: t.rating, addedAt: t.addedAt,
        skips: t.skips ?? 0, lastSkipped: t.lastSkipped ?? null, noShuffle: !!t.noShuffle });
    }
    return i;
  };
  for (const t of d.tracks) if (hasSongData(t)) ref(t);
  const byId = new Map(d.tracks.map(t => [t.id, t]));
  const playlists = d.playlists.map(p => ({ name: p.name, songs: p.items.map(id => byId.get(id)).filter((t): t is Track => !!t).map(ref) }));
  const pIdx = new Map(d.playlists.map((p, i) => [p.id, `p:${i}`]));
  const sIdx = new Map(d.smart.map((s, i) => [s.id, `s:${i}`]));
  const portable = (r: Rule): Rule => (r.field === 'playlist' ? { ...r, value: pIdx.get(r.value) ?? sIdx.get(r.value) ?? GONE } : r);
  const smart = d.smart.map(({ id: _id, ...s }) => ({ ...s, rules: s.rules.map(portable) }));
  const backup: Backup = { kind: BACKUP_KIND, version: 2, savedAt: now, songs, playlists, smart };
  return JSON.stringify(backup);
}

export type Restored = { next: Pick<Data, 'tracks' | 'playlists' | 'smart'>; found: number; notFound: number; playlistsAdded: number; smartAdded: number;
  /** Songs whose counts, rating or dates in the file couldn't be right, so they were ignored or limited (43bz, 43cs). */
  adjusted: number };

const opt = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v);
const str = (v: unknown) => typeof v === 'string';
/**
 * A song the file can be trusted to name: a place in the music folder, and tags of the right kind where present. One that
 * fails is damage (the whole file is refused), never a song quietly skipped while its playlists are saved without it.
 * Out-of-range numbers (plays, rating, dates) are not damage: they are clamped when the song is merged.
 */
function isSong(s: unknown): boolean {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
  const x = s as Record<string, unknown>;
  return typeof x.file === 'string' && x.file.trim() !== '' && opt(x.title, str) && opt(x.artist, str)
    && opt(x.album, v => v === null || str(v)) && opt(x.duration, v => v === null || (typeof v === 'number' && Number.isFinite(v)));
}

const NOT_A_BACKUP = "This file isn't a Cratebox library backup. Choose the file Cratebox saved, named like cratebox-library-2026-11-17.json.";

function parse(text: string): Backup {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new AppError(NOT_A_BACKUP); }
  const b = raw as Partial<Backup>;
  if (!b || typeof b !== 'object' || b.kind !== BACKUP_KIND) throw new AppError(NOT_A_BACKUP);
  if (b.version !== 1 && b.version !== 2) throw new AppError('This backup was made by a newer Cratebox. Update Cratebox from the App Store, then restore it again.');
  if (!Array.isArray(b.songs) || !Array.isArray(b.playlists) || !Array.isArray(b.smart)) throw new AppError(NOT_A_BACKUP);
  // Checked whole before anything merges: a damaged file is refused, never half restored. That includes every list a
  // smart rule points at (43bz): "gone", or a playlist or smart playlist the file really has.
  const linkOk = (v: unknown) => {
    if (b.version === 1 || v === GONE) return true;
    const m = /^([ps]):(\d+)$/.exec(String(v));
    return !!m && Number(m[2]) < (m[1] === 'p' ? b.playlists! : b.smart!).length;
  };
  const badSongs = b.songs.filter(s => !isSong(s)).length;
  const badLists = b.playlists.filter(p => !p || typeof p.name !== 'string' || !p.name.trim() || !Array.isArray(p.songs)
    || p.songs.some(i => typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= b.songs!.length)).length
    + b.smart.filter(s => !s || typeof s !== 'object' || !isSmart({ ...s, id: 'x' }) || !s.name.trim()
      || s.rules.some(r => r.field === 'playlist' && !linkOk(r.value))).length;
  if (badSongs || badLists) {
    const what = [badSongs && `${badSongs} song${badSongs === 1 ? '' : 's'}`, badLists && `${badLists} playlist${badLists === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
    throw new AppError(`This backup is damaged: ${what} in it can't be read. Nothing was changed.`);
  }
  return b as Backup;
}

// A count wider than a safe whole number is not trusted either (43cs): it would be stored rounded.
const count = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const num = (v: unknown, d: number) => (count(v) ? v : d);

/** Works out the library after restoring. Nothing is saved here; the caller saves `next` in one step. */
export function restoreBackup(text: string, d: Pick<Data, 'tracks' | 'playlists' | 'smart'>, makeId: () => string = newId, now = Date.now()): Restored {
  const b = parse(text);
  const trackKey = (t: Track) => looseKey({ title: t.title, artist: artistOf(t), album: t.album, duration: t.duration });
  const byFile = new Map<string, Track>();
  const byLoose = new Map<string, Track | null>();
  const looseHidden = new Set<string>(); // keys only missing songs have had so far
  for (const t of d.tracks) {
    const k = trackKey(t);
    const fileKey = JSON.stringify([t.file, k]);
    if (!byFile.has(fileKey) || !t.unavailable) byFile.set(fileKey, t);
    // A copy in the folder comes before one that is missing; two of the same standing can't be told apart.
    const prior = byLoose.get(k);
    if (prior === undefined || (looseHidden.has(k) && !t.unavailable)) byLoose.set(k, t);
    else if (looseHidden.has(k) || !t.unavailable) byLoose.set(k, null);
    if (!t.unavailable) looseHidden.delete(k); else if (prior === undefined) looseHidden.add(k);
  }
  const match: (Track | undefined)[] = b.songs.map(s => {
    if (!s || typeof s !== 'object') return undefined;
    const k = looseKey({ title: String(s.title ?? ''), artist: String(s.artist ?? ''), album: s.album ?? null, duration: typeof s.duration === 'number' ? s.duration : null });
    return byFile.get(JSON.stringify([s.file, k])) ?? byLoose.get(k) ?? undefined;
  });

  const merged = new Map<string, Track>();
  let adjusted = 0;
  const when = (v: unknown) => (typeof v === 'number' && v > 0 && v <= now + 86_400_000 ? v : null);
  const fine = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || v === null || ok(v);
  b.songs.forEach((s, i) => {
    const t = match[i];
    if (!t) return;
    const cur = merged.get(t.id) ?? t;
    const x = s as unknown as Record<string, unknown>;
    if (![x.plays, x.skips, x.addedAt].every(v => fine(v, count)) || !fine(x.rating, v => count(v) && v <= 5)
      || !fine(x.lastPlayed, v => when(v) !== null) || !fine(x.lastSkipped, v => when(v) !== null)) adjusted++;
    const lp = when(s.lastPlayed);
    const ls = when(s.lastSkipped);
    merged.set(t.id, {
      ...cur,
      plays: Math.max(cur.plays, Math.floor(num(s.plays, 0))),
      lastPlayed: lp && (!cur.lastPlayed || lp > cur.lastPlayed) ? lp : cur.lastPlayed,
      rating: cur.rating || Math.min(5, Math.floor(num(s.rating, 0))),
      addedAt: Math.min(cur.addedAt, num(s.addedAt, cur.addedAt) || cur.addedAt),
      skips: Math.max(cur.skips ?? 0, Math.floor(num(s.skips, 0))),
      lastSkipped: ls && (!cur.lastSkipped || ls > cur.lastSkipped) ? ls : (cur.lastSkipped ?? null),
      noShuffle: !!cur.noShuffle || s.noShuffle === true,
    });
  });
  const tracks = d.tracks.map(t => merged.get(t.id) ?? t);

  // Playlists: one already here with the same name and songs is left alone; a different one with the same name comes in
  // as "Name (backup)", so nothing you made on this phone is overwritten.
  const playlists: Playlist[] = d.playlists.slice();
  const sig = (items: readonly string[]) => items.join(',');
  // A list restored before may be under its own name or a "(backup)" name: restoring the same file again adds no copy.
  const kin = (name: string, base: string) => name === base || name === `${base} (backup)`
    || (name.startsWith(`${base} (backup `) && /^\d+\)$/.test(name.slice(base.length + 9)));
  const freeName = (base: string, taken: readonly string[]) => {
    if (!taken.includes(base)) return base;
    for (let n = 1; ; n++) { const c = n === 1 ? `${base} (backup)` : `${base} (backup ${n})`; if (!taken.includes(c)) return c; }
  };
  let playlistsAdded = 0;
  /** Where each playlist in the file ended up on this phone: for smart rules that point at it. */
  const listId: string[] = [];
  // A list made by restoring this same file and never touched since carries the file's saved time as both its made and
  // changed times (no list made or edited on a phone can match that to the millisecond). If its songs all appear, in
  // order, in this list, it is the same list half-restored before its music arrived: it is finished here rather than
  // copied as "(backup)". A list made or edited on this phone is never changed.
  const stamp = typeof b.savedAt === 'number' && Number.isFinite(b.savedAt) && b.savedAt > 0 ? b.savedAt : now;
  const within = (part: readonly string[], whole: readonly string[]) => { let j = 0; for (const id of whole) if (id === part[j]) j++; return j === part.length; };
  // Each list on this phone stands for at most one list in the file, per restore: two different lists of the same name
  // in the file (Road [A] and Road [A, B]) stay two lists, never merged into one with both rules pointing at it.
  const taken = new Set<string>();
  b.playlists.forEach((p, i) => {
    const items = p.songs.map(n => match[n]?.id).filter((x): x is string => !!x);
    const free = (x: Playlist) => !taken.has(x.id) && kin(x.name, p.name);
    const same = playlists.find(x => free(x) && sig(x.items) === sig(items))
      ?? playlists.find(x => free(x) && x.createdAt === stamp && x.updatedAt === stamp && within(x.items, items));
    if (same) {
      taken.add(same.id);
      listId[i] = same.id;
      if (sig(same.items) !== sig(items)) playlists[playlists.indexOf(same)] = { ...same, items };
      return;
    }
    const name = freeName(p.name, playlists.map(x => x.name));
    const id = makeId();
    playlists.push({ id, name, items, createdAt: stamp, updatedAt: stamp });
    taken.add(id);
    listId[i] = id;
    playlistsAdded++;
  });

  const smart: Smart[] = d.smart.slice();
  let smartAdded = 0;
  // Every list a rule points at is known by what it is on this phone, never by its name: a playlist by where it landed
  // (same name and songs, or the new copy), a smart playlist by the one here it was matched to. So a rule pointing at a
  // different "Base" is a different rule, and its smart playlist comes in as its own copy.
  const targetHere = (id: string) => {
    if (playlists.some(x => x.id === id)) return `p:${id}`;
    return d.smart.some(x => x.id === id) ? `s:${id}` : GONE;
  };
  const smartId: (string | null)[] = b.smart.map(() => null);
  const targetInFile = (ref: string) => {
    const m = /^([ps]):(\d+)$/.exec(ref);
    if (!m) return GONE;
    const i = Number(m[2]);
    if (m[1] === 'p') { const id = listId[i]; return id === undefined ? GONE : `p:${id}`; }
    if (i >= b.smart.length) return GONE;
    return smartId[i] === null ? `new:${i}` : `s:${smartId[i]}`; // not matched (yet): equals nothing here
  };
  // What a smart playlist does, field by field in a fixed order (never by the order its keys happen to be stored in, which
  // differs between one made on this phone and one read from a file), with its list rules pointing at lists as known here.
  const body = (x: Omit<Smart, 'id'>, target: (v: string) => string) =>
    JSON.stringify([x.match, x.limit, x.limitBy ?? 'songs', x.sort, x.rules.map(r => [r.field, r.op, r.field === 'playlist' ? target(r.value) : r.value])]);
  // Which smart playlist here each one in the file is. A list that points at another can only match once that one has,
  // so this repeats until nothing more matches (whatever order they come in the file); each one here matches once.
  for (let progress = true; progress;) {
    progress = false;
    b.smart.forEach((s, i) => {
      if (smartId[i] !== null) return;
      const hit = d.smart.find(x => !smartId.includes(x.id) && kin(x.name, s.name) && body(x, targetHere) === body(s, targetInFile));
      if (hit) { smartId[i] = hit.id; progress = true; }
    });
  }
  const fresh = smartId.map(id => (id === null ? makeId() : null));
  const local = (ref: string) => {
    const m = /^([ps]):(\d+)$/.exec(ref);
    if (!m) return b.version === 1 ? ref : GONE; // version 1 never wrote list rules
    const i = Number(m[2]);
    return (m[1] === 'p' ? listId[i] : smartId[i] ?? fresh[i]) ?? GONE;
  };
  b.smart.forEach((s, i) => {
    if (smartId[i] !== null) return;
    const candidate: Smart = { ...s, id: fresh[i]!, rules: s.rules.map(r => (r.field === 'playlist' ? { ...r, value: local(r.value) } : r)) };
    if (!isSmart(candidate)) return;
    smart.push({ ...candidate, name: freeName(candidate.name, smart.map(x => x.name)) });
    smartAdded++;
  });

  const found = new Set(match.filter(Boolean).map(t => t!.id)).size;
  return { next: { tracks, playlists, smart }, found, notFound: match.filter(t => !t).length, playlistsAdded, smartAdded, adjusted };
}
