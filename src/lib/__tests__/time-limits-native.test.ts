// APP-CHECKLIST 43fc: every keychain, file and App Store call that waits has its own time limit, and an answer that
// comes after the limit is dropped, never applied. Each test stalls one call and lets its answer arrive late.
const SKU_ = 'cratebox.pro';
type Hold<T> = { promise: Promise<T>; release: (v: T) => void };
function hold<T>(): Hold<T> {
  let release!: (v: T) => void;
  const promise = new Promise<T>(r => { release = r; });
  return { promise, release };
}
const mockFiles = new Map<string, string>();
const mockKeychain = { value: null as string | null, readHold: null as null | Hold<string | null>, writeHold: null as null | Promise<void> };
const mockFileHold = { write: null as null | Promise<void> };
const mockIap = {
  ErrorCode: { DeferredPayment: 'deferred', Pending: 'pending', UserCancelled: 'cancelled' },
  initConnection: jest.fn(async () => true),
  getAvailablePurchases: jest.fn(async (): Promise<unknown[]> => []),
  finishTransaction: jest.fn(async () => undefined),
  purchaseUpdatedListener: jest.fn(() => ({ remove() {} })),
  purchaseErrorListener: jest.fn(() => ({ remove() {} })),
  fetchProducts: jest.fn(async (): Promise<unknown[]> => []),
  restorePurchases: jest.fn(async () => undefined),
  requestPurchase: jest.fn(async () => undefined),
};
jest.mock('expo-iap', () => mockIap);
const mockAppState = { addEventListener: jest.fn(), currentState: 'active' as string };
jest.mock('react-native', () => ({ AppState: mockAppState }));
// The app coming back to the front (the listener the module registered last).
const backOnScreen = () => {
  mockAppState.currentState = 'active';
  const calls = mockAppState.addEventListener.mock.calls as unknown as [string, (s: string) => void][];
  calls[calls.length - 1][1]('active');
};
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => {
    const h = mockKeychain.readHold;
    mockKeychain.readHold = null;
    return h ? h.promise : mockKeychain.value;
  },
  setItemAsync: async (_k: string, v: string) => {
    const h = mockKeychain.writeHold;
    mockKeychain.writeHold = null;
    if (h) await h;
    mockKeychain.value = v;
  },
}));
jest.mock('expo-file-system', () => {
  class File {
    path: string;
    constructor(dir: { path: string } | string, name?: string) { this.path = typeof dir === 'string' ? dir : `${dir.path}/${name}`; }
    get name() { return this.path.split('/').pop()!; }
    get exists() { return mockFiles.has(this.path); }
    create() { mockFiles.set(this.path, ''); }
    delete() { mockFiles.delete(this.path); }
    async write(s: string) {
      const h = mockFileHold.write;
      mockFileHold.write = null;
      if (h) await h;
      mockFiles.set(this.path, s);
    }
    async text() { return mockFiles.get(this.path) ?? ''; }
    async move(to: File) { mockFiles.set(to.path, mockFiles.get(this.path)!); mockFiles.delete(this.path); this.path = to.path; }
  }
  class Directory { path = 'support'; exists = true; create() {} list() { return [...mockFiles.keys()].map(p => new File(p)); } }
  return { File, Directory };
});
jest.mock('../paths.native', () => {
  const { Directory } = jest.requireMock('expo-file-system');
  return { support: () => new Directory() };
});

type Pro = typeof import('../pro.native');
const load = (): Pro => { let m!: Pro; jest.isolateModules(() => { m = require('../pro.native'); }); return m; }; // eslint-disable-line @typescript-eslint/no-require-imports -- a fresh copy per launch
const owned = [{ productId: SKU_, purchaseState: 'purchased' }];
const COPY = 'support/.pro.saved';
const diskValue = () => [...mockFiles].filter(([k]) => !k.endsWith('.tmp')).map(([, value]) => value);
const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers();
  mockFiles.clear();
  mockKeychain.value = null;
  mockKeychain.readHold = null;
  mockKeychain.writeHold = null;
  mockFileHold.write = null;
  mockAppState.currentState = 'active';
  mockIap.restorePurchases.mockImplementation(async () => undefined);
  for (const f of Object.values(mockIap)) if (typeof f === 'function') (f as jest.Mock).mockClear();
  mockIap.initConnection.mockImplementation(async () => true);
  mockIap.getAvailablePurchases.mockImplementation(async () => []);
  mockIap.fetchProducts.mockImplementation(async () => []);
});
afterEach(() => jest.useRealTimers());

