// Brings music in and keeps the library matched to the music folder.
// - Import: the Files app picker (iCloud Drive, On My iPhone, other apps' folders) copies songs into Cratebox's folder.
// - Finder / the Files app: songs dropped straight into the folder are found on the next scan (launch, return to the
//   app, or a change seen by the folder watcher).
// - A song opened in Cratebox from another app (importOpened): iOS puts a copy in Documents/Inbox, which is moved into the
//   music folder, or hands over the address of the file where it lies, which is copied in.
// The scan only reads tags for new or changed files, so a library of thousands opens in a moment.
import { useSyncExternalStore } from 'react';
import { requireOptionalNativeModule } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';

import { extOf, freeName, kindOf, safeName } from './formats';
import type { Track } from './library';
import { newId } from './model';
import { covers, dirUri, music } from './paths.native';
import { coverName, freshen, identity, reconcile, sameSong, wanted, type Found } from './scan';
import { applyScan, getData, getSavedData, libraryDamaged, libraryUnreadable, savedLibraryVersion, savingBlocked } from './store';
import { readTags } from './tags';
import { AppError, errorWords } from './error-words';

// ---- progress the screens can show ("Adding songs: 120 of 400") ----
/** `checked`: the first look at the folder since launch has finished, so a song missing now is really gone. */
type Progress = { busy: boolean; done: number; total: number; error: string | null; checked: boolean; inboxStalled: boolean };
let progress: Progress = { busy: false, done: 0, total: 0, error: null, checked: false, inboxStalled: false };
const listeners = new Set<() => void>();
function setProgress(p: Partial<Progress>) {
  progress = { ...progress, ...p };
  listeners.forEach(l => l());
}
export const useScanProgress = () => useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => progress, () => progress);

/** Every file under the music folder, with its path inside it. Folders the app keeps out of view are skipped. */
function listAll(dir: Directory, prefix = '', out: { found: Found; file: File }[] = []) {
  for (const item of dir.list()) {
    const path = prefix + item.name;
    if (item instanceof Directory) {
      if (!item.name.startsWith('.') && !(prefix === '' && item.name.toLowerCase() === 'inbox')) listAll(item, path + '/', out);
    } else if (wanted(path)) {
      out.push({ found: { file: path.normalize('NFC'), size: item.size ?? 0, mtime: item.modificationTime ?? null }, file: item });
    }
  }
  return out;
}

/**
 * Writes a cover once per distinct picture; returns its name, or null if it couldn't be saved (the song still plays).
 * Written under a temporary name and renamed when complete, so a full phone or a closed app cannot leave half a picture
 * under the real name (tidyCovers removes any temporary leftovers, as no song uses them).
 */
async function saveCover(cover: { data: Uint8Array; ext: 'jpg' | 'png' } | null): Promise<string | null> {
  if (!cover) return null;
  let tmp: File | null = null;
  try {
    const dir = covers();
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const name = coverName(cover.data, cover.ext);
    const f = new File(dir, name);
    if (f.exists) return name;
    tmp = new File(dir, `tmp-${newId()}-${name}`);
    await tmp.write(cover.data);
    await tmp.move(f);
    return name;
  } catch (e) {
    console.warn('cover', e);
    try { if (tmp?.exists) tmp.delete(); } catch { /* tidyCovers gets it */ }
    return null;
  }
}

async function readRow(file: File, path: string, base: Partial<Track>): Promise<Track> {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const playable = kindOf(name) === 'playable';
  let handle: ReturnType<File['open']> | null = null;
  let tags;
  let tagsOk = true;
  try {
    handle = file.open();
    tags = await readTags(handle, name);
    if (tags.readFailed) tagsOk = false;
  } catch {
    tagsOk = false; // couldn't open the file just now (still copying, iCloud not downloaded): the next scan tries again
    tags = await readTags({ offset: 0, size: 0, readBytes: async () => new Uint8Array() }, name); // name only
  } finally {
    try { handle?.close(); } catch { /* already closed */ }
  }
  return {
    id: newId(), addedAt: Date.now(), plays: 0, lastPlayed: null, rating: 0,
    ...base,
    file: path, size: file.size ?? 0, mtime: file.modificationTime ?? null, tagsOk,
    title: tags.title, artist: tags.artist, albumArtist: tags.albumArtist, album: tags.album, trackNo: tags.trackNo,
    discNo: tags.discNo, year: tags.year, genre: tags.genre, duration: tags.duration, art: await saveCover(tags.cover),
    // The name says audio but the bytes don't (a PDF renamed .mp3): listed as "can't play" and kept out of queues.
    playable: playable && !tags.notAudio,
  } as Track;
}

