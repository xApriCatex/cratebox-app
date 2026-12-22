// Saving the library backup as a file (Pro). The one path every Save button goes through, so each check runs every time:
// Pro is owned, the saved library was really read (an unreadable one would save as an empty-looking backup that could
// later replace a good one), and Pro is still owned right before the share sheet opens (a refund can land while the
// file is being written).
import { makeBackup, restoreBackup } from './backup';
import { hasSongData } from './model';
import { isPro } from './pro';
import { shareText } from './share';
import { getSavedData, libraryDamaged, libraryUnreadable } from './store';

export type SaveBackup = 'shared' | 'pro' | 'unreadable' | 'damaged';

/** The file name, dated by the phone's own calendar (not UTC, which is yesterday or tomorrow near midnight). */
export function backupName(at: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `cratebox-library-${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}.json`;
}

/**
 * Saves and shares the backup. Some saved items damaged (left out when the library was read) gives 'damaged' and saves
 * nothing, so a backup missing them is never made without the user being told: `partial` saves it once they agree.
 */
export async function saveBackupFile(at = new Date(), partial = false): Promise<SaveBackup> {
  if (!isPro()) return 'pro';
  if (libraryUnreadable()) return 'unreadable';
  const data = getSavedData();
  if (libraryDamaged()) {
    if (!data.playlists.length && !data.smart.length && !data.tracks.some(hasSongData)) return 'unreadable';
    if (!partial) return 'damaged';
  }
  const shared = await shareText(makeBackup(data), backupName(at), 'application/json', isPro);
  return shared ? 'shared' : 'pro';
}

/**
 * What restoring this backup would make of the saved library. Built from the saved library, missing (hidden) songs
 * included: built from the shown list, the restore would erase them and their playlist places.
 */
export const planRestore = (text: string) => restoreBackup(text, getSavedData());