test('a keychain read that never answers does not hold the launch check, and its late answer is dropped', async () => {
  mockFiles.set(COPY, '1@5'); // bought, remembered in the file copy
  const h = hold<string | null>();
  mockKeychain.readHold = h;
  mockIap.initConnection.mockImplementation(async () => false); // no signal
  const p = load();
  let done = false;
  void p.startPro().then(() => { done = true; });
  await wait(5000);
  expect(done).toBe(false);
  await wait(17_000); // past the keychain limit, then past the App Store's
  expect(done).toBe(true);
  expect(p.isPro()).toBe(true); // the file copy filled the gap
  h.release('0@9'); // the stalled read finally answers with a newer "not owned"
  await wait(100);
  expect(p.isPro()).toBe(true); // too late: never applied
});

test('a keychain write that never answers does not hold the next save, and never stays on top when it lands late', async () => {
  const slow = hold<void>();
  mockKeychain.writeHold = slow.promise; // the purchase's keychain write stalls
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const p = load();
  await p.startPro();
  expect(p.isPro()).toBe(true);
  mockIap.getAvailablePurchases.mockImplementation(async () => []);
  await p.refresh(); // refunded
  expect(p.isPro()).toBe(false);
  await wait(7000); // the stalled write runs out; the refund's save goes ahead
  expect(mockKeychain.value ?? '').toMatch(/^0@/);
  expect(diskValue()).toEqual([expect.stringMatching(/^0@/)]);
  slow.release(); // the old "bought" write lands now
  await wait(100);
  expect(mockKeychain.value ?? '').toMatch(/^0@/); // the newest answer was written again after it
});

test('a file write that runs out of time never moves over a newer copy', async () => {
  const slow = hold<void>();
  mockFileHold.write = slow.promise;
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const p = load();
  await p.startPro();
  mockIap.getAvailablePurchases.mockImplementation(async () => []);
  await p.refresh();
  await wait(7000);
  expect(diskValue()).toEqual([expect.stringMatching(/^0@/)]);
  slow.release();
  await wait(100);
  expect(diskValue()).toEqual([expect.stringMatching(/^0@/)]);
  expect([...mockFiles.keys()].filter(k => k.endsWith('.tmp'))).toEqual([]);
});

test('43dr and 43dv: a suspended Pro write warns from the first unsaved change; the queued refund clears it', async () => {
  const slow = hold<void>();
  mockKeychain.writeHold = slow.promise;
  mockFileHold.write = slow.promise;
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const p = load();
  await p.startPro();
  await wait(2500);
  expect(p._state().saveWarning).toBe(false);
  mockIap.getAvailablePurchases.mockImplementation(async () => []);
  await p.refresh();
  await wait(600);
  expect(p._state().saveWarning).toBe(true);
  slow.release();
  await wait(100);
  expect(p._state().saveWarning).toBe(false);
  expect(p.isPro()).toBe(false);
});

test('an App Store check that never answers leaves "checking" after the limit, and its late "owned" is dropped', async () => {
  const h = hold<unknown[]>();
  mockIap.getAvailablePurchases.mockImplementation(() => h.promise);
  const p = load();
  let done = false;
  void p.startPro().then(() => { done = true; });
  await wait(16_000);
  expect(done).toBe(true);
  expect(p._state().status).toBe('free');
  h.release(owned);
  await wait(100);
  expect(p.isPro()).toBe(false); // the next check (every foreground) asks again
});

test('a stalled store connection never enables Buy and the price becomes unavailable', async () => {
  mockIap.initConnection.mockImplementation(() => new Promise<boolean>(() => {}));
  const p = load();
  const price = p.loadPrice();
  await p.buy();
  expect(p._state()).toMatchObject({ busy: false, product: 'loading' });
  await wait(16_000);
  await price;
  expect(p._state()).toMatchObject({ busy: false, product: 'failed' });
  expect(mockIap.requestPurchase).not.toHaveBeenCalled();
});

