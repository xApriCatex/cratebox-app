// The phone's keychain, for the few small things that belong to this phone rather than the book: the remembered Pro
// purchase and whether the app lock is on. (Copied from Plainbill's storage.native.ts.)
import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';

import { support } from './paths.native';

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

/** The keychain value, null when there is none, or undefined when the keychain could not be read (after retries). */
export async function readSecret(key: string): Promise<string | null | undefined> {
  for (let i = 0; i < 3; i++) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      await pause(150 * (i + 1));
    }
  }
  return undefined;
}

/** True once the keychain has it. */
export async function writeSecret(key: string, value: string): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    try {
      await SecureStore.setItemAsync(key, value);
      return true;
    } catch {
      await pause(150 * (i + 1));
    }
  }
  return false;
}

// ---- a value kept in two places (APP-CHECKLIST 43be) ----
// The paid unlock is kept in the keychain and in a small file in the app's own storage (Library/Application Support,
// never shown in the Files app). Each copy is written whole (the file under a temporary name, then renamed), and each
// carries when it was written, so the newer of the two always wins: one store refusing its write never loses a purchase,
// and a refund saved to only one of them is never outvoted by an older "bought".
let lastAt = 0;
const stamp = (value: string) => { lastAt = Math.max(Date.now(), lastAt + 1); return `${value}@${lastAt}`; };
function unstamp(raw: string | null): { value: string; at: number } | null {
  if (raw == null) return null;
  const i = raw.lastIndexOf('@');
  if (i < 0) return { value: raw, at: 0 }; // written before copies were stamped: older than any stamped one
  return { value: raw.slice(0, i), at: Number(raw.slice(i + 1)) || 0 };
}

const copyFile = (key: string) => new File(support(), `.${key}.saved`);

async function readCopy(key: string): Promise<string | null | undefined> {
  try {
    const f = copyFile(key);
    return f.exists ? await f.text() : null;
  } catch {
    return undefined;
  }
}

async function writeCopy(key: string, raw: string): Promise<boolean> {
  try {
    const dir = support();
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    // A temporary name of its own per write: two writes in flight never share (and cut short) one temporary file.
    const tmp = new File(dir, `.${key}.saved.${raw.slice(raw.lastIndexOf('@') + 1)}.tmp`);
    if (tmp.exists) tmp.delete();
    tmp.create();
    await tmp.write(raw);
    await tmp.move(copyFile(key), { overwrite: true });
    return true;
  } catch {
    return false;
  }
}

/** Saves a value in both places. 'both' when each has it, 'one' when only one took it, 'none' when neither did. */
export async function remember(key: string, value: string): Promise<'both' | 'one' | 'none'> {
  const raw = stamp(value);
  const [a, b] = await Promise.all([writeSecret(key, raw), writeCopy(key, raw)]);
  return a && b ? 'both' : a || b ? 'one' : 'none';
}

/**
 * The newest saved value; null when neither place has one; undefined when that isn't known (a place that couldn't be
 * read, and the other has nothing), so "nothing saved" is never assumed from a failed read.
 */
export async function recall(key: string): Promise<string | null | undefined> {
  const [a, b] = await Promise.all([readSecret(key), readCopy(key)]);
  const x = unstamp(a ?? null);
  const y = unstamp(b ?? null);
  for (const s of [x, y]) if (s) lastAt = Math.max(lastAt, s.at);
  if (x && y) return x.at >= y.at ? x.value : y.value;
  if (x || y) return (x ?? y)!.value;
  return a === undefined || b === undefined ? undefined : null;
}
