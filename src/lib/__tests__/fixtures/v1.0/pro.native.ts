// Cratebox Pro on the phone: one non-consumable purchase through Apple's own sheet (StoreKit 2). No account, no server.
// Assembled from Plainbill's unlock.native.ts (rules 40a-40d, 41b, 42w, 40z) with Dimroom's "store missing" message.
// The phone remembers the purchase in the keychain so Pro works offline from the first frame; StoreKit is the truth.
import type * as IAP from 'expo-iap';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { CHECK_FAILED, NO_STORE, type ProState, type RestoreResult, SKU, STORE_MISSING, WAITING } from './pro-common';
import { recall, remember } from './secret';

export { FREE_FOREVER, NEEDS_PRO, PRO_FEATURES, type ProState, type RestoreResult, SKU } from './pro-common';

let iap: typeof IAP | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  iap = require('expo-iap');
} catch {}

const CACHE_KEY = 'pro';
let state: ProState = { status: 'checking', price: null, product: 'loading', busy: false, error: null };
const listeners = new Set<() => void>();

function set(next: Partial<ProState>) {
  state = { ...state, ...next };
  listeners.forEach(l => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Called whenever Pro is bought, restored, found or lost (the player re-applies a saved speed). */
export const onProChange = subscribe;

export function usePro() {
  const s = useSyncExternalStore(subscribe, () => state, () => state);
  return { ...s, pro: s.status === 'owned' };
}

/** Tests only: the current state without React. */
export const _state = () => state;

/** Whether this phone has Pro right now. Only 'owned' counts: checking, waiting for approval or no store are all "not yet". */
export function isPro() {
  return state.status === 'owned';
}

function grant() {
  changes++;
  set({ status: 'owned', busy: false, error: null });
  void save('1');
}

/** Takes Pro away (Apple says this account no longer owns it: a refund or a revoked family share). */
function revoke() {
  changes++;
  set({ status: 'free' });
  void save('0');
}

// Rule 43be: the remembered answer is kept in two places (secret.native.ts), so a keychain that refuses its write
// doesn't lock a buyer out on the next offline launch. Saves run one at a time, each writing the newest answer, so a
// slow older write can never land after a newer one. Until both places have the newest answer it is written again at
// the next check (every foreground).
let latest: '1' | '0' | null = null;
let unsaved = false;
let saving: Promise<void> = Promise.resolve();
function save(value: '1' | '0'): Promise<void> {
  latest = value;
  unsaved = true;
  saving = saving.then(async () => {
    const v = latest;
    if (v === null || !unsaved) return;
    const r = await remember(CACHE_KEY, v);
    if (r === 'both' && latest === v) unsaved = false;
  });
  return saving;
}
/** Tests only: waits for the saves in flight. */
export const _saved = () => saving;

// A purchase Apple has taken back (refund, revoked family share) can still be listed or reported, carrying the date it
// was revoked: it never counts as owned.
const live = (p: object) => !(p as { revocationDateIOS?: number | null }).revocationDateIOS;

/** Ask to Buy: the request is with the family organiser. Nothing unlocks until Apple reports the purchase itself. */
function waiting() {
  if (state.status === 'owned') return;
  // A newer fact than any check still in flight: an older "not owned" must not clear the wait and re-enable Buy (43fd).
  changes++;
  set({ status: 'waiting', busy: false, error: WAITING });
}

// Rule 43fc: an App Store question that never answers counts as "no answer" after this long, so Pro is never left
// on "checking" or a button on "busy"; its late answer is dropped (the next check, every foreground, asks again).
// The purchase sheet and Restore's Apple ID sign-in have no limit: the person is answering Apple there.
export const STORE_MS = 15_000;
function soon<T, F>(p: Promise<T>, fallback: F, ms = STORE_MS): Promise<T | F> {
  return new Promise<T | F>(res => {
    const t = setTimeout(() => res(fallback), ms);
    (t as { unref?: () => void }).unref?.();
    p.then(
      v => { clearTimeout(t); res(v); },
      () => { clearTimeout(t); res(fallback); },
    );
  });
}

const isPending = (code: unknown) => !!iap && (code === iap.ErrorCode.DeferredPayment || code === iap.ErrorCode.Pending);

/** Asks StoreKit whether this Apple account owns Pro. True/false, or null when StoreKit could not answer. */
async function owns(): Promise<boolean | null> {
  if (!iap) return null;
  try {
    const listed = await soon(iap.getAvailablePurchases({ onlyIncludeActiveItemsIOS: true }), null);
    if (!listed) return null;
    const owned = listed
      .filter(p => p.productId === SKU && p.purchaseState !== 'pending' && live(p));
    // A purchase whose finish failed earlier is finished here; finishing one twice is harmless.
    for (const p of owned) void iap.finishTransaction({ purchase: p, isConsumable: false }).catch(() => undefined);
    return owned.length > 0;
  } catch {
    return null;
  }
}

// Bumped by every paid-access change and every new check (purchase, restore, refresh). An "owned" answer from any
// check always counts: StoreKit saying the account owns it is never wrong in that direction. A "not owned" answer
// (how a refund or revoked family share shows) counts only if nothing changed since that check started, so a late
// or overlapping "not owned" never undoes a newer "owned" (APP-CHECKLIST rule 41b).
let changes = 0;
// Rule 40b: the keychain could not be read at launch, so "nothing remembered" is not known to be true.
let keychainFailed = false;
// Rule 42a: the store module loaded but its native half refused the first call (the listeners). That is a build without
// the App Store part, so it never unlocks, not even from a remembered purchase. A store that is merely offline is not this.
let nativeBroken = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
// The last check got no answer from the App Store (no signal, an error, or none in time, 43fc): nothing is known
// either way, so the Pro screen asks again when it opens, and a minute later it is asked again anyway (rule 40z).
let unsure = false;
const retrySoon = () => {
  if (!retryTimer) retryTimer = setTimeout(() => { retryTimer = null; void refresh(); }, 60_000);
};

/** The Pro screen opened: if the last check got no answer, ask again (a newer answer still wins, 41b/43fd). */
export function checkIfUnsure(): Promise<void> {
  return unsure ? refresh() : Promise.resolve();
}

export async function refresh() {
  const seen = ++changes;
  // A question that gets no answer is taken back, so it never overtakes an older question that did get one (a Restore's
  // confirmed "not owned" is not thrown away because a foreground check found no signal).
  const unasked = () => { if (changes === seen) changes--; };
  if (unsaved && latest) void save(latest);
  if (!(await connect())) {
    unasked();
    unsure = true;
    if (state.status === 'checking') set({ status: 'free' });
    if (!iap || nativeBroken) {
      // Only this phone's view changes: the remembered purchase stays in the keychain for a proper build.
      if (state.status === 'owned') { changes++; set({ status: 'free' }); }
      set({ error: STORE_MISSING });
    }
    else {
      if (keychainFailed && state.status !== 'owned') set({ error: CHECK_FAILED });
      // Rule 40z: the store was out of reach (no signal); ask again in a minute while the app stays open.
      retrySoon();
    }
    return;
  }
  const yes = await owns();
  if (yes === null) {
    unasked();
    unsure = true;
    retrySoon();
    // No answer (or none in time, 43fc): access stays as it is, but the wait for a first answer ends.
    if (state.status === 'checking') set({ status: 'free', error: keychainFailed ? CHECK_FAILED : state.error });
    return;
  }
  // Rule 41b: an answer to an older question never overrules a newer one, a "yes" no more than a "no".
  if (seen !== changes) return;
  unsure = false;
  if (yes) return grant();
  // Ask to Buy declined (or left to lapse): Apple answered "not owned", so the wait is over and Buy works again.
  if (yes === false && state.status === 'waiting') return set({ status: 'free', error: null });
  if (yes === false && state.status === 'owned') {
    // A refund or revoked family share removes it from the list: only then do we lock again.
    revoke();
  } else if (state.status === 'checking') set({ status: 'free' });
  // Rule 43ch: a definite "not owned" settles the "couldn't check" message it was about; other messages stay.
  if (yes === false && state.error === CHECK_FAILED) set({ error: null });
}

// One shared connection attempt: buy, restore and the price all wait for it. A failed attempt can be retried.
let connecting: Promise<boolean> | null = null;
let listening = false;

/** Registers the store listeners once. False when the store module refused them (its native half is missing). */
function listen(kit: typeof IAP): boolean {
  if (listening) return true;
  // Rule 42w: if the second listener fails after the first took, the first is taken back, so each retry starts clean
  // instead of adding another purchase listener (one purchase would then be handled twice).
  let bought: { remove(): void } | undefined;
  try {
    bought = kit.purchaseUpdatedListener(async p => {
      if (p.productId !== SKU) return;
      if (p.purchaseState === 'pending') return waiting();
      if (!live(p)) return void refresh(); // a revoked purchase reported: ask Apple, never unlock from it
      grant();
      try {
        await kit.finishTransaction({ purchase: p, isConsumable: false });
      } catch {}
    });
    kit.purchaseErrorListener(e => {
      if (isPending(e.code)) return waiting();
      set({ busy: false, error: e.code === kit.ErrorCode.UserCancelled ? null : e.message || NO_STORE });
    });
  } catch {
    try {
      bought?.remove();
    } catch {}
    nativeBroken = true;
    return false;
  }
  listening = true;
  // Rule 40z: a purchase approved, refunded or restored elsewhere shows when the app comes back to the front.
  // The price is fetched again too (rule 43bj): one changed in App Store Connect shows without a restart.
  AppState.addEventListener('change', s => {
    if (s === 'active') { void refresh(); void loadPrice(); restoreBackOnScreen(); }
  });
  return true;
}

function connect(): Promise<boolean> {
  const kit = iap;
  if (!kit) return Promise.resolve(false);
  if (!connecting) {
    const attempt = (async () => {
      try {
        // A store that refuses its listeners counts as no store (never a connection that stays broken for good).
        return listen(kit) && (await soon(kit.initConnection(), false)) !== false;
      } catch {
        return false;
      }
    })();
    connecting = attempt;
    // A failed connection is not remembered: the next tap tries again. Forgotten only once it is stored, since a
    // failure with nothing to wait for finishes before the line above runs.
    void attempt.then(ok => {
      if (!ok && connecting === attempt) connecting = null;
    });
  }
  return connecting;
}

let startedOnce = false;
export async function startPro() {
  if (startedOnce) return;
  startedOnce = true;
  const seen = changes;
  // The remembered answer only fills the gap before the first check; anything newer wins.
  const cached = await recall(CACHE_KEY);
  keychainFailed = cached === undefined;
  // Rule 42a: a copy of the app built without the App Store part never unlocks, not even from a remembered purchase.
  if (cached === '1' && seen === changes && iap) set({ status: 'owned' });
  await refresh();
  await loadPrice();
}

/**
 * Fetches the price from the App Store every time it is asked (opening the Pro screen, coming back to the app), so a
 * price changed in App Store Connect never stays stale on screen (rule 43bj). A failed fetch keeps the last price shown.
 * Overlapping calls share one fetch.
 */
let pricing: Promise<void> | null = null;
export function loadPrice(): Promise<void> {
  if (!pricing) pricing = fetchPrice().finally(() => (pricing = null));
  return pricing;
}

async function fetchPrice() {
  if (!state.price) set({ product: 'loading' });
  const failed = () => set({ product: state.price ? 'ready' : 'failed' });
  if (!(await connect()) || !iap) return failed();
  try {
    const found = ((await soon(iap.fetchProducts({ skus: [SKU], type: 'in-app' }), null)) ?? []) as { id: string; displayPrice: string }[];
    const p = found.find(f => f.id === SKU);
    if (p) set({ price: p.displayPrice, product: 'ready' });
    else failed();
  } catch {
    failed();
  }
}

export async function buy() {
  if (state.busy) return;
  set({ busy: true, error: null });
  if (!(await connect()) || !iap) {
    set({ busy: false, error: iap && !nativeBroken ? NO_STORE : STORE_MISSING });
    return;
  }
  try {
    await iap.requestPurchase({ request: { apple: { sku: SKU } }, type: 'in-app' });
  } catch (e) {
    // Usually also reported by purchaseErrorListener; handled here too so a failure is never silent.
    const err = e as { code?: string; message?: string };
    if (isPending(err?.code)) return waiting();
    if (state.status !== 'owned') {
      set({ busy: false, error: err?.code === iap.ErrorCode.UserCancelled ? null : err?.message || NO_STORE });
    }
  }
}

/** Restore: asks Apple to sync this account's purchases, then checks again. */
let restoring: Promise<RestoreResult> | null = null;
// Apple's sign-in sheet inside a Restore has no time limit (the person is answering it). But a Restore still running
// this long with the app on screen (counted from the tap, or from the app coming back to the front after the sheet)
// is stuck: the lookup after the sign-in never answered. It is dropped, the buttons work again, and a new tap makes a
// fresh call. Anything the dropped one answers later is ignored.
export const RESTORE_MS = 60_000;
let restoreRun = 0;
let restoreClock = 0;
let restoreTimer: ReturnType<typeof setTimeout> | null = null;
let dropRestore: (() => void) | null = null;
function armRestoreTimer() {
  if (restoreTimer) clearTimeout(restoreTimer);
  restoreClock = Date.now();
  restoreTimer = setTimeout(giveUpStuckRestore, RESTORE_MS);
  (restoreTimer as { unref?: () => void }).unref?.();
}
function restoreBackOnScreen() {
  if (restoring) armRestoreTimer();
}
function giveUpStuckRestore() {
  restoreTimer = null;
  // Off screen (Apple's sheet is up, or the app is in the background): the next return to the front starts the clock again.
  if (!restoring || AppState.currentState !== 'active' || Date.now() - restoreClock < RESTORE_MS) return;
  restoreRun++;
  restoring = null;
  dropRestore?.();
  dropRestore = null;
  set({ busy: false });
}

export function restore(): Promise<RestoreResult> {
  // A second tap while the first is still asking Apple gets the same answer, never a false "none found".
  if (restoring) return restoring;
  const run = ++restoreRun;
  const wasPro = isPro();
  const dropped = new Promise<RestoreResult>(res => { dropRestore = () => res(found(wasPro)); });
  const p = Promise.race([doRestore(() => run !== restoreRun, wasPro), dropped]).finally(() => {
    if (restoreRun !== run) return;
    if (restoreTimer) clearTimeout(restoreTimer);
    restoreTimer = null;
    restoring = null;
    dropRestore = null;
  });
  restoring = p;
  armRestoreTimer();
  return p;
}

/** No answer from Apple: "found" only if Pro came on during this Restore (a purchase landed meanwhile). Pro that was
 * already on proves nothing about this Apple account, so it is "couldn't check". */
function found(wasPro: boolean): RestoreResult {
  return isPro() && !wasPro ? 'restored' : 'failed';
}

async function doRestore(dropped: () => boolean, wasPro: boolean): Promise<RestoreResult> {
  set({ busy: true, error: null });
  try {
    let seen = ++changes;
    if (!(await connect()) || !iap) {
      if (!iap || nativeBroken) set({ error: STORE_MISSING });
      return 'failed';
    }
    let synced = true;
    try {
      await iap.restorePurchases();
    } catch {
      synced = false;
    }
    if (dropped()) return 'failed'; // given up on while it waited: a newer Restore or check decides
    let yes = await owns();
    // Dropped while the lookup waited: it must not ask again either, since each new question would overrule a newer
    // check's answer (a paying user's "owned" thrown away).
    if (dropped()) return 'failed';
    // Rule 41b, as refresh: a newer check or purchase started while this one waited, so this answer may be stale (an
    // "owned" from before a refund). Ask Apple again; only an answer nothing has overtaken changes access or the message.
    // A re-ask that gets no answer leaves access as it is and asks again soon: the earlier answer was overtaken (a
    // purchase, an Ask to Buy wait or a newer check's "owned" may have landed meanwhile), so it never decides alone.
    for (let i = 0; i < 2 && seen !== changes; i++) {
      if (dropped()) return 'failed';
      seen = ++changes;
      const again = await owns();
      yes = again;
    }
    if (dropped()) return 'failed';
    if (yes === null) retrySoon(); // no answer in time: asked again in a minute, so a paid user is not left locked
    if (seen !== changes) return found(wasPro);
    if (yes) {
      grant();
      return 'restored';
    }
    if (yes === false && synced) {
      // Apple answered "not owned": Pro goes (a refund), and a declined Ask to Buy wait ends. The message and the
      // access always agree: "none found" never keeps Pro switched on.
      if (state.status === 'owned') revoke();
      else if (state.status === 'waiting') set({ status: 'free', error: null });
      return 'none';
    }
    return found(wasPro);
  } finally {
    if (!dropped()) set({ busy: false });
  }
}

export function clearError() {
  set({ error: null });
}
