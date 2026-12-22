// Getting a file out of (and back into) the phone: the share sheet to save a backup, the file picker to restore one.
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { AppError } from './error-words';

const shares = () => new Directory(Paths.cache, 'shares');
let seq = 0;

/**
 * Writes the text to a file and opens the share sheet. `allowed` is asked again once the file is written, right before the
 * sheet opens (Pro can be refunded meanwhile); false means nothing was shared.
 */
export async function shareText(text: string, name: string, mimeType: string, allowed: () => boolean = () => true): Promise<boolean> {
  // Each share gets its own folder, so two quick taps never write or delete the other's file.
  const dir = new Directory(shares(), `${Date.now()}-${++seq}`);
  dir.create({ intermediates: true, idempotent: true });
  const f = new File(dir, name);
  f.create();
  await f.write(text);
  try {
    if (!allowed()) return false;
    await Sharing.shareAsync(f.uri, { mimeType, dialogTitle: 'Save or send', UTI: 'public.json' });
    return true;
  } finally {
    // The copy has done its job once the share sheet closes; a copy left by a crash goes at the next start.
    try { if (dir.exists) dir.delete(); } catch (e) { console.warn('share cleanup', e); }
  }
}

/** At start: removes share copies left behind when the app was closed during a share. Nothing is sharing yet. */
export function sweepShares() {
  try {
    const d = shares();
    if (!d.exists) return;
    for (const item of d.list()) { try { item.delete(); } catch (e) { console.warn('share sweep', item.uri, e); } }
  } catch (e) { console.warn('share sweep', e); }
}

/** Lets the user pick a backup file; returns its text, or null if they cancelled. */
export async function pickText(): Promise<string | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'public.json', '*/*'], copyToCacheDirectory: true });
  if (r.canceled || !r.assets?.[0]) return null;
  const f = new File(r.assets[0].uri);
  // A file that can't be read is refused in plain words, not the system's error (43ce).
  try { return f.textSync(); } catch (e) {
    console.warn('pick', e);
    throw new AppError("Couldn't read that file. If it's in iCloud, open it in the Files app first so it downloads, then try again.");
  } finally { try { if (f.exists) f.delete(); } catch { /* as above */ } }
}