test('a price fetch that never answers shows the price as unavailable after the limit', async () => {
  mockIap.fetchProducts.mockImplementation(() => new Promise<unknown[]>(() => {}));
  const p = load();
  const l = p.loadPrice();
  await wait(16_000);
  await l;
  expect(p._state().product).toBe('failed');
});

test('43bj: returning to the foreground fetches a new price and removes the old one while it waits', async () => {
  mockIap.fetchProducts.mockResolvedValueOnce([{ id: SKU_, displayPrice: '4.99' }]);
  const p = load();
  await p.startPro();
  const pending = hold<unknown[]>();
  mockIap.fetchProducts.mockReturnValueOnce(pending.promise);
  backOnScreen();
  expect(p._state()).toMatchObject({ price: null, product: 'loading' });
  pending.release([{ id: SKU_, displayPrice: '6.99' }]);
  await wait(10);
  expect(p._state()).toMatchObject({ price: '6.99', product: 'ready' });
});

describe('Codex read 2026-11-28', () => {
  // (3) No remembered copy, and Apple's "owned" comes just after the limit: Pro is asked for again, never left off.
  test('a check that got no answer in time is asked again when the Pro screen opens', async () => {
    const late = hold<unknown[]>();
    mockIap.getAvailablePurchases.mockImplementationOnce(() => late.promise);
    mockIap.getAvailablePurchases.mockImplementation(async () => owned);
    const p = load();
    const s = p.startPro();
    await wait(16_000);
    await s;
    late.release(owned); // just too late: dropped
    await wait(100);
    expect(p.isPro()).toBe(false);
    await p.checkIfUnsure(); // the Pro screen opens
    expect(p.isPro()).toBe(true);
  });

  test('...and a minute later even if the Pro screen is never opened', async () => {
    mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise<unknown[]>(() => {}));
    mockIap.getAvailablePurchases.mockImplementation(async () => owned);
    const p = load();
    const s = p.startPro();
    await wait(16_000);
    await s;
    expect(p.isPro()).toBe(false);
    await wait(61_000);
    expect(p.isPro()).toBe(true);
  });

  test('a check that did get an answer is not asked again by the Pro screen', async () => {
    const p = load();
    await p.startPro();
    const asked = mockIap.getAvailablePurchases.mock.calls.length;
    await p.checkIfUnsure();
    expect(mockIap.getAvailablePurchases.mock.calls.length).toBe(asked);
  });

  // (1) The lookup inside restorePurchases() never answers after the sign-in: the buttons work again, and a new
  // Restore is a fresh call whose answer the old one cannot undo.
  test('a Restore stuck after the sign-in frees the buttons, and a second Restore is a fresh call', async () => {
    const p = load();
    await p.startPro();
    const stuck = hold<undefined>();
    mockIap.restorePurchases.mockImplementationOnce(() => stuck.promise);
    const first = p.restore();
    expect(p.restore()).toBe(first); // a second tap meanwhile shares it
    expect(p._state().busy).toBe(true);
    await wait(61_000);
    expect(p._state().busy).toBe(false);
    expect(await first).toBe('failed');
    mockIap.getAvailablePurchases.mockImplementation(async () => owned);
    const second = p.restore();
    expect(second).not.toBe(first);
    expect(await second).toBe('restored');
    expect(mockIap.restorePurchases).toHaveBeenCalledTimes(2);
    mockIap.getAvailablePurchases.mockImplementation(async () => []);
    stuck.release(undefined); // the first call answers at last, now saying "not owned"
    await wait(100);
    expect(p.isPro()).toBe(true);
    expect(p._state().busy).toBe(false);
  });

  test("Apple's sign-in sheet has no time limit: the clock starts again when the app is back on screen", async () => {
    const p = load();
    await p.startPro();
    const signIn = hold<undefined>();
    mockIap.restorePurchases.mockImplementationOnce(() => signIn.promise);
    const r = p.restore();
    mockAppState.currentState = 'inactive'; // the sheet is up
    await wait(90_000); // a slow sign-in
    expect(p._state().busy).toBe(true);
    backOnScreen();
    await wait(1000);
    expect(p._state().busy).toBe(true); // not dropped the moment the person comes back
    mockIap.getAvailablePurchases.mockImplementation(async () => owned); // signed in to the account that bought it
    signIn.release(undefined);
    expect(await r).toBe('restored');
    expect(p.isPro()).toBe(true);
  });
});

