// Cratebox Pro on the phone: one non-consumable purchase through Apple's own sheet (StoreKit 2). No account, no server.
// Assembled from Plainbill's unlock.native.ts (rules 40a-40d, 41b, 42w, 40z) with Dimroom's "store missing" message.
// The phone remembers the purchase in the keychain so Pro works offline from the first frame; StoreKit is the truth.
import type * as IAP from 'expo-iap';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { BUY_FAILED, CHECK_FAILED, NO_STORE, type ProState, type RestoreResult, SKU, STORE_MISSING, WAITING } from './pro-common';
import { recall, recallMissedACopy, remember } from './secret';
import { purchaseWords } from './error-words';

export { FREE_FOREVER, NEEDS_PRO, PRO_FEATURES, type ProState, type RestoreResult, SKU } from './pro-common';

let iap: typeof IAP | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  iap = require('expo-iap');
} catch {}

const CACHE_KEY = 'pro';
let state: ProState = { status: 'checking', price: null, product: 'loading', busy: false, error: null, saveWarning: false };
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

type SavedAnswer = { value: '1' | '0'; durable: boolean; complete: boolean };
let latest: SavedAnswer | undefined;
// A copy on this phone says, or might say (unreadable), "bought": only then does an unsaved "not bought" matter. For
// someone who never bought, no copy at all already reads the same.
let hadCopy = false;
const mattersIfUnsaved = (a: SavedAnswer) => a.value === '1' || hadCopy;
let saving: Promise<void> = Promise.resolve();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function watchSave() {
  if (saveTimer !== undefined || state.saveWarning) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    if (latest && !latest.complete && mattersIfUnsaved(latest)) set({ saveWarning: true });
  }, 3000);
  (saveTimer as { unref?: () => void }).unref?.();
}

function save(answer: SavedAnswer) {
  if (!answer.complete) watchSave();
  saving = saving.then(async () => {
    if (answer !== latest || answer.complete) return;
    const result = await remember(CACHE_KEY, answer.value);
    answer.durable ||= result !== 'none';
    answer.complete = result === 'both';
    if (answer !== latest) return;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = undefined;
    set({ saveWarning: !answer.complete && mattersIfUnsaved(answer) });
  });
  return saving;
}

/** Tests only: waits for the saves in flight. */
export const _saved = () => saving;
export const retryProSave = () => latest ? save(latest) : Promise.resolve();

type Purchase = IAP.Purchase;
const superseded = (id: number, purchases: readonly Purchase[]) => !purchases.length && [...asking].some(q => q > id);
// The launch read of the saved copies is still out; heldBack: the answer that was shown but not saved because of it.
let launchReadOut = false;
let heldBack = 0;
function applyAnswer(id: number, purchases: readonly Purchase[]) {
  // Codex 1.0.1 read (APP-CHECKLIST 43gm, 41b): a "not bought" from an older question never counts while a newer one is
  // still asking (as in 1.0): if that one then gets no answer, the remembered purchase stands and is asked about again.
  // A newer question that already ended with no answer does not hold it back.
  if (superseded(id, purchases)) return Promise.resolve();
  answered = id;
  unsure = false;
  const value = purchases.length ? '1' : '0';
  // 43gm: "not bought" is shown but never saved while a saved copy could not be read at launch: it may hold the purchase,
  // and a stamped "0" would outrank it at every later offline launch. It is saved at the first check after it reads.
  // The same while that launch read is still out (a Restore tapped straight after opening; Codex re-read).
  const holdBack = value === '0' && (unreadAtLaunch || launchReadOut);
  heldBack = holdBack ? id : 0;
  const answer: SavedAnswer = latest?.value === value ? latest : { value, durable: false, complete: false };
  if (!holdBack) latest = answer;
  hadCopy ||= value === '1';
  keychainFailed = false; // the App Store has answered: what the keychain held no longer decides anything
  const saved = holdBack ? Promise.resolve() : save(answer);
  if (purchases.length) set({ status: 'owned', busy: false, error: null });
  else if (state.status !== 'free' || state.error === CHECK_FAILED)
    set({ status: 'free', error: state.error === CHECK_FAILED || state.error === WAITING ? null : state.error });
  return saved.then(async () => {
    const kit = iap;
    if (!kit || latest !== answer || !answer.durable) return;
    for (const purchase of purchases) {
      try { await kit.finishTransaction({ purchase, isConsumable: false }); } catch { /* Apple can hand it over again */ }
      if (latest !== answer) break;
    }
  });
}

// A purchase Apple has taken back (refund, revoked family share) can still be listed or reported, carrying the date it
// was revoked: it never counts as owned.
const live = (p: object) => !(p as { revocationDateIOS?: number | null }).revocationDateIOS;

