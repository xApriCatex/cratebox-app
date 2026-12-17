// Matches the songs the library knows against the files actually in the music folder. Pure: the importer lists the
// folder, this decides what changed, the importer then reads tags only for new or changed files. A file moved or
// renamed in the Files app or Finder keeps its plays, rating and playlist places instead of becoming a new song.
import { guessFromName, kindOf } from './formats';
import { artistOf, sortKey, type Track } from './library';

export type Found = { file: string; size: number; mtime?: number | null };
export type Known = { id: string; file: string; size: number; mtime?: number | null };

/** Same file? A tag edit can keep the size, so the last-changed time counts too when both are known. */
const unchanged = (k: Known, f: Found) => k.size === f.size && (k.mtime == null || f.mtime == null || k.mtime === f.mtime);

export type ScanResult = {
  /** Same path, same size and date: nothing to do. */
  same: Known[];
  /** Same path, different size or date: the file was replaced or retagged, read its tags again. */
  changed: { known: Known; found: Found }[];
  /** Moved or renamed: keep the row, update its path (and size). */
  moved: { known: Known; found: Found }[];
  /** Renamed by the size alone: kept as the same song only once its tags agree, since an unrelated file can share a size. */
  maybe: { known: Known; found: Found }[];
  /** New files: read tags and add. */
  added: Found[];
  /** Gone from the folder: remove from the library (and from queue and playlists). */
  gone: Known[];
};

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1).normalize('NFC').toLowerCase();
const key = (p: string) => p.normalize('NFC').toLowerCase();