// Codex re-read 2026-11-28 (run 20261128-054744): two races left after the Restore and re-check fixes.
test('a dropped Restore whose lookup answers late never throws away a newer check\'s "owned"', async () => {
  const p = load();
  await p.startPro(); // free
  const signIn = hold<void>();
  const restoreLookup = hold<unknown[]>();
  mockIap.restorePurchases.mockImplementation(() => signIn.promise.then(() => undefined));
  mockIap.getAvailablePurchases.mockImplementation(() => restoreLookup.promise);
  const r = p.restore();
  await wait(50_000);
  signIn.release(); // signed in; the lookup after it stalls
  await wait(11_000); // 61 s on screen: the Restore is dropped while its lookup still waits
  expect(await r).toBe('failed');
  const newer = hold<unknown[]>();
  mockIap.getAvailablePurchases.mockImplementation(() => newer.promise);
  const check = p.refresh(); // the Pro screen asks again
  restoreLookup.release([]); // the dropped Restore's lookup answers now
  await wait(100);
  newer.release(owned); // the newer check: this account owns Pro
  await wait(100);
  await check;
  expect(p.isPro()).toBe(true);
});

test('an older check answering "not owned" never clears an Ask to Buy wait that started after it', async () => {
  const p = load();
  mockIap.fetchProducts.mockResolvedValueOnce([{ id: SKU_, displayPrice: '4.99' }]);
  await p.startPro(); // free
  const older = hold<unknown[]>();
  mockIap.getAvailablePurchases.mockImplementation(() => older.promise);
  const check = p.refresh();
  mockIap.requestPurchase.mockImplementation(async () => { throw Object.assign(new Error('deferred'), { code: 'deferred' }); });
  await p.buy(); // Ask to Buy: the request is with the family organiser
  expect(p._state().status).toBe('waiting');
  older.release([]); // the check from before the purchase request answers "not owned"
  await wait(100);
  await check;
  expect(p._state().status).toBe('waiting');
  expect(p._state().busy).toBe(false);
});

test('Codex 2026-11-28: a Restore given up on while Pro was already on says "couldn\'t check", never "found"', async () => {
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const p = load();
  await p.startPro();
  await wait(100);
  expect(p.isPro()).toBe(true);
  const stuck = hold<undefined>();
  mockIap.restorePurchases.mockImplementationOnce(() => stuck.promise);
  const r = p.restore();
  await wait(61_000);
  expect(await r).toBe('failed');
  expect(p.isPro()).toBe(true);
});

const update = (purchase: object) =>
  (mockIap.purchaseUpdatedListener.mock.calls[0] as unknown as [(p: object) => Promise<void>])[0](purchase);
const storeError = (code: string) =>
  (mockIap.purchaseErrorListener.mock.calls[0] as unknown as [(e: object) => void])[0]({ code });
const paid = { ...owned[0], id: 'purchase' };
async function ready() {
  const p = load();
  mockIap.requestPurchase.mockResolvedValue(undefined);
  mockIap.fetchProducts.mockResolvedValue([{ id: SKU_, displayPrice: '4.99' }]);
  await p.startPro();
  return p;
}

test('43hi: closing the sheet and a failed Restore keep the reason for waiting', async () => {
  const p = await ready();
  storeError('pending');
  const reason = p._state().error;
  expect(reason).toBeTruthy();
  backOnScreen();
  await wait(1);
  p.clearError();
  mockIap.restorePurchases.mockRejectedValueOnce(new Error());
  await p.restore();
  expect(p._state()).toMatchObject({ status: 'waiting', error: reason });
  expect(await p.restore()).toBe('none');
  expect(p._state()).toMatchObject({ status: 'free', error: null });
});

test('43hm: late errors, waits and purchases cannot finish Restore', async () => {
  const p = await ready();
  const sync = hold<undefined>();
  mockIap.restorePurchases.mockReturnValueOnce(sync.promise);
  const restore = p.restore();
  storeError('cancelled');
  expect(p._state().busy).toBe(true);
  storeError('pending');
  expect(p._state().busy).toBe(true);
  await update(paid);
  expect(p._state().busy).toBe(true);
  mockIap.getAvailablePurchases.mockResolvedValue([paid]);
  sync.release(undefined);
  expect(await restore).toBe('restored');
  expect(p._state().busy).toBe(false);
});

