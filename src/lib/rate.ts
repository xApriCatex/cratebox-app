// Apple's own "enjoying Cratebox?" rating prompt, asked only once the app has done its job: back on the Library after the
// second song was really listened to (half of it, or four minutes), and again after 150 plays. Never on opening the app,
// never while something is wrong, never in Cratebox's own words. iOS itself shows it at most 3 times a year and may show
// nothing.
// Why on the Library and not as the play is counted (43fx; until 1.1.1 it was, at 25 and 150 plays): the phone is mostly
// locked in a pocket then, so the prompt was lost.
import { AppState } from 'react-native';
import * as StoreReview from 'expo-store-review';

import type { Data } from './model';

export const ASK_AT = [2, 150];
/** Up to 1.1.1 nothing was stored about asking, and the prompt came at these totals. */
const OLD_ASK_AT = [25, 150];
const passed = (at: number[], n: number) => at.filter(t => n >= t).length;

const totalPlays = (tracks: Data['tracks']) => tracks.reduce((n, t) => n + t.plays, 0);

/** A play was counted in this run of the app and nothing asked since. In memory only: opening the app never asks. */
let played = false;

/** Call when a play was counted. */
export function notePlay(): void { played = true; }

/** Call when the Library is first on screen: how many asks the older version used up is worked out from the plays until
 *  then, so it is written down before that total moves (another play, or songs deleted). */
export function writeDownAsks(d: Data, save: (key: 'rateAsked', used: number) => void): void {
  if (d.settings.rateAsked !== undefined) return;
  try { save('rateAsked', passed(OLD_ASK_AT, totalPlays(d.tracks))); } catch { /* a full phone: tried again the next time */ }
}

/** Call when something went wrong on screen: no rating is asked for until another song has played well. */
export function noteTrouble(): void { played = false; }

/** How many asks will be used up by asking now; 0 when none is due. */
function due(d: Data): number {
  const plays = totalPlays(d.tracks), n = passed(ASK_AT, plays);
  return played && n > (d.settings.rateAsked ?? passed(OLD_ASK_AT, plays)) ? n : 0;
}

/** Call when the Library comes into view. Waits for it to settle, then checks again on fresh data (leaving it meanwhile
 *  cancels; it comes back the next time). `mark` stores that the ask was used and returns false if the phone refused it
 *  (then nothing is asked, so the same prompt can't come back). */
export async function askOnLibrary(get: () => Data, mark: (used: number) => boolean, stillHere: () => boolean): Promise<void> {
  if (!due(get())) return;
  try {
    if (!(await StoreReview.isAvailableAsync())) return;
    await new Promise(r => setTimeout(r, 1500));
    const n = due(get());
    if (!n || !stillHere() || AppState.currentState !== 'active') return; // rule 43l: never prompt in the background
    if (!mark(n)) return;
    played = false;
    await StoreReview.requestReview();
  } catch {
    // A rating prompt is never worth an error message.
  }
}
