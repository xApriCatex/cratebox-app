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
jest.mock('react-native', () => ({ AppState: { addEventListener: jest.fn() } }));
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
  class Directory { path = 'support'; exists = true; create() {} }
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
const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers();
  mockFiles.clear();
  mockKeychain.value = null;
  mockKeychain.readHold = null;
  mockKeychain.writeHold = null;
  mockFileHold.write = null;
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
  expect(mockFiles.get(COPY) ?? '').toMatch(/^0@/);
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
  expect(mockFiles.get(COPY) ?? '').toMatch(/^0@/);
  slow.release();
  await wait(100);
  expect(mockFiles.get(COPY) ?? '').toMatch(/^0@/);
  expect([...mockFiles.keys()].filter(k => k.endsWith('.tmp'))).toEqual([]);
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

test('a store connection that never answers ends Buy with a message instead of a spinning button', async () => {
  mockIap.initConnection.mockImplementation(() => new Promise<boolean>(() => {}));
  const p = load();
  const b = p.buy();
  expect(p._state().busy).toBe(true);
  await wait(16_000);
  await b;
  expect(p._state().busy).toBe(false);
  expect(p._state().error).toBeTruthy();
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