test('43hm: a minute in front frees Buy and checks, late failures cannot end the next Buy', async () => {
  const p = await ready();
  const old = hold<undefined>();
  mockIap.requestPurchase.mockReturnValueOnce(old.promise.then(() => { throw new Error(); }));
  const first = p.buy();
  await wait(1);
  mockAppState.currentState = 'inactive';
  await wait(61000);
  expect(p._state().busy).toBe(true);
  backOnScreen();
  await wait(59999);
  expect(p._state().busy).toBe(true);
  mockIap.getAvailablePurchases.mockClear();
  await wait(2);
  expect(p._state().busy).toBe(false);
  expect(mockIap.getAvailablePurchases).toHaveBeenCalled();
  await p.buy();
  old.release(undefined);
  await first;
  storeError('cancelled');
  expect(p._state().busy).toBe(true);
  await update(paid);
  expect(p.isPro()).toBe(true);
});

test('43hu: empty or unavailable history keeps a late purchase until its own refund', async () => {
  const p = await ready();
  await p.buy();
  await p.refresh();
  const history = hold<unknown[]>();
  mockIap.getAvailablePurchases.mockReturnValueOnce(history.promise);
  const notice = update(paid);
  expect(p.isPro()).toBe(true);
  expect(mockIap.getAvailablePurchases).toHaveBeenLastCalledWith({ onlyIncludeActiveItemsIOS: false });
  history.release([]);
  await notice;
  await p.refresh();
  mockIap.getAvailablePurchases.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error());
  await p.refresh();
  mockIap.getAvailablePurchases.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...paid, id: 'old', revocationDateIOS: 1 }]);
  await p.refresh();
  expect(p.isPro()).toBe(true);
  mockIap.getAvailablePurchases.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...paid, revocationDateIOS: 1 }]);
  await p.refresh();
  expect(p.isPro()).toBe(false);
});

test('43hu: synced account change and refund notice end protection', async () => {
  const p = await ready();
  await update(paid);
  mockIap.restorePurchases.mockRejectedValueOnce(new Error());
  await p.restore();
  expect(p.isPro()).toBe(true);
  expect(await p.restore()).toBe('none');
  expect(p.isPro()).toBe(false);
  await update(paid);
  await update({ ...paid, revocationDateIOS: 1 });
  expect(p.isPro()).toBe(false);
});

test('43hm: a Restore taking over from Buy cannot clear a newer Ask to Buy wait', async () => {
  const p = await ready();
  const sheet = hold<undefined>();
  const sync = hold<undefined>();
  mockIap.requestPurchase.mockReturnValueOnce(sheet.promise.then(() => { throw new Error(); }));
  mockIap.restorePurchases.mockReturnValueOnce(sync.promise);
  const buy = p.buy();
  await wait(1);
  const restore = p.restore();
  await wait(1);
  storeError('network');
  sheet.release(undefined);
  await buy;
  expect(p._state()).toMatchObject({ busy: true, error: null });
  await update({ ...paid, purchaseState: 'pending' });
  expect(p._state()).toMatchObject({ busy: true, status: 'waiting' });
  sync.release(undefined);
  await restore;
  expect(p._state()).toMatchObject({ busy: false, status: 'waiting' });
});

test('43hu: a Restore started before the purchase cannot treat it as another account', async () => {
  const p = await ready();
  const sync = hold<undefined>();
  mockIap.restorePurchases.mockReturnValueOnce(sync.promise);
  const restore = p.restore();
  await update(paid);
  sync.release(undefined);
  expect(await restore).toBe('restored');
  expect(p.isPro()).toBe(true);
});

test('43hm: a duplicate listener error after a rejected Buy cannot free a retry', async () => {
  const p = await ready();
  mockIap.requestPurchase.mockRejectedValueOnce({ code: 'cancelled' });
  await p.buy();
  await p.buy();
  storeError('cancelled');
  expect(p._state().busy).toBe(true);
});
