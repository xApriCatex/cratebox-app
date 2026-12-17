// Browser preview: the keychain stand-in is the browser's own storage. The phone uses secret.native.ts.
function storage(): Storage | undefined {
  try { return globalThis.localStorage ?? undefined; } catch { return undefined; }
}

export async function readSecret(key: string): Promise<string | null | undefined> {
  try { return storage()?.getItem(`cratebox.secret.${key}`) ?? null; } catch { return undefined; }
}

export async function writeSecret(key: string, value: string): Promise<boolean> {
  try { storage()?.setItem(`cratebox.secret.${key}`, value); return true; } catch { return false; }
}

// The phone keeps these in two places (secret.native.ts); the browser has one.
export const remember = async (key: string, value: string): Promise<'both' | 'one' | 'none'> =>
  ((await writeSecret(key, value)) ? 'both' : 'none');
export const recall = readSecret;
/** The browser preview keeps one copy, read whole or not at all (43gm is about the phone's two copies). */
export const recallMissedACopy = () => false;