/** The name each song got as it left the Inbox in this run of the app, by the name it had there (the one iOS opens it with). */
const leftInbox = new Map<string, string>();
/**
 * Moves the songs iOS left in Documents/Inbox ("Open in Cratebox") into the music folder. Anything else there (a
 * booklet PDF, a picture) is left exactly where it is: the app never deletes a file it was not asked to delete.
 */
async function emptyInbox(): Promise<number> {
  const inbox = new Directory(music(), 'Inbox');
  if (!inbox.exists) return 0;
  let moved = 0;
  const taken = music().list().map(i => i.name);
  for (const item of inbox.list()) {
    if (!(item instanceof File)) continue;
    if (kindOf(item.name) === 'not-audio') continue;
    const was = item.name.normalize('NFC'), name = freeName(safeName(item.name), taken);
    try { await item.move(new File(music(), name)); taken.push(name); leftInbox.set(was, name); moved++; } catch (e) { console.warn('inbox', e); }
  }
  return moved;
}

function beforeDeadline<T>(work: Promise<T>): Promise<T | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 6000);
    work.then(value => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(null); });
  });
}

let inboxMove: Promise<number> | null = null;
function drainInbox() {
  if (!inboxMove) {
    inboxMove = emptyInbox().catch(e => { console.warn('inbox', e); return 0; }).finally(() => {
      inboxMove = null;
      if (progress.inboxStalled) setProgress({ inboxStalled: false });
    });
  }
  return beforeDeadline(inboxMove);
}

/** How a scan went: done, couldn't look in the folder, or refused because the saved library couldn't be read. */
export type ScanOutcome = 'ok' | 'failed' | 'unreadable';

let running: Promise<ScanOutcome> | null = null;
let again = false;
let againFresh = false;
let reruns = 0;
let folderVersion = 0;
let protectionVersion = 0;
export function invalidateScan() { folderVersion++; }

/**
 * Matches the library to the folder. Safe to call often: calls during a scan fold into one more scan after it.
 * `fresh` re-reads every file's tags (Settings > Rebuild library), keeping plays, ratings and playlists.
 */
export function scan(fresh = false): Promise<ScanOutcome> {
  if (running) {
    again = true;
    againFresh ||= fresh;
    return running;
  }
  protectionVersion = -1;
  reruns = 3;
  setProgress({ busy: true, done: 0, total: 0 });
  running = (async () => {
    let outcome: ScanOutcome;
    do {
      again = false;
      const version = folderVersion;
      outcome = await scanOnce(fresh);
      if (outcome === 'ok' && version === folderVersion) protectionVersion = version;
      fresh = againFresh;
      againFresh = false;
    } while (again);
    return outcome;
  })().finally(() => { running = null; setProgress({ busy: false, checked: true }); });
  return running;
}

const BATCH = 25;

