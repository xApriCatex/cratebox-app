// The phone's keychain, for the few small things that belong to this phone rather than the book: the remembered Pro
// purchase and whether the app lock is on. (Copied from Plainbill's storage.native.ts.)
import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';

import { support } from './paths.native';

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

// Rule 43fc: a keychain or file call that never answers (the phone locked mid-call, say) counts as a failed one after
// this long, so it can never hold the launch check, a purchase save or the next save behind it. The callers already
// treat "could not read" and "not saved". (Plainbill's storage.native.ts.)
export const LIMIT_MS = 6000;
/** [work]'s answer, or [fallback] once it fails or has run past the limit; [gaveUp] tells it the caller has moved on. */
function limited<T>(work: (gaveUp: () => boolean) => Promise<T>, fallback: T): Promise<T> {
  let late = false;
  const p = work(() => late);
  return new Promise<T>(res => {
    const t = setTimeout(() => {
      late = true; // no further tries, and no late answer is used, once the caller has been answered
      res(fallback);
    }, LIMIT_MS);
    (t as { unref?: () => void }).unref?.();
    p.then(
      v => { clearTimeout(t); res(v); },
      () => { clearTimeout(t); res(fallback); },
    );
  });
}

/** The keychain value, null when there is none, or undefined when the keychain could not be read (after retries). */
export function readSecret(key: string): Promise<string | null | undefined> {
  return limited(gaveUp => readTries(key, gaveUp), undefined);
}

async function readTries(key: string, gaveUp: () => boolean): Promise<string | null | undefined> {
  for (let i = 0; i < 3 && !gaveUp(); i++) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      await pause(150 * (i + 1));
    }
  }
  return undefined;
}

// The newest value asked for per key. A keychain write cannot be called back once the phone has it, so one that ran
// out of time and then lands late is followed at once by the newest value again: an old answer never stays on top.
const newest = new Map<string, string>();

/** True once the keychain has it. */
export function writeSecret(key: string, value: string): Promise<boolean> {
  newest.set(key, value);
  return limited(gaveUp => writeTries(key, value, gaveUp), false);
}

async function writeTries(key: string, value: string, gaveUp: () => boolean): Promise<boolean> {
  for (let i = 0; i < 3 && !gaveUp(); i++) {
    try {
      await SecureStore.setItemAsync(key, value);
      const now = newest.get(key);
      if (gaveUp() && now !== undefined && now !== value) void writeSecret(key, now);
      return true;
    } catch {
      await pause(150 * (i + 1));
    }
  }
  return false;
}

// Paid access has two stores. File writes publish a new stamped path; Expo's overwrite move removes
// the destination before moving, so it cannot safely replace the only good file.
type Stamp = { value: string; at: number };
let lastAt = 0;
function unstamp(raw: string | null | undefined): Stamp | null {
  const match = /^(0|1)(?:@([1-9][0-9]*))?$/.exec(raw ?? '');
  if (!match) return null;
  const at = Number(match[2] ?? 0);
  return Number.isSafeInteger(at) ? { value: match[1], at } : null;
}

const prefix = (key: string) => `.${key}.saved`;
function copies(key: string): File[] {
  const dir = support();
  const base = prefix(key);
  return dir.exists ? dir.list().filter((f): f is File => f instanceof File &&
    (f.name === base || (f.name.startsWith(base + '.') && /^[0-9]+$/.test(f.name.slice(base.length + 1))))) : [];
}

function readCopy(f: File): Promise<Stamp | null> {
  return limited(async () => unstamp(await f.text()), null);
}

function newer(a: Stamp | null, b: Stamp | null) {
  if (!a) return b;
  if (!b) return a;
  return b.at > a.at || (b.at === a.at && b.value === '0') ? b : a;
}

function writeCopy(key: string, raw: string, at: number): Promise<boolean> {
  return limited(async gaveUp => {
    const dir = support();
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const target = new File(dir, `${prefix(key)}.${at}`);
    const tmp = new File(dir, `${prefix(key)}.${at}.tmp`);
    let published = false;
    try {
      tmp.create();
      await tmp.write(raw);
      if (gaveUp()) return false;
      await tmp.move(target);
      published = true;
    } finally {
      if (!published) {
        try { if (tmp.exists) tmp.delete(); } catch (e) { console.warn('Pro temporary copy', e); }
      }
    }
    return true;
  }, false);
}

/** Saves a value in both stores and reports how many accepted it. */
export async function remember(key: string, value: string): Promise<'both' | 'one' | 'none'> {
  lastAt = Math.max(Date.now(), lastAt + 1);
  const raw = `${value}@${lastAt}`;
  const at = lastAt;
  const [a, b] = await Promise.all([writeSecret(key, raw), writeCopy(key, raw, at)]);
  // A keychain that keeps refusing must not pile up a file for every try.
  if (b) void sweepOldCopies(key, raw, at);
  return a && b ? 'both' : a || b ? 'one' : 'none';
}

async function sweepOldCopies(key: string, raw: string, at: number) {
  try {
    await Promise.all(copies(key).map(async file => {
      const saved = await readCopy(file);
      if (saved && saved.at < at && newest.get(key) === raw && file.exists) file.delete();
    }));
  } catch (e) { console.warn('Pro old copy', e); }
}

/** Whether the last recall() could not read one of the copies (it may hold a newer "1"): APP-CHECKLIST 43gm. */
let missed = false;
export const recallMissedACopy = () => missed;

/** Chooses the newest readable answer. An empty or malformed copy is an unsuccessful read. */
export async function recall(key: string): Promise<string | null | undefined> {
  let files: File[];
  let unreadable = false;
  try { files = copies(key); } catch { files = []; unreadable = true; }
  const [raw, ...disk] = await Promise.all([readSecret(key), ...files.map(readCopy)]);
  const keychain = unstamp(raw);
  missed = unreadable || (raw !== null && !keychain) || disk.some(v => v === null);
  const latest = disk.reduce(newer, keychain);
  if (latest) {
    lastAt = Math.max(lastAt, latest.at);
    return latest.value;
  }
  return raw !== null || unreadable || disk.some(v => v === null) ? undefined : null;
}
