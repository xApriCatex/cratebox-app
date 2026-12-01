// The library as plain data: songs, and the albums, artists, folders and lists made from them. The database
// (db.native.ts) stores tracks and playlists; everything else here is worked out from them, so it can never drift.

export type Track = {
  id: string;
  /** Path inside the app's music folder, e.g. "Albums/Blue/01 Song.mp3". The file is the truth; this row indexes it. */
  file: string;
  size: number;
  title: string;
  artist: string | null;
  albumArtist: string | null;
  album: string | null;
  trackNo: number | null;
  discNo: number | null;
  year: number | null;
  genre: string | null;
  /** Seconds; null until known. */
  duration: number | null;
  /** Cached cover image path inside the app, or null. */
  art: string | null;
  playable: boolean;
  addedAt: number;
  plays: number;
  lastPlayed: number | null;
  /** 0 = unrated, 1-5 stars. */
  rating: number;
  /** The file's last-changed time when its tags were read (a tag edit can keep the same size). Null if unknown. */
  mtime?: number | null;
  /** False when the file couldn't be opened to read its tags; the next scan tries again. */
  tagsOk?: boolean;
  /** A file discovery couldn't find this recording. Its saved choices remain. */
  unavailable?: boolean;
  /** Times skipped early (Next pressed after 2 and before 20 seconds), and when last. */
  skips?: number;
  lastSkipped?: number | null;
  /** "Don't play in shuffle": shuffles pass this song over; playing it on purpose still works. */
  noShuffle?: boolean;
};

export const UNKNOWN_ARTIST = 'Unknown artist';
export const UNKNOWN_ALBUM = 'Unknown album';