async function scanOnce(fresh: boolean): Promise<ScanOutcome> {
  // Never on the strength of an empty stand-in: every song would look new and lose its plays and playlists.
  if (libraryUnreadable()) return 'unreadable';
  const library = savedLibraryVersion();
  const folder = folderVersion;
  if (await drainInbox() === null) {
    setProgress({ inboxStalled: true, error: "Couldn't finish moving music from another app. Try again when the file is available." });
    return 'failed';
  }
  const outdated = () => {
    const stale = folder !== folderVersion || library !== savedLibraryVersion();
    // Its own import, Inbox move or delete bumps the folder version too: look again now, a few times at most (a long
    // copy into the folder starts its own scan once it settles). A rebuild cut short is still a rebuild.
    if (stale && reruns > 0) { reruns--; again = true; againFresh ||= fresh; }
    return stale;
  };
  if (outdated()) return 'failed';
  let files: { found: Found; file: File }[];
  try {
    files = listAll(music());
  } catch (e) {
    console.warn('scan list', e);
    setProgress({ error: "Couldn't look in Cratebox's folder just now. Your songs are still there; try again in a moment." });
    return 'failed'; // a folder that can't be listed is not an empty folder
  }
  const byPath = new Map(files.map(f => [f.found.file, f.file]));
  const tracks = getSavedData().tracks;
  const old = new Map(tracks.map(t => [t.id, t]));
  const paths = new Map<string, Track>();
  const archived = new Map<string, Track[]>();
  for (const t of tracks) {
    const key = t.file.normalize('NFC').toLowerCase();
    if (!paths.has(key) || !t.unavailable) paths.set(key, t);
    if (t.unavailable) {
      const atPath = archived.get(t.file) ?? [];
      atPath.push(t);
      archived.set(t.file, atPath);
    }
  }
  const r = reconcile([...paths.values()], files.map(f => f.found));
  const sameIdentity = (before: Track | undefined, after: Track | undefined) => !!before && !!after &&
    before.file === after.file && before.mtime === after.mtime && before.size === after.size && before.unavailable === after.unavailable;
  const latestRows = () => new Map(getSavedData().tracks.map(t => [t.id, t]));
  const stillCurrent = (id: string, now: Map<string, Track>) => sameIdentity(old.get(id), now.get(id));
  const returnRows = (rows: Track[], now: Map<string, Track>) => rows.map(row => {
    if (old.has(row.id) || row.tagsOk === false) return row;
    const prior = archived.get(row.file)?.find(t => sameSong(t, row) && stillCurrent(t.id, now));
    return prior ? { ...row, id: prior.id } : row;
  });

  const put: Track[] = [];
  // One rule (scan.ts identity) decides whether a moved, renamed or replaced file is still the song the library knew:
  // the same song keeps its history; another recording is a new song with none; a file that couldn't be read just now
  // decides nothing (the old row stays as it is and the next scan checks again), so a failed read never costs history.
  const moves = [...r.moved.map(m => ({ ...m, how: 'moved' as const })), ...r.maybe.map(m => ({ ...m, how: 'maybe' as const }))];
  for (const m of moves) {
    const was = old.get(m.known.id)!;
    const file = byPath.get(m.found.file);
    let row: Track | null = null;
    try { row = file ? await readRow(file, m.found.file, keep(was)) : null; } catch (e) { console.warn('rename check', e); }
    const v = identity(m.how, was, row);
    if (v === 'same' && row) put.push({ ...row, unavailable: false });
    else if (v === 'new') { r.gone.push(m.known); r.added.push(m.found); }
  }
  type Job = { path: string; base: Partial<Track>; was?: Track; how?: 'changed' | 'same' };
  const toRead: Job[] = [
    ...r.added.map(f => ({ path: f.file, base: {} })),
    ...r.changed.map(c => ({ path: c.found.file, base: keep(old.get(c.known.id)!), was: old.get(c.known.id)!, how: 'changed' as const })),
    // Every file on Rebuild; otherwise only those whose tags couldn't be read last time.
    ...r.same.filter(k => fresh || old.get(k.id)!.tagsOk === false || old.get(k.id)!.unavailable)
      .map(k => ({ path: k.file, base: keep(old.get(k.id)!), was: old.get(k.id)!, how: old.get(k.id)!.unavailable ? 'changed' as const : 'same' as const })),
  ];
  const reread = new Set(toRead.map(x => x.base.id).filter((id): id is string => !!id));
  try {
    if (outdated()) return 'failed';
    const now = latestRows();
    const movesReady = put.filter(t => stillCurrent(t.id, now));
    applyScan(freshen(movesReady, [...now.values()], new Set(movesReady.map(t => t.id))), [],
      r.gone.filter(k => stillCurrent(k.id, now)).map(k => k.id));
  } catch (e) {
    console.warn('scan save', e);
    setProgress({ busy: false, error: errorWords(e, 'Some songs could not be added. Try again.') });
    return 'failed';
  }
  if (!toRead.length) { setProgress({ busy: false, error: null }); return 'ok'; }

  setProgress({ busy: true, done: 0, total: toRead.length, error: null });
  let batch: Track[] = [];
  // Another recording now at an old song's path: a new song, and the old one leaves (with its playlist places).
  let replaced: { row: Track; oldId: string }[] = [];
  try {
    for (let i = 0; i < toRead.length; i++) {
      const { path, base, was, how } = toRead[i];
      const file = byPath.get(path) ?? byPath.get(old.get(base.id ?? '')?.file ?? '');
      if (file) {
        const row = await readRow(file, path, base);
        const v = was && how ? identity(how, was, row) : 'same';
        if (v === 'same') batch.push({ ...row, unavailable: false });
        else if (v === 'new' && was) replaced.push({ oldId: was.id, row: { ...row, ...NO_HISTORY, id: newId(), addedAt: Date.now() } });
        // 'retry': the old row keeps its tags and its old size and date, so the next scan reads the file again
      }
      if (batch.length + replaced.length >= BATCH || i === toRead.length - 1) {
        if (outdated()) return 'failed';
        const now = latestRows();
        // Only if the old song is still the one at that path (a restore or delete may have moved on meanwhile).
        const still = replaced.filter(x => stillCurrent(x.oldId, now));
        const replacedIds = new Set(still.map(x => x.oldId));
        const marked = returnRows(batch.filter(t => !old.has(t.id) || stillCurrent(t.id, now)), now);
        const replacements = returnRows(still.map(x => x.row), now);
        applyScan([...freshen(marked, [...now.values()], reread), ...freshen(replacements, [...now.values()].filter(t =>
          !replacedIds.has(t.id)), reread)], [], [...replacedIds]);
        batch = [];
        replaced = [];
        setProgress({ done: i + 1 });
      }
    }
    setProgress({ busy: false });
    return 'ok';
  } catch (e) {
    console.warn('scan', e);
    setProgress({ busy: false, error: errorWords(e, 'Some songs could not be added. Try again.') });
    return 'failed';
  }
}