/** Ask to Buy: the request is with the family organiser. Nothing unlocks until Apple reports the purchase itself. */
function waiting() {
  if (state.status === 'owned') return;
  // A newer fact than any check still in flight: an older "not owned" must not clear the wait and re-enable Buy (43fd).
  answered = ++question;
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

/** StoreKit's active purchases, or null when it could not answer. */
async function owns(): Promise<Purchase[] | null> {
  if (!iap) return null;
  try {
    const listed = await soon(iap.getAvailablePurchases({ onlyIncludeActiveItemsIOS: true }), null);
    return listed?.filter(p => p.productId === SKU && p.purchaseState !== 'pending' && live(p)) ?? null;
  } catch {
    return null;
  }
}

let question = 0;
let answered = 0;
const asking = new Set<number>(); // questions still waiting on the App Store
async function ownsFor(id: number): Promise<Purchase[] | null> {
  asking.add(id);
  try { return await owns(); } finally { asking.delete(id); }
}
let purchaseOpenedAt: number | undefined;
// Rule 40b: the keychain could not be read at launch, so "nothing remembered" is not known to be true.
let keychainFailed = false;
// Rule 42a: the store module loaded but its native half refused the first call (the listeners). That is a build without
// the App Store part, so it never unlocks, not even from a remembered purchase. A store that is merely offline is not this.
let nativeBroken = false;
// A saved copy of the purchase could not be read at launch (43gm).
let unreadAtLaunch = false;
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
  const id = ++question;
  if (latest && !latest.complete) void save(latest);
  asking.add(id);
  let purchases: Purchase[] | null;
  try {
    const connected = await connect();
    purchases = connected ? await owns() : null;
  } finally { asking.delete(id); }
  if (id < answered) return;
  if (purchases !== null) {
    void applyAnswer(id, purchases);
    return;
  }
  unsure = true;
  if (!iap || nativeBroken) {
    set({ status: 'free', error: STORE_MISSING });
    return;
  }
  retrySoon();
  if (state.status === 'checking' || (keychainFailed && state.status !== 'owned')) {
    set({ status: state.status === 'checking' ? 'free' : state.status,
      error: keychainFailed ? CHECK_FAILED : state.error });
  }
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
      const openedAt = purchaseOpenedAt;
      purchaseOpenedAt = undefined;
      const id = ++question;
      if (openedAt !== undefined && openedAt < answered && state.status === 'free') {
        const checked = await ownsFor(id);
        if (id < answered) { set({ busy: false }); return; }
        if (checked !== null) {
          set({ busy: false });
          await applyAnswer(id, checked);
          return;
        }
      }
      await applyAnswer(id, [p]);
    });
    kit.purchaseErrorListener(e => {
      if (isPending(e.code)) return waiting();
      purchaseOpenedAt = undefined;
      set({ busy: false, error: e.code === kit.ErrorCode.UserCancelled ? null : purchaseWords(e, NO_STORE, BUY_FAILED) });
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
  const seen = answered;
  // The remembered answer only fills the gap before the first check; anything newer wins.
  launchReadOut = true;
  const cached = await recall(CACHE_KEY);
  launchReadOut = false;
  unreadAtLaunch = recallMissedACopy();
  keychainFailed = cached === undefined;
  hadCopy ||= cached === undefined || cached === '1';
  // Rule 42a: a copy of the app built without the App Store part never unlocks, not even from a remembered purchase.
  // A "not bought" held back while this read was out does not outrank the purchase it found: the check below asks again,
  // and a store that cannot be asked keeps the payer unlocked (43gm).
  if (cached === '1' && (seen === answered || heldBack === answered) && iap) set({ status: 'owned' });
  await refresh();
  await loadPrice();
}

// Every opening and foreground gets a fresh storefront price. Only its newest request may update the screen.
let priceRequest = 0;
export async function loadPrice() {
  const request = ++priceRequest;
  set({ price: null, product: 'loading' });
  let price: string | null = null;
  try {
    if (await connect() && iap) {
      const found = await soon(iap.fetchProducts({ skus: [SKU], type: 'in-app' }), null);
      price = found?.find(p => p.id === SKU)?.displayPrice || null;
    }
  } catch { /* a failed fetch keeps the price unavailable */ }
  if (request === priceRequest) set({ price, product: price ? 'ready' : 'failed' });
}

export async function buy() {
  if (state.busy || state.status === 'waiting' || isPro()) return;
  if (state.product === 'failed') return loadPrice();
  if (state.product !== 'ready') return;
  const price = priceRequest;
  set({ busy: true, error: null });
  if (!(await connect()) || !iap) {
    set({ busy: false, error: iap && !nativeBroken ? NO_STORE : STORE_MISSING });
    return;
  }
  if (price !== priceRequest || isPro()) {
    set({ busy: false });
    return;
  }
  try {
    purchaseOpenedAt = answered;
    await iap.requestPurchase({ request: { apple: { sku: SKU } }, type: 'in-app' });
  } catch (e) {
    // Usually also reported by purchaseErrorListener; handled here too so a failure is never silent.
    const err = e as { code?: string; message?: string };
    if (isPending(err?.code)) return waiting();
    purchaseOpenedAt = undefined;
    if (state.status !== 'owned') {
      set({ busy: false, error: err?.code === iap.ErrorCode.UserCancelled ? null : purchaseWords(err, NO_STORE, BUY_FAILED) });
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
  // Registered before the sync, so an older check's "not bought" cannot land while Apple is still syncing (41b, 43gm).
  const first = ++question;
  asking.add(first);
  try {
    let id = first;
    if (!(await connect()) || !iap) {
      if (!dropped() && (!iap || nativeBroken)) set({ error: STORE_MISSING });
      return 'failed';
    }
    let synced = true;
    try {
      await iap.restorePurchases();
    } catch {
      synced = false;
    }
    if (dropped()) return 'failed';
    let purchases = await ownsFor(id);
    // A definite answer or purchase overtook this prompt. Recheck before applying its result.
    if (!dropped() && id < answered) {
      id = ++question;
      purchases = await ownsFor(id);
    }
    if (dropped() || id < answered) return found(wasPro);
    if (purchases === null) {
      retrySoon();
      return found(wasPro);
    }
    if (!synced && !purchases.length) return found(wasPro);
    // A newer check is still asking: this "not bought" decides nothing, so it is not reported as "none found" either.
    if (superseded(id, purchases)) return found(wasPro);
    void applyAnswer(id, purchases);
    return purchases.length ? 'restored' : 'none';
  } finally {
    asking.delete(first);
    if (!dropped()) set({ busy: false });
  }
}

export function clearError() {
  set({ error: null });
}