/** Sort key: case and accents ignored, a leading "The " or "A " skipped, numbers in natural order (2 before 10). */
export function sortKey(s: string | null | undefined): string {
  return (s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/^(the|a|an)\s+/, '');
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const byKey = (a: string | null | undefined, b: string | null | undefined) => collator.compare(sortKey(a), sortKey(b));

export const artistOf = (t: Track) => t.albumArtist || t.artist || UNKNOWN_ARTIST;

export function sortSongs(ts: readonly Track[]): Track[] {
  return ts.slice().sort((a, b) => byKey(a.title, b.title) || byKey(artistOf(a), artistOf(b)) || a.id.localeCompare(b.id));
}

/** Album order: disc, then track number, then title for files without numbers. */
export function albumOrder(ts: readonly Track[]): Track[] {
  return ts.slice().sort((a, b) => (a.discNo ?? 1) - (b.discNo ?? 1) || (a.trackNo ?? 9999) - (b.trackNo ?? 9999) || byKey(a.title, b.title));
}

export type Album = { key: string; title: string; artist: string; year: number | null; art: string | null; tracks: Track[]; seconds: number };

/** Albums group by album name + album artist (so two different "Greatest Hits" stay apart). Tracks with no album make none. */
export function albums(ts: readonly Track[]): Album[] {
  const m = new Map<string, Track[]>();
  for (const t of ts) {
    if (!t.album) continue;
    const key = `${sortKey(t.album)}::${sortKey(artistOf(t))}`; // also the album page's address, so no control characters
    const list = m.get(key);
    if (list) list.push(t); else m.set(key, [t]);
  }
  const out: Album[] = [];
  for (const [key, list] of m) {
    const tracks = albumOrder(list);
    const artists = new Set(tracks.map(artistOf));
    out.push({
      key, title: tracks[0].album!, artist: artists.size === 1 ? artistOf(tracks[0]) : 'Various artists',
      year: tracks.find(t => t.year)?.year ?? null, art: tracks.find(t => t.art)?.art ?? null, tracks,
      seconds: tracks.reduce((s, t) => s + (t.duration ?? 0), 0),
    });
  }
  return out.sort((a, b) => byKey(a.title, b.title) || byKey(a.artist, b.artist));
}

export type Artist = { name: string; tracks: Track[]; albums: number };

/** One artist's songs, by the same rule the Artists tab groups by (Björk and BJÖRK are one artist). */
export const artistSongs = (ts: readonly Track[], name: string) => ts.filter(t => sortKey(artistOf(t)) === sortKey(name));

export function artists(ts: readonly Track[]): Artist[] {
  const m = new Map<string, { name: string; tracks: Track[] }>();
  for (const t of ts) {
    const name = artistOf(t);
    const k = sortKey(name);
    const e = m.get(k);
    if (e) e.tracks.push(t); else m.set(k, { name, tracks: [t] });
  }
  return Array.from(m.values(), a => ({ name: a.name, tracks: a.tracks, albums: albums(a.tracks).length }))
    .sort((a, b) => (a.name === UNKNOWN_ARTIST ? 1 : 0) - (b.name === UNKNOWN_ARTIST ? 1 : 0) || byKey(a.name, b.name));
}

/** Folders as they sit in the music folder (and so in the Files app). Loose files are in the folder named "". */
export function folders(ts: readonly Track[]): { path: string; tracks: Track[] }[] {
  const m = new Map<string, Track[]>();
  for (const t of ts) {
    const i = t.file.lastIndexOf('/');
    const p = i < 0 ? '' : t.file.slice(0, i);
    const list = m.get(p);
    if (list) list.push(t); else m.set(p, [t]);
  }
  return Array.from(m, ([path, tracks]) => ({ path, tracks: albumOrder(tracks) })).sort((a, b) => byKey(a.path, b.path));
}

/**
 * Each song's folded words, worked out once per song row and reused by every search keystroke and smart-list count.
 * A changed song is a new row object, so its old entry simply drops out.
 */
const folded = new WeakMap<Track, { hay: string; genre: string; artist: string; album: string }>();
function keysOf(t: Track) {
  let k = folded.get(t);
  if (!k) {
    k = { hay: [t.title, t.artist, t.albumArtist, t.album, t.genre].map(x => sortKey(x)).join(' '), genre: sortKey(t.genre), artist: sortKey(artistOf(t)), album: sortKey(t.album) };
    folded.set(t, k);
  }
  return k;
}

/** Every word typed must appear in the title, artist or album (any order, accents and case ignored). */
export function search(ts: readonly Track[], q: string): Track[] {
  const words = sortKey(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return sortSongs(ts.filter(t => { const { hay } = keysOf(t); return words.every(w => hay.includes(w)); }));
}

const DAY = 86_400_000;

// ---- The free automatic lists (the ones other players moved behind a subscription) ----

export const recentlyAdded = (ts: readonly Track[], n = 100) => ts.slice().sort((a, b) => b.addedAt - a.addedAt || byKey(a.title, b.title)).slice(0, n);
export const mostPlayed = (ts: readonly Track[], n = 100) => ts.filter(t => t.plays > 0).sort((a, b) => b.plays - a.plays || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).slice(0, n);
export const recentlyPlayed = (ts: readonly Track[], n = 100) => ts.filter(t => t.lastPlayed).sort((a, b) => b.lastPlayed! - a.lastPlayed!).slice(0, n);

export const neverPlayed = (ts: readonly Track[], n = 200) => ts.filter(t => t.playable && t.plays === 0).sort((a, b) => b.addedAt - a.addedAt || byKey(a.title, b.title)).slice(0, n);

/**
 * Forgotten favourites: songs you rated 4 stars or more, or played at least 5 times, that haven't played for 60 days.
 * The list that brings back what a library buries; the most loved first.
 */
export const FORGOTTEN_DAYS = 60;
export function forgottenFavourites(ts: readonly Track[], now: number, n = 100): Track[] {
  const cut = now - FORGOTTEN_DAYS * DAY;
  return ts.filter(t => t.playable && (t.rating >= 4 || t.plays >= 5) && (t.lastPlayed === null ? t.rating >= 4 : t.lastPlayed < cut))
    .sort((a, b) => b.rating - a.rating || b.plays - a.plays || (a.lastPlayed ?? 0) - (b.lastPlayed ?? 0)).slice(0, n);
}

// ---- Smart playlists by rule (Pro) ----

export type TextField = 'title' | 'genre' | 'artist' | 'album' | 'folder' | 'format';
export type TextOp = 'contains' | 'is' | 'notContains' | 'isNot' | 'startsWith';
export type NumField = 'year' | 'plays' | 'rating' | 'skips' | 'length';
export type NumOp = 'atLeast' | 'atMost' | 'is';
export type Rule =
  | { field: TextField; op: TextOp; value: string }
  | { field: NumField; op: NumOp; value: number }
  | { field: 'played' | 'skipped'; op: 'never' | 'withinDays' | 'notWithinDays'; value: number }
  | { field: 'added'; op: 'withinDays' | 'notWithinDays'; value: number }
  /** value: the id of a playlist or of another smart playlist. */
  | { field: 'playlist'; op: 'in' | 'notIn'; value: string };

/** With a limit, what is picked first; also the order the list plays in. */
export type SmartSort = 'title' | 'artist' | 'added' | 'plays' | 'leastPlays' | 'recentPlayed' | 'leastRecent' | 'rating' | 'random';
export const SMART_SORTS: readonly SmartSort[] = ['title', 'artist', 'added', 'plays', 'leastPlays', 'recentPlayed', 'leastRecent', 'rating', 'random'];

export type Smart = {
  id: string; name: string; match: 'all' | 'any'; rules: Rule[]; limit: number | null; sort: SmartSort;
  /** What the limit counts; songs when missing (lists saved before minutes existed). */
  limitBy?: 'songs' | 'minutes';
};

/** The other lists a "Playlist is / is not" rule can point at. */
export type SmartCtx = { playlists: readonly { id: string; items: readonly string[] }[]; smart: readonly Smart[] };
const NO_CTX: SmartCtx = { playlists: [], smart: [] };

/** A song with no known length counts as three minutes towards a "minutes" limit. */
const GUESS_SECONDS = 180;

export const folderOf = (t: Track) => { const i = t.file.lastIndexOf('/'); return i < 0 ? '' : t.file.slice(0, i); };
export const formatOf = (t: Track) => { const i = t.file.lastIndexOf('.'); return i < 0 ? '' : t.file.slice(i + 1).toLowerCase(); };

function textOf(t: Track, f: TextField): string {
  if (f === 'genre' || f === 'artist' || f === 'album') return keysOf(t)[f];
  if (f === 'title') return sortKey(t.title);
  if (f === 'folder') return sortKey(folderOf(t));
  const x = formatOf(t);
  return x === 'aif' ? 'aiff' : x;
}

type Members = (id: string) => ReadonlySet<string>;

function matchesIn(t: Track, r: Rule, now: number, members: Members): boolean {
  switch (r.field) {
    case 'title': case 'genre': case 'artist': case 'album': case 'folder': case 'format': {
      const v = textOf(t, r.field);
      const want = r.field === 'format' ? sortKey(r.value).replace(/^\./, '').replace(/^aif$/, 'aiff') : sortKey(r.value);
      switch (r.op) {
        case 'is': return v === want;
        case 'isNot': return v !== want;
        case 'contains': return v.includes(want);
        case 'notContains': return !v.includes(want);
        case 'startsWith': return v.startsWith(want);
      }
      return false;
    }
    case 'year': case 'plays': case 'rating': case 'skips': case 'length': {
      const v = r.field === 'length' ? (t.duration === null ? null : t.duration / 60) : r.field === 'skips' ? (t.skips ?? 0) : t[r.field];
      if (v === null) return false;
      return r.op === 'atLeast' ? v >= r.value : r.op === 'atMost' ? v <= r.value : Math.round(v) === r.value;
    }
    case 'played': case 'skipped': {
      const last = r.field === 'played' ? t.lastPlayed : (t.lastSkipped ?? null);
      if (r.op === 'never') return r.field === 'played' ? t.plays === 0 : !(t.skips ?? 0);
      if (r.op === 'withinDays') return last !== null && now - last <= r.value * DAY;
      return last === null || now - last > r.value * DAY;
    }
    case 'added':
      return r.op === 'withinDays' ? now - t.addedAt <= r.value * DAY : now - t.addedAt > r.value * DAY;
    case 'playlist':
      return members(r.value).has(t.id) === (r.op === 'in');
  }
}

/** One rule on one song (a "Playlist is" rule needs the lists: pass `members`). */
export const matches = (t: Track, r: Rule, now: number, members: Members = () => new Set()) => matchesIn(t, r, now, members);

/**
 * Who is on each list a rule points at, worked out once per run. A smart playlist that (through others) points back at
 * itself would never finish, so a loop counts as an empty list rather than hanging the app.
 */
type Cache = Map<string, ReadonlySet<string>>;
function membersFor(ts: readonly Track[], ctx: SmartCtx, now: number, rnd: () => number, seen: ReadonlySet<string>, cache: Cache): Members {
  // One cache for the whole run: a random or limited list used twice (directly and through another list) is the
  // same songs both times, so "in B and not in C, where C is B" stays empty.
  return id => {
    let m = cache.get(id);
    if (m) return m;
    const p = ctx.playlists.find(x => x.id === id);
    if (p) m = new Set(p.items);
    else {
      const s = ctx.smart.find(x => x.id === id);
      if (!s || seen.has(id)) return new Set<string>(); // a loop: empty here, but not cached, so the list still counts where it is reached without one
      m = new Set(pick(ts, s, now, rnd, ctx, new Set([...seen, id]), cache).map(t => t.id));
    }
    cache.set(id, m);
    return m;
  };
}

function hitsOf(ts: readonly Track[], s: Smart, now: number, rnd: () => number, ctx: SmartCtx, seen: ReadonlySet<string>, cache: Cache = new Map()): Track[] {
  const members = s.rules.some(r => r.field === 'playlist') ? membersFor(ts, ctx, now, rnd, seen, cache) : () => new Set<string>();
  const test = (t: Track) => s.rules.length === 0
    || (s.match === 'all' ? s.rules.every(r => matchesIn(t, r, now, members)) : s.rules.some(r => matchesIn(t, r, now, members)));
  return ts.filter(t => t.playable && test(t));
}

/** Sorts where many songs tie (never played, unrated) break ties at random, so a limited list doesn't always pick the same ones. */
const TIES_RANDOM: readonly SmartSort[] = ['plays', 'leastPlays', 'recentPlayed', 'leastRecent', 'rating'];
function shuffleInPlace<T>(a: T[], rnd: () => number) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function order(hit: Track[], sort: SmartSort, rnd: () => number): Track[] {
  const out = TIES_RANDOM.includes(sort) || sort === 'random' ? shuffleInPlace(hit.slice(), rnd) : hit.slice();
  switch (sort) {
    case 'random': return out;
    case 'title': return sortSongs(out);
    case 'artist': return out.sort((a, b) => byKey(artistOf(a), artistOf(b)) || byKey(a.album, b.album) || (a.discNo ?? 1) - (b.discNo ?? 1)
      || (a.trackNo ?? 9999) - (b.trackNo ?? 9999) || byKey(a.title, b.title));
    case 'added': return out.sort((a, b) => b.addedAt - a.addedAt);
    case 'plays': return out.sort((a, b) => b.plays - a.plays);
    case 'leastPlays': return out.sort((a, b) => a.plays - b.plays);
    case 'recentPlayed': return out.sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));
    case 'leastRecent': return out.sort((a, b) => (a.lastPlayed ?? 0) - (b.lastPlayed ?? 0));
    case 'rating': return out.sort((a, b) => b.rating - a.rating || b.plays - a.plays);
  }
}