/** What a re-read keeps from the old row: who it is, when it came, and how it has been played and rated. */
const keep = (t: Track): Partial<Track> => ({ id: t.id, addedAt: t.addedAt, plays: t.plays, lastPlayed: t.lastPlayed, rating: t.rating,
  skips: t.skips ?? 0, lastSkipped: t.lastSkipped ?? null, noShuffle: !!t.noShuffle });
const NO_HISTORY = { plays: 0, lastPlayed: null, rating: 0, skips: 0, lastSkipped: null, noShuffle: false } as const;

/** Removes cover pictures no song uses any more; `after` is how the scan before it went. */
export function tidyCovers(after: ScanOutcome = 'ok') {
  // Not while a scan runs or after one that didn't finish: covers it saved belong to songs it hasn't stored yet. Not
  // while any song row couldn't be read either: that song may still use a cover (43dh).
  const why = libraryUnreadable() ? 'library unreadable' : libraryDamaged() ? 'damaged song rows' : running ? 'scan running'
    : savingBlocked() || inboxMove ? 'save blocked' : after !== 'ok' ? `scan ${after}` : null;
  if (why) { console.warn('tidy covers skipped:', why); return; }
  const used = new Set(getSavedData().tracks.map(t => t.art).filter(Boolean));
  try {
    const dir = covers();
    if (!dir.exists) return;
    // One stuck file must not stop the rest: each is tried on its own, and the next tidy tries it again.
    for (const item of dir.list()) if (item instanceof File && !used.has(item.name)) { try { item.delete(); } catch (e) { console.warn('tidy cover', item.name, e); } }
  } catch (e) { console.warn('tidy covers', e); }
}