/** Files the library should list: audio only, no hidden files, nothing in the Inbox the system drops "Open in" files into. */
export function wanted(file: string): boolean {
  if (file.split('/').some(part => part.startsWith('.'))) return false;
  if (/^inbox\//i.test(file)) return false;
  return kindOf(file) !== 'not-audio';
}

export function reconcile(known: readonly Known[], found: readonly Found[]): ScanResult {
  const files = found.filter(f => wanted(f.file));
  const byPath = new Map<string, Known>();
  for (const k of known) byPath.set(key(k.file), k);

  const out: ScanResult = { same: [], changed: [], moved: [], maybe: [], added: [], gone: [] };
  const matched = new Set<string>();
  let fresh: Found[] = [];
  for (const f of files) {
    const k = byPath.get(key(f.file));
    if (k && !matched.has(k.id)) {
      matched.add(k.id);
      if (unchanged(k, f)) out.same.push(k);
      else out.changed.push({ known: k, found: f });
    } else fresh.push(f);
  }
  let lost = known.filter(k => !matched.has(k.id));

  // 1) Moved to another folder: same file name and size.
  // 2) Renamed: the only lost song and the only new file of that exact size.
  // Two equally good files for one lost song (copies of it left in two folders) are the same recording: the history goes
  // to the one whose path sorts first, whatever order the folder is listed in, so it is never lost and never decided
  // by chance. Two lost songs that fit one file are left alone. The tags are still checked before the pair is kept.
  // A guess by size alone (a rename) takes no such pick: two new files of that size may be two different songs.
  const pair = (test: (k: Known, f: Found) => boolean, copies: boolean, into: ScanResult['moved']) => {
    const left: Found[] = [];
    for (const f of fresh) {
      const hits = lost.filter(k => test(k, f));
      const fits = hits.length === 1 ? fresh.filter(g => test(hits[0], g)) : [];
      const first = copies || fits.length === 1
        ? fits.sort((a, b) => (key(a.file) < key(b.file) ? -1 : key(a.file) > key(b.file) ? 1 : 0))[0]
        : null;
      if (first === f) {
        into.push({ known: hits[0], found: f });
        lost = lost.filter(k => k !== hits[0]);
      } else left.push(f);
    }
    fresh = left;
  };
  pair((k, f) => k.size === f.size && base(k.file) === base(f.file), true, out.moved);
  pair((k, f) => f.size > 0 && k.size === f.size, false, out.maybe);

  out.added = fresh;
  out.gone = lost;
  return out;
}

/**
 * Rows just read from files, matched against the library as it is now, because plays, ratings or a restored backup can
 * change it while tags are being read: history comes from the latest row; a re-read song that has since left the library
 * is dropped; a new file the library already lists by now (a restored backup) is dropped. The next scan sorts out the rest.
 */
export function freshen(rows: readonly Track[], current: readonly Track[], reread: ReadonlySet<string>): Track[] {
  const byId = new Map(current.map(t => [t.id, t]));
  // Only a song still in the library holds its path: one set aside when another recording took its place (and kept for
  // its history) must not stop a third recording at that path from being added (Codex 1.0.1 read).
  const files = new Set(current.filter(t => !t.unavailable).map(t => key(t.file)));
  const out: Track[] = [];
  for (const r of rows) {
    const cur = byId.get(r.id);
    if (cur) out.push({ ...r, addedAt: cur.addedAt, plays: cur.plays, lastPlayed: cur.lastPlayed, rating: cur.rating,
      skips: cur.skips ?? 0, lastSkipped: cur.lastSkipped ?? null, noShuffle: !!cur.noShuffle });
    else if (!reread.has(r.id) && !files.has(key(r.file))) out.push(r);
  }
  return out;
}

/** The path of a file inside the music folder ("Rock/My Song.mp3") from the two file:// addresses. Null if outside it. */
export function relPath(rootUri: string, fileUri: string): string | null {
  const dec = (u: string) => { try { return decodeURIComponent(u); } catch { return u; } };
  const root = dec(rootUri).replace(/\/+$/, '') + '/';
  const f = dec(fileUri);
  return f.startsWith(root) && f.length > root.length ? f.slice(root.length).replace(/\/+$/, '').normalize('NFC') : null;
}

/** A cover's file name from its bytes, so the 12 songs of one album share one picture on disk. */
export function coverName(bytes: Uint8Array, ext: 'jpg' | 'png'): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 16777619);
    h2 = Math.imul(h2 ^ bytes[i], 2246822519);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}${bytes.length.toString(36)}.${ext}`;
}

/** The same recording by its tags: title, artist, album and length (within two seconds). */
export const sameSong = (a: Track, b: Track) => sortKey(a.title) === sortKey(b.title) && sortKey(artistOf(a)) === sortKey(artistOf(b))
  && sortKey(a.album) === sortKey(b.album) && (a.duration == null || b.duration == null ? a.duration === b.duration : Math.abs(a.duration - b.duration) <= 2);

/**
 * Plainly another recording put in the old one's place. The length decides when both are known (a tag editor never
 * changes it, so a file whose title and artist were both corrected stays the same song); only without a length do a
 * different title and artist together count.
 */
export const otherRecording = (a: Track, b: Track) =>
  a.duration != null && b.duration != null
    ? Math.abs(a.duration - b.duration) > 2
    : sortKey(a.title) !== sortKey(b.title) && sortKey(artistOf(a)) !== sortKey(artistOf(b));

/** A title (and artist) that came from the file's name, not from tags: a rename changes it, so it proves nothing. */
const named = (t: Track) => {
  const g = guessFromName(t.file.slice(t.file.lastIndexOf('/') + 1));
  return t.title === g.title && (t.artist ?? null) === (g.artist ?? null);
};

/** A moved or renamed file is the same recording: sameSong, but an untagged song is judged by its album and length. */
const sameMoved = (row: Track, was: Track) => named(row) && named(was)
  ? sortKey(row.album) === sortKey(was.album)
    && (row.duration == null || was.duration == null ? row.duration === was.duration : Math.abs(row.duration - was.duration) <= 2)
  : sameSong(row, was);

/** An exact byte count this large is not shared by chance: with nothing else to go on, the file is the same one. */
const BIG = 100_000;

/**
 * The one rule for whether a file the scan found is still the song the library knew (APP-CHECKLIST 43bb):
 * - 'same': keep the song's id, plays, rating and playlist places;
 * - 'new': another recording, so the old song is gone and this file is a new song with no history;
 * - 'retry': the file couldn't be read just now (iCloud, still copying), so nothing is decided and nothing is saved;
 *   the old row stays as it was and the next scan checks again. A failed read never costs a song its history.
 * `how`: moved (same name and size), maybe (same size only), changed (same path, different size or date) or same
 * (an unchanged file read again: a failed read there must not overwrite good tags with the file name either).
 * `row` is the file as read now (null if it couldn't be opened); `was` is the library's row.
 */
export function identity(how: 'moved' | 'maybe' | 'changed' | 'same', was: Track, row: Track | null): 'same' | 'new' | 'retry' {
  const wasRead = was.tagsOk !== false;
  // Nothing to compare against: the name and size (or the path) decide; a size-only rename only for a sizeable file.
  const blind = how === 'maybe' && was.size < BIG ? 'new' : 'same';
  if (!row || row.tagsOk === false) return wasRead ? 'retry' : blind;
  if (how === 'same') return 'same'; // an unchanged file read again (Rebuild library, or tags that failed last time)
  if (!wasRead) return blind;
  if (how === 'changed') return otherRecording(row, was) ? 'new' : 'same';
  return sameMoved(row, was) ? 'same' : 'new';
}