function limited(out: Track[], s: Smart): Track[] {
  if (!s.limit || s.limit <= 0) return out;
  if (s.limitBy !== 'minutes') return out.slice(0, s.limit);
  // Fill up to the minutes given; a song too long for what is left is passed over for a shorter one after it.
  const cap = s.limit * 60;
  let total = 0;
  const kept: Track[] = [];
  for (const t of out) {
    const d = t.duration ?? GUESS_SECONDS;
    if (total + d <= cap) { kept.push(t); total += d; }
  }
  return kept;
}

function pick(ts: readonly Track[], s: Smart, now: number, rnd: () => number, ctx: SmartCtx, seen: ReadonlySet<string>, cache: Cache = new Map()): Track[] {
  return limited(order(hitsOf(ts, s, now, rnd, ctx, new Set([...seen, s.id]), cache), s.sort, rnd), s);
}

/** How many songs a smart playlist holds (for the list of smart playlists). Skips the sorting when the count can't depend on it. */
export function countSmart(ts: readonly Track[], s: Smart, now: number, ctx: SmartCtx = NO_CTX): number {
  if (s.limit && s.limitBy === 'minutes') return runSmart(ts, s, now, Math.random, ctx).length;
  const n = hitsOf(ts, s, now, Math.random, ctx, new Set([s.id])).length;
  return s.limit && s.limit > 0 ? Math.min(n, s.limit) : n;
}

export function runSmart(ts: readonly Track[], s: Smart, now: number, rnd: () => number = Math.random, ctx: SmartCtx = NO_CTX): Track[] {
  return pick(ts, s, now, rnd, ctx, new Set());
}

/** Lists a smart playlist may point at without making a loop (itself, or one that already points back at it, is left out). */
export function pointsAt(smart: readonly Smart[], from: string, to: string, seen = new Set<string>()): boolean {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  const s = smart.find(x => x.id === from);
  return !!s && s.rules.some(r => r.field === 'playlist' && pointsAt(smart, r.value, to, seen));
}

export function fmtTime(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return '–:––';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** "12 songs, 48 min" / "1 song, 3 min" / "230 songs, 15 hr 2 min". */
export function fmtCount(n: number, seconds: number): string {
  const songs = `${n} ${n === 1 ? 'song' : 'songs'}`;
  if (!seconds) return songs;
  const min = Math.round(seconds / 60);
  if (min < 60) return `${songs}, ${Math.max(1, min)} min`;
  return `${songs}, ${Math.floor(min / 60)} hr${min % 60 ? ` ${min % 60} min` : ''}`;
}