/**
 * What the Files picker lets people choose, as MIME types: the only names its iOS side reads (FilePickingUtils.swift). Every
 * file, on purpose: what a file counts as is said by the app it lies in (Google Drive, Dropbox), and a song it calls plain data
 * would be greyed out without a word. What Cratebox can't take or play is told with its reason after the choice (copyIn).
 * The robot run asks iOS itself about every format in PLAYABLE (e2e/picker_types.swift). Until 1.1.1 this list held Apple's
 * type names ("public.audio"): no valid MIME types, so iOS gives nothing for them, and Expo offered every file by luck.
 */
export const PICK_TYPES = ['*/*'];
export const PICKER_FAILED = "The Files app couldn't open just now. Nothing was added. Try again in a moment.";

type NativePicker = { pickFileAsync?: (o: object) => Promise<{ uri: string }[]> };
/** The picker, asked directly: Expo's File.pickFileAsync turns every failure into "cancelled", so a picker that never opened
 *  would look like a change of mind. Null only when nothing was picked. */
async function pickAudio(): Promise<File[] | null> {
  const options = { multipleFiles: true as const, mimeTypes: PICK_TYPES };
  const native = requireOptionalNativeModule<NativePicker>('FileSystem');
  if (!native?.pickFileAsync) {
    const r = await File.pickFileAsync(options);
    return r.canceled || !r.result?.length ? null : r.result;
  }
  try {
    const got = await native.pickFileAsync(options);
    return got?.length ? got.map(f => new File(f.uri)) : null;
  } catch (e) {
    const err = e as { code?: string; message?: string } | null;
    if (err?.code === 'ERR_FILE_PICKING_CANCELLED' || /cancel/i.test(err?.message ?? '')) return null; // raw-ok: read, not shown
    console.warn('picker', e);
    throw new AppError(PICKER_FAILED);
  }
}

let clearedStaging = false;
/**
 * `picked`: files chosen (0: the picker was closed again). `added`: files copied in. `files`: where they went. `listed`:
 * how many of them the library shows now (a scan can be 'ok' and still leave a copy out, one that couldn't be read yet).
 * `skipped`: in plain words, any that weren't added and why. `cantPlay`: added ones the iPhone can't play. `outcome`:
 * whether the scan itself finished.
 */
export type ImportResult = { picked: number; added: number; files: string[]; listed: number; skipped: string[]; cantPlay: string[]; outcome: ScanOutcome };
const nothing = (picked = 0): ImportResult => ({ picked, added: 0, files: [], listed: 0, skipped: [], cantPlay: [], outcome: 'ok' });
/** How many of these files the library lists right now: each copied file counts only once it is really there. */
export const listedCount = (files: readonly string[]) => { const have = new Set(getData().tracks.map(t => t.file)); return files.filter(f => have.has(f)).length; };
/** Which of these files the library lists as songs the iPhone can't play. From its own rows: a name can say MP3 and be wrong. */
export const unplayableOf = (files: readonly string[]) => { const those = new Set(files); return getData().tracks.filter(t => !t.playable && those.has(t.file)).map(t => t.file); };
/** The Files app picker. Picked songs are copied into Cratebox's own folder (the original stays where it was), then scanned. */
export async function importFromFiles(cancelled = () => false): Promise<ImportResult> {
  const picked = await pickAudio();
  if (!picked) return nothing();
  try {
    if (cancelled()) return nothing(picked.length);
    return await copyIn(picked, cancelled);
  } finally {
    // The picker hands over copies in the app's own temporary folders. Anything anywhere else is somebody's original: never deleted.
    const own = [dirUri(Paths.cache), dirUri(Paths.document.parentDirectory) + '/tmp'];
    for (const f of picked) {
      try { if (own.some(root => f.uri.startsWith(root + '/')) && f.exists) f.delete(); } catch (e) { console.warn('picker cleanup', e); }
    }
  }
}

