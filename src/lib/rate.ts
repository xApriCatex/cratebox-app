// Apple's own "enjoying Cratebox?" rating prompt, asked only once the app has done its job: back on the Library after the
// second song was really listened to (half of it, or four minutes), and again after 150 plays. Never on opening the app,
// never while something is wrong, never in Cratebox's own words. iOS itself shows it at most 3 times a year and may show
// nothing.
// Why on the Library and not as the play is counted (43fx; until 1.1.1 it was, at 25 and 150 plays): the phone is mostly
// locked in a pocket then, so the prompt was lost.
// A moment is used or lost, never kept for later: leaving the Library or the app before the prompt came, a message or menu
// over it, or time gone by drops it, and the next song listened to earns a new one. Kept, it would come up hours later
// over something else.
import { AppState } from 'react-native';
import * as StoreReview from 'expo-store-review';

import type { Data } from './model';

export const ASK_AT = [2, 150];
/** Up to 1.1.1 nothing was stored about asking, and the prompt came at these totals. */
const OLD_ASK_AT = [25, 150];
const passed = (at: number[], n: number) => at.filter(t => n >= t).length;

const totalPlays = (tracks: Data['tracks']) => tracks.reduce((n, t) => n + t.plays, 0);

/** How long after a song was counted, coming back to the Library is still about the listening. */
export const FRESH_MS = 20 * 60_000;
/** The Library settles this long before the prompt. */
export const SETTLE_MS = 1500;

/** A song counted in this run of the app and nothing asked since. In memory only: opening the app never asks. `shown`: the
 *  person has been back on the Library since. */
let earned: { steady: number; wall: number; shown: boolean } | null = null;
const steady = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
// By both clocks, whichever says more: the steady one may stand still while the phone sleeps, the other can be set back.
const fresh = (e: NonNullable<typeof earned>) => Math.max(steady() - e.steady, Date.now() - e.wall) < FRESH_MS;

/** Call when a play was counted. */
export function notePlay(): void { earned = { steady: steady(), wall: Date.now(), shown: false }; }

/** Call when the Library is first on screen: how many asks the older version used up is worked out from the plays until
 *  then, so it is written down before that total moves (another play, or songs deleted). */
export function writeDownAsks(d: Data, save: (key: 'rateAsked', used: number) => void): void {
  if (d.settings.rateAsked !== undefined) return;
  try { save('rateAsked', passed(OLD_ASK_AT, totalPlays(d.tracks))); } catch { /* a full phone: tried again the next time */ }
}

/** Call when something went wrong, or a message, menu or import took over: nothing is asked until another song has played. */
export function noteTrouble(): void { earned = null; }

/** Call when the Library comes into view, from another screen or another app. */
export function libraryShown(): void { if (earned) earned.shown = true; }

/** Call when the Library or the app is left. A song counted while the person was away (the phone locked) is not lost by it. */
export function libraryLeft(): void { if (earned?.shown) earned = null; }

/** How many asks will be used up by asking now; 0 when none is due. */
function due(d: Data): number {
  if (earned && !fresh(earned)) earned = null;
  const plays = totalPlays(d.tracks), n = passed(ASK_AT, plays);
  return earned && n > (d.settings.rateAsked ?? passed(OLD_ASK_AT, plays)) ? n : 0;
}

/** Call when the Library comes into view and all is well. Waits for it to settle, then checks again on fresh data.
 *  `stillHere` is false once this visit ended or something came up. `mark` stores that the ask was used and returns false
 *  if the phone refused it: then nothing is asked now, and nothing is remembered as asked. */
export async function askOnLibrary(get: () => Data, mark: (used: number) => boolean, stillHere: () => boolean): Promise<void> {
  libraryShown();
  if (!due(get())) return;
  try {
    if (!(await StoreReview.isAvailableAsync())) return;
    await new Promise(r => setTimeout(r, SETTLE_MS));
    const n = due(get());
    if (!n || !stillHere() || AppState.currentState !== 'active') return; // rule 43l: never prompt in the background
    const before = get().settings.rateAsked ?? 0;
    if (!mark(n)) return;
    earned = null;
    // Refused at the last moment (iOS has no window in front just then): nothing was shown, so it is not remembered as asked.
    try { await StoreReview.requestReview(); } catch { mark(before); }
  } catch {
    // A rating prompt is never worth an error message.
  }
}
