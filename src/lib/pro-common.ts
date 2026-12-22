// Shared between the phone (pro.native.ts) and the browser preview (pro.ts). Copied from Plainbill's unlock-common.ts.

export const SKU = 'cratebox.pro';

export type ProState = {
  /** 'waiting': an Ask to Buy request is with the family organiser. It never unlocks anything until Apple says it was bought. */
  status: 'checking' | 'free' | 'waiting' | 'owned';
  /** The local price from the App Store. Null until it answers: no price is ever made up. */
  price: string | null;
  /** 'failed' when the App Store could not be reached or did not offer the product. */
  product: 'loading' | 'ready' | 'failed';
  busy: boolean;
  error: string | null;
  saveWarning: boolean;
};

export type RestoreResult = 'restored' | 'none' | 'failed';

/** What Pro adds, in the words the paywall and every "needs Pro" message use. */
export const PRO_FEATURES = [
  'Sleep timer: stop after some minutes or at the end of the song',
  'Playback speed from half to double, voices kept natural',
  'Smart playlists that fill themselves by your rules: ratings, plays, skips, dates, length, file type, other playlists, limits in songs or minutes',
  'Three more colour themes: Night, Moss and Ember',
  'Library backup: playlists, play counts and ratings to a file, for a new phone',
] as const;

/** What stays free for everyone, said on the Pro screen. */
export const FREE_FOREVER = [
  'Importing and playing all your music, in the background and on the lock screen',
  'Playlists without limit, Play next and the queue',
  'Play counts, skip counts, Recently added, Most played, Forgotten favourites and Never played',
  // Worded to what the mixer can always do: an artist with most of a list must come round again, and a list made only
  // of left-out songs still shuffles rather than playing nothing: promise only what holds in every case.
  'Smart shuffle: artists spread out as far as the list allows, songs you heard lately go last, and songs you mark stay out of shuffle unless a list has nothing else',
  'No ads, no account, no internet needed, ever',
] as const;

export const NEEDS_PRO = {
  sleep: 'The sleep timer is part of Cratebox Pro. Playing your music stays free.',
  speed: 'Playback speed is part of Cratebox Pro. Normal speed always stays free.',
  smart: 'Smart playlists are part of Cratebox Pro. Ordinary playlists stay free and without limit.',
  theme: 'Colour themes are part of Cratebox Pro.',
  backup: 'Library backup is part of Cratebox Pro. Your music files themselves are always yours in the Files app.',
} as const;

export const NO_STORE = "Couldn't reach the App Store. Check your connection and try again.";
/** Rule 43ht: said for every failure that isn't the connection, never Apple's raw text. */
export const BUY_FAILED = "The purchase didn't go through. Try again in a moment. If you have already paid, tap Restore purchase.";
/** Rule 42a: a copy of the app without the App Store part never unlocks; it says so instead. */
export const STORE_MISSING = "This copy of Cratebox can't reach the App Store, so Pro can't be bought or checked here. Everything free still works.";
export const CHECK_FAILED = "Couldn't check your Pro purchase on this phone just now. If you bought Pro, tap Restore purchase.";
export const WAITING = 'Waiting for approval. Pro unlocks as soon as the purchase is approved.';