/** The part of a file's address inside Cratebox's own folder; null when it lies anywhere else. */
function insideOwn(uri: string): string | null {
  const plain = (s: string) => {
    let p = s;
    try { p = decodeURIComponent(s); } catch { /* a bare % in a name: compared as it is */ }
    // iOS writes the same folder with and without /private in front.
    return p.replace(/^file:\/\/(localhost)?/, '').replace(/^\/private(?=\/)/, '').normalize('NFC');
  };
  const root = plain(dirUri(music())) + '/', path = plain(uri);
  return path.startsWith(root) ? path.slice(root.length) : null;
}

export const NOT_FROM_THERE = "couldn't be read from where it is. Tap + on the Library and pick it in Files instead";
/** A bought album often comes as a .zip, which Files unpacks with a tap. */
const notAudio = (name: string) => (extOf(name) === 'zip' ? 'a packed folder. Tap it in the Files app to unpack it, then choose the songs' : 'not an audio file');
const NOT_FOUND = "couldn't be found any more. Open it again from where you had it";
const IN_INBOX = "couldn't be taken in just now. Cratebox tries again each time you open it";
const NOT_LISTED = "is in Cratebox's folder, but the library couldn't take it in just now. Cratebox tries again each time you open it";

/**
 * Songs opened in Cratebox from another app or the Files app. iOS leaves a copy in Documents/Inbox, which the scan moves
 * in, or gives the address of the file where it lies, which is copied like a picked one (the original stays). iOS may
 * refuse to let that one be read: then the person is told to use the picker, which can always read it. A song already in
 * Cratebox's own folder is left as it is: neither added nor skipped when the library lists it, skipped with the reason
 * when it doesn't.
 */
export async function importOpened(uris: readonly string[]): Promise<ImportResult> {
  const opened = uris.map(u => ({ file: new File(u), own: insideOwn(u) }));
  const outside = opened.filter(o => o.own === null).map(o => o.file);
  const r = outside.length ? await copyIn(outside, () => false, NOT_FROM_THERE) : { ...nothing(), outcome: await scan() };
  for (const { file, own } of opened) {
    if (own === null) continue;
    const inInbox = /^inbox\/(.+)$/i.exec(own)?.[1];
    if (inInbox === undefined && listedCount([own])) continue; // already in the library
    let why: string;
    if (kindOf(file.name) === 'not-audio') why = notAudio(file.name);
    else if (file.exists) why = inInbox === undefined ? NOT_LISTED : IN_INBOX;
    else {
      // Out of the Inbox, by this scan or by the one that ran as the app opened: followed to the name it has now.
      const now = inInbox === undefined ? undefined : leftInbox.get(inInbox);
      if (now !== undefined && new File(music(), now).exists) { r.files.push(now); continue; }
      why = NOT_FOUND;
    }
    r.skipped.push(`${file.name}: ${why}`);
  }
  return { ...r, picked: uris.length, added: r.files.length, listed: listedCount(r.files), cantPlay: unplayableOf(r.files) };
}

async function copyIn(result: File[], cancelled: () => boolean, failed = "couldn't be copied (the phone may be full)"): Promise<ImportResult> {
  // Each copy goes into a hidden folder the scan never reads and is moved into place only once complete, so a
  // half-copied song is never listed, and a copy that fails (a full phone) is reported, not counted.
  // A cancelled iCloud copy can finish after the next import has started.
  const staging = new Directory(music(), '.incoming');
  if (!clearedStaging) {
    clearedStaging = true;
    try { if (staging.exists) staging.delete(); } catch { /* a closed app's unfinished copies; a fresh folder below still works */ }
  }
  const incoming = new Directory(staging, newId());
  incoming.create({ intermediates: true, idempotent: true });
  const taken = music().list().map(i => i.name);
  const skipped: string[] = [];
  const files: string[] = [];
  let added = 0;
  try {
    for (const f of result) {
      if (cancelled()) break;
      if (kindOf(f.name) === 'not-audio') { skipped.push(`${f.name}: ${notAudio(f.name)}`); continue; }
      const name = freeName(safeName(f.name), taken);
      const part = new File(incoming, name);
      try {
        await f.copy(part);
        if (cancelled()) break;
        await part.move(new File(music(), name));
        taken.push(name);
        files.push(name);
        added++;
      } catch (e) {
        console.warn('import', e);
        try { if (part.exists) part.delete(); } catch { /* cleared at the next import */ }
        skipped.push(`${f.name}: ${failed}`);
      }
    }
  } finally {
    try { incoming.delete(); } catch { /* cleared at the next import */ }
  }
  // A copied file the library couldn't take in is not "added": the screen says so and offers to try again.
  const outcome = cancelled() && !added ? 'ok' : await scan();
  return { picked: result.length, added, files, listed: listedCount(files), skipped, cantPlay: unplayableOf(files), outcome };
}

