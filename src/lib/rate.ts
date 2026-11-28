// Apple's own "enjoying Cratebox?" rating prompt, asked only once the app has proved itself: when the library's total
// plays first reach 25, and again at 150. Never on first launch, never after an error, never in Cratebox's own words.
// iOS itself shows it at most 3 times a year and may show nothing.
import { AppState } from 'react-native';
import * as StoreReview from 'expo-store-review';

export const ASK_AT = [25, 150];

/** True when going from `before` to `after` total plays crosses one of the milestones. */
export const crossesMilestone = (before: number, after: number) => ASK_AT.some(n => before < n && after >= n);

export async function maybeAskForRating(before: number, after: number): Promise<void> {
  if (!crossesMilestone(before, after)) return;
  try {
    if (!(await StoreReview.isAvailableAsync())) return;
    if (AppState.currentState !== 'active') return; // the person left while we asked; never prompt in the background
    await StoreReview.requestReview();
  } catch {
    // A rating prompt is never worth an error message.
  }
}