/** How a delete went: 'changed' means nothing was deleted, because the file is no longer the one the user confirmed. */
export type DeleteOutcome = ScanOutcome | 'changed' | 'retry';

/** Exactly which file a Delete question was about: its size, date and a fingerprint of its contents. */
export type FileVersion = { size: number; mtime: number; digest: string; folder: number; library: number };

/**
 * The song's file as it is right now, taken when Delete is offered. Null when it cannot be pinned down (no date, or
 * the contents could not be read): such a file is never deleted, since what was confirmed is not known.
 */
export async function fileVersion(t: Track): Promise<FileVersion | null> {
  const folder = folderVersion;
  const library = savedLibraryVersion();
  try {
    const f = new File(music(), ...t.file.split('/'));
    if (!f.exists) return null;
    const mtime = f.modificationTime ?? null;
    if (mtime == null) return null;
    const size = f.size ?? 0;
    const digest = await beforeDeadline(f.digest('MD5'));
    if (digest === null || f.modificationTime !== mtime || (f.size ?? 0) !== size) return null;
    return { size, mtime, digest, folder, library };
  } catch {
    return null;
  }
}

/**
 * Deletes a song's file from the phone (the user confirmed); the scan then removes it everywhere. Right before the
 * delete it checks the file is still exactly the one the question was about: the song row unchanged since (a scan can
 * rewrite a row under the same id when another recording is copied over it), the file then matching the song shown,
 * and the file now matching that, contents included. Anything else is never deleted in its place.
 */
export async function deleteSongFile(t: Track, seen: FileVersion | null): Promise<DeleteOutcome> {
  const blocked = () => savingBlocked() || folderVersion !== protectionVersion || running !== null || inboxMove !== null;
  if (blocked() || !seen) return 'retry';
  const currentCheck = () => seen.folder === folderVersion && seen.library === savedLibraryVersion();
  if (!currentCheck()) return 'changed';
  const rowSame = () => {
    const now = getData().tracks.find(x => x.id === t.id);
    return !!now && now.file === t.file && now.size === t.size && now.mtime === t.mtime;
  };
  if (!rowSame()) return 'changed';
  const f = new File(music(), ...t.file.split('/'));
  if (!f.exists) return 'changed';
  if (seen.size !== t.size || (t.mtime != null && seen.mtime !== t.mtime)) return 'changed';
  const v = await fileVersion(t);
  if (blocked() || !v) return 'retry';
  if (v.size !== seen.size || v.mtime !== seen.mtime || v.digest !== seen.digest) return 'changed';
  // Rule 43ff: asked again after the wait for the fingerprint, right before the delete (a scan or a restore may have
  // rewritten the song's row meanwhile).
  if (!currentCheck() || !rowSame()) return 'changed';
  f.delete();
  // The file is gone: a library that couldn't be saved just now must not read as a delete that failed.
  try { applyScan([], [t.id]); } catch (e) { console.warn('delete save', e); await scan(); return 'failed'; }
  return scan();
}

/** Re-scans when anything in the music folder changes (Finder copying in an album, the Files app renaming). */
export function watchFolder(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const sub = music().watch(() => {
      invalidateScan();
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void scan(); }, 1500); // a copy of 300 files is many events; wait for it to settle
    });
    return () => { if (timer) clearTimeout(timer); sub.remove(); };
  } catch (e) {
    console.warn('watch', e);
    return () => {};
  }
}

/** The address of a song's saved cover picture, for the screens. */
export const coverUri = (art: string | null): string | null => (art ? new File(covers(), art).uri : null);
