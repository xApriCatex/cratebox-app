// QA sweep 2026-11-24: the paid unlock on the phone (C3, C4, H12), with a pretend App Store, keychain and file store.
const SKU_ = 'cratebox.pro';
const mockFiles = new Map<string, string>();
const mockKeychain = { value: null as string | null, refuseWrites: false, refuseReads: false, hold: null as null | Promise<void>, readHold: null as null | Promise<void> };
const mockFileRefuse = { on: false };
const mockMoveRefuse = { on: false };
const mockTextHang = new Set<string>();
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
jest.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: jest.fn() } }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => { if (mockKeychain.readHold) await mockKeychain.readHold; if (mockKeychain.refuseReads) throw new Error('keychain locked'); return mockKeychain.value; },
  setItemAsync: async (_k: string, v: string) => {
    if (mockKeychain.refuseWrites) throw new Error('keychain refused');
    const h = mockKeychain.hold;
    mockKeychain.hold = null;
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
    async write(s: string) { if (mockFileRefuse.on) throw new Error('disk refused'); mockFiles.set(this.path, s); }
    async text() { if (mockTextHang.has(this.path)) return new Promise<string>(() => {}); return mockFiles.get(this.path) ?? ''; }
    async move(to: File, options?: { overwrite?: boolean }) {
      if (options?.overwrite) mockFiles.delete(to.path);
      if (mockMoveRefuse.on) throw new Error('move refused');
      mockFiles.set(to.path, mockFiles.get(this.path)!);
      mockFiles.delete(this.path);
      this.path = to.path;
    }
    get name() { return this.path.split('/').pop()!; }
  }
  class Directory { path = 'support'; exists = true; create() {} list() { return [...mockFiles.keys()].map(p => new File(p)); } }
  return { File, Directory };
});
jest.mock('../paths.native', () => {
  const { Directory } = jest.requireMock('expo-file-system');
  return { support: () => new Directory() };
});
// The offline launch schedules a retry a minute later; the tests end long before it, so it is not kept running (set
// again before each test: every spy is put back after each one, rule 43fj).
const realSetTimeout = global.setTimeout;
beforeEach(() => {
  jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) =>
    ((ms ?? 0) >= 60_000 ? 0 : realSetTimeout(fn, ms))) as unknown as typeof setTimeout);
});

type Pro = typeof import('../pro.native');
const load = (): Pro => { let m!: Pro; jest.isolateModules(() => { m = require('../pro.native'); }); return m; }; // eslint-disable-line @typescript-eslint/no-require-imports -- a fresh copy per launch
const owned = [{ productId: SKU_, purchaseState: 'purchased' }];
const settle = () => new Promise(r => setTimeout(r, 1200)); // the keychain's own retries wait up to ~0.9 s

beforeEach(() => {
  mockFiles.clear();
  mockKeychain.value = null;
  mockKeychain.refuseWrites = false;
  mockKeychain.refuseReads = false;
  mockKeychain.hold = null;
  mockKeychain.readHold = null;
  mockFileRefuse.on = false;
  mockMoveRefuse.on = false;
  mockTextHang.clear();
  for (const f of Object.values(mockIap)) if (typeof f === 'function') (f as jest.Mock).mockClear();
  mockIap.initConnection.mockImplementation(async () => true);
  mockIap.getAvailablePurchases.mockImplementation(async () => []);
  mockIap.fetchProducts.mockImplementation(async () => []);
});

test('C3: a purchase confirmed while the keychain refuses writes still unlocks on the next offline launch', async () => {
  mockKeychain.refuseWrites = true;
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const first = load();
  await first.startPro();
  expect(first.isPro()).toBe(true);
  await settle();
  expect(mockKeychain.value).toBeNull(); // the keychain never took it
  // Next launch: no signal at all.
  mockIap.initConnection.mockImplementation(async () => false);
  const second = load();
  await second.startPro();
  expect(second.isPro()).toBe(true);
});

test('C3: a refund saved to only one copy is not outvoted by the older "bought"', async () => {
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const a = load();
  await a.startPro();
  await settle();
  mockKeychain.refuseWrites = true; // the refund reaches only the file copy
  mockIap.getAvailablePurchases.mockImplementation(async () => []);
  await a.refresh();
  expect(a.isPro()).toBe(false);
  await settle();
  mockIap.initConnection.mockImplementation(async () => false);
  const b = load();
  await b.startPro();
  expect(b.isPro()).toBe(false);
});

test('C4: a Restore that finds no purchase turns Pro off, so message and access agree', async () => {
  mockKeychain.value = '1';
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const p = load();
  await p.startPro();
  expect(p.isPro()).toBe(true);
  mockIap.getAvailablePurchases.mockImplementation(async () => []);
  expect(await p.restore()).toBe('none');
  expect(p.isPro()).toBe(false);
});

test('C4: a slow Restore answer from before a refund never switches Pro back on', async () => {
  const p = load();
  await p.startPro();
  expect(p.isPro()).toBe(false);
  let release!: (v: unknown[]) => void;
  mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise(r => { release = r; })); // Restore's question
  const r = p.restore();
  await new Promise(res => setTimeout(res, 0));
  await p.refresh(); // a newer check: Apple says not owned (refunded)
  release(owned); // the stale "owned" arrives late
  expect(await r).toBe('none');
  expect(p.isPro()).toBe(false);
  await settle();
  expect(mockKeychain.value ?? '').not.toMatch(/^1/);
});

test('43bj: the price is asked for again each time, and a failed fetch clears it', async () => {
  const p = load();
  mockIap.fetchProducts.mockImplementation(async () => [{ id: SKU_, displayPrice: '£4.99' }]);
  await p.loadPrice();
  expect(p._state().price).toBe('£4.99');
  mockIap.fetchProducts.mockImplementation(async () => [{ id: SKU_, displayPrice: '£5.99' }]);
  await p.loadPrice();
  expect(p._state().price).toBe('£5.99');
  mockIap.fetchProducts.mockImplementation(async () => { throw new Error('offline'); });
  await p.loadPrice();
  expect(p._state()).toMatchObject({ price: null, product: 'failed' });
});

test('43bq: opening the paywall hides the old price and ignores an older fetch that answers last', async () => {
  mockIap.fetchProducts.mockResolvedValueOnce([{ id: SKU_, displayPrice: '4.99' }]);
  const p = load();
  await p.loadPrice();
  let release!: (v: unknown[]) => void;
  mockIap.fetchProducts.mockImplementationOnce(() => new Promise(r => { release = r; }));
  const slow = p.loadPrice();
  expect(p._state()).toMatchObject({ price: null, product: 'loading' });
  await Promise.resolve();
  mockIap.fetchProducts.mockResolvedValueOnce([{ id: SKU_, displayPrice: '6.99' }]);
  await p.loadPrice();
  release([{ id: SKU_, displayPrice: '5.99' }]);
  await slow;
  expect(p._state()).toMatchObject({ price: '6.99', product: 'ready' });
});

test('43bu: Buy cannot order without a fresh price and retries a failed fetch', async () => {
  const p = load();
  await p.buy();
  expect(mockIap.requestPurchase).not.toHaveBeenCalled();
  await p.loadPrice();
  mockIap.fetchProducts.mockResolvedValueOnce([{ id: SKU_, displayPrice: '4.99' }]);
  await p.buy();
  expect(mockIap.requestPurchase).not.toHaveBeenCalled();
  expect(p._state().product).toBe('ready');
  await p.buy();
  expect(mockIap.requestPurchase).toHaveBeenCalledTimes(1);
});

test('43bu: an in-flight Buy stops when a price refresh starts before it reaches the store', async () => {
  mockIap.fetchProducts.mockResolvedValue([{ id: SKU_, displayPrice: '4.99' }]);
  const p = load();
  await p.loadPrice();
  const buying = p.buy();
  const refreshPrice = p.loadPrice();
  await Promise.all([buying, refreshPrice]);
  expect(mockIap.requestPurchase).not.toHaveBeenCalled();
  expect(p._state().busy).toBe(false);
});

test('43bq: a purchase event unlocks offline but is left unfinished until a copy is saved', async () => {
  const p = load();
  mockIap.initConnection.mockResolvedValue(false);
  await p.startPro();
  mockKeychain.refuseWrites = true;
  mockFileRefuse.on = true;
  const onBought = (mockIap.purchaseUpdatedListener.mock.calls[0] as unknown as [(x: unknown) => Promise<void>])[0];
  await onBought(owned[0]);
  expect(p.isPro()).toBe(true);
  expect(mockIap.finishTransaction).not.toHaveBeenCalled();
  mockKeychain.refuseWrites = false;
  await onBought(owned[0]);
  expect(mockKeychain.value).toMatch(/^1@/);
  expect(mockIap.finishTransaction).toHaveBeenCalledTimes(1);
});

test('43bq: a purchase found by a lookup is not finished if neither copy can be written', async () => {
  mockKeychain.refuseWrites = true;
  mockFileRefuse.on = true;
  mockIap.getAvailablePurchases.mockResolvedValueOnce(owned);
  const p = load();
  await p.startPro();
  await p._saved();
  expect(p.isPro()).toBe(true);
  expect(mockIap.finishTransaction).not.toHaveBeenCalled();
});

// 43bu as amended by 43gm (Codex 1.0.1 read): a "0" written while the keychain could not be read would outrank a buyer's
// "1" there at every later offline launch. Free is shown; the refund reaches both copies once the keychain reads.
test('43bu/43gm: a confirmed refund is not written over a copy that could not be read, and is once it reads', async () => {
  mockKeychain.value = '1';
  mockKeychain.refuseReads = true;
  const p = load();
  await p.startPro();
  await p._saved();
  expect(p.isPro()).toBe(false);
  expect(mockKeychain.value).toBe('1');
  expect([...mockFiles.values()]).toEqual([]);
  expect(p._state().saveWarning).toBe(false);
  mockKeychain.refuseReads = false;
  const next = load();
  await next.startPro();
  await next._saved();
  await settle();
  expect(mockKeychain.value).toMatch(/^0@/);
  expect([...mockFiles.values()]).toEqual([expect.stringMatching(/^0@/)]);
});

test.each(['write', 'move'])('43dn: a %s failure leaves the only durable unlock readable on the next offline launch', async step => {
  mockFiles.set('support/.pro.saved', '1@123');
  mockKeychain.refuseWrites = true;
  mockFileRefuse.on = step === 'write';
  mockMoveRefuse.on = step === 'move';
  mockIap.getAvailablePurchases.mockResolvedValueOnce(owned);
  const first = load();
  await first.startPro();
  await first._saved();
  expect(mockFiles.get('support/.pro.saved')).toBe('1@123');
  mockIap.initConnection.mockResolvedValue(false);
  const offline = load();
  await offline.startPro();
  expect(offline.isPro()).toBe(true);
});

test('43dt: an empty entitlement copy is unreadable and a failed write leaves it available for recovery', async () => {
  mockFiles.set('support/.pro.saved', '');
  mockIap.initConnection.mockResolvedValue(false);
  const first = load();
  await first.startPro();
  expect(first._state().error).toMatch(/couldn't check/i);
  mockIap.initConnection.mockResolvedValue(true);
  mockMoveRefuse.on = true;
  await first.refresh();
  await first._saved();
  expect(mockFiles.get('support/.pro.saved')).toBe('');
});

test('43di: a newer check that is still waiting cannot discard an older definite answer', async () => {
  const p = load();
  await p.startPro();
  let older!: (v: unknown[]) => void;
  let newer!: (v: unknown[]) => void;
  mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise(r => { older = r; }));
  mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise(r => { newer = r; }));
  const bought = p.refresh();
  const noSignal = p.refresh();
  await Promise.resolve();
  older(owned);
  await bought;
  expect(p.isPro()).toBe(true);
  newer([]);
  await noSignal;
  expect(p.isPro()).toBe(false);
});

test('43dj: failure from an older check cannot mark a newer successful check unsure', async () => {
  const p = load();
  await p.startPro();
  let fail!: (e: Error) => void;
  mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  const older = p.refresh();
  await Promise.resolve();
  await p.refresh();
  fail(new Error('offline'));
  await older;
  const calls = mockIap.getAvailablePurchases.mock.calls.length;
  await p.checkIfUnsure();
  expect(mockIap.getAvailablePurchases).toHaveBeenCalledTimes(calls);
});

test('43hu: a late purchase unlocks immediately and a matching refund in history takes it back', async () => {
  mockIap.fetchProducts.mockResolvedValueOnce([{ id: SKU_, displayPrice: '4.99' }]);
  const p = load();
  await p.startPro();
  await p.buy();
  await p.refresh();
  const onBought = (mockIap.purchaseUpdatedListener.mock.calls[0] as unknown as [(x: unknown) => Promise<void>])[0];
  mockIap.getAvailablePurchases.mockResolvedValueOnce([{ ...owned[0], id: 'old', revocationDateIOS: 1 }]);
  const notice = onBought({ ...owned[0], id: 'old' });
  expect(p.isPro()).toBe(true);
  await notice;
  expect(p.isPro()).toBe(false);
  expect(p._state().busy).toBe(false);
  expect(mockIap.getAvailablePurchases).toHaveBeenLastCalledWith({ onlyIncludeActiveItemsIOS: false });
});

test('41b: a real purchase event still unlocks when its recheck cannot reach the store', async () => {
  mockIap.fetchProducts.mockResolvedValueOnce([{ id: SKU_, displayPrice: '4.99' }]);
  const p = load();
  await p.startPro();
  await p.buy();
  await p.refresh();
  mockIap.getAvailablePurchases.mockRejectedValueOnce(new Error('offline'));
  const onBought = (mockIap.purchaseUpdatedListener.mock.calls[0] as unknown as [(x: unknown) => Promise<void>])[0];
  await onBought(owned[0]);
  expect(p.isPro()).toBe(true);
  expect(mockIap.finishTransaction).toHaveBeenCalledTimes(1);
});

test('43di: seeded orderings of three overlapping answers leave the newest definite answer in effect', async () => {
  let seed = 0x431b;
  for (let run = 0; run < 12; run++) {
    const p = load();
    await p.startPro();
    const releases: ((v: unknown[]) => void)[] = [];
    const failures: ((e: Error) => void)[] = [];
    for (let i = 0; i < 3; i++) {
      mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise((resolve, reject) => {
        releases[i] = resolve; failures[i] = reject;
      }));
    }
    const checks = [p.refresh(), p.refresh(), p.refresh()];
    await Promise.resolve();
    const order = [0, 1, 2];
    for (let i = 2; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = seed % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const i of order) {
      if (i === 2) failures[i](new Error('offline'));
      else releases[i](i === 1 ? owned : []);
      await checks[i];
    }
    expect(p.isPro()).toBe(true);
    await p._saved();
  }
});

describe('QA re-read 2026-11-24: the remembered purchase and late answers', () => {
  test('a slow "bought" write never lands after the refund that followed it', async () => {
    mockFileRefuse.on = true; // only the keychain takes writes
    let release!: () => void;
    mockKeychain.hold = new Promise(r => { release = r; }); // the first keychain write (the purchase) is slow
    mockIap.getAvailablePurchases.mockImplementation(async () => owned);
    const p = load();
    await p.startPro();
    mockIap.getAvailablePurchases.mockImplementation(async () => []);
    await p.refresh(); // refunded
    expect(p.isPro()).toBe(false);
    release();
    await settle();
    await p._saved();
    mockIap.initConnection.mockImplementation(async () => false);
    const next = load();
    await next.startPro();
    expect(next.isPro()).toBe(false);
  });

  test('a purchase that reached only one of the two places is written again until both have it', async () => {
    mockKeychain.refuseWrites = true;
    mockIap.getAvailablePurchases.mockImplementation(async () => owned);
    const p = load();
    await p.startPro();
    await settle();
    expect(mockKeychain.value).toBeNull();
    mockKeychain.refuseWrites = false;
    // Offline at the next check: no fresh answer writes it, so only the retry of the half-saved answer can.
    mockIap.getAvailablePurchases.mockImplementation(async () => { throw new Error('no signal'); });
    await p.refresh();
    await settle();
    expect(mockKeychain.value ?? '').toMatch(/^1@/);
    expect(p.isPro()).toBe(true);
  });

  test('a confirmed "not owned" from Restore is not thrown away by a check that got no answer', async () => {
    mockIap.getAvailablePurchases.mockImplementation(async () => owned);
    const p = load();
    await p.startPro();
    expect(p.isPro()).toBe(true);
    let release!: (v: unknown[]) => void;
    mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise(r => { release = r; })); // Restore asks
    mockIap.getAvailablePurchases.mockImplementation(async () => { throw new Error('no signal'); });
    const r = p.restore();
    await new Promise(res => setTimeout(res, 0));
    await p.refresh(); // the app came back to the front: that check gets no answer
    release([]); // Apple's answer to Restore: not owned (refunded)
    expect(await r).toBe('none');
    expect(p.isPro()).toBe(false);
  });

  test('a purchase reported with a revocation date never unlocks', async () => {
    const p = load();
    await p.startPro();
    const onBought = (mockIap.purchaseUpdatedListener.mock.calls[0] as unknown as [(x: unknown) => Promise<void>])[0];
    await onBought({ productId: SKU_, purchaseState: 'purchased', revocationDateIOS: 1_790_000_000_000 });
    await new Promise(res => setTimeout(res, 0));
    expect(p.isPro()).toBe(false);
  });
});

test('43ch: the could-not-check message goes once the App Store answers "not owned"', async () => {
  mockKeychain.refuseReads = true; // the keychain can't be read, so "nothing remembered" isn't known
  mockIap.initConnection.mockImplementation(async () => false); // and no signal at launch
  const m = load();
  await m.startPro();
  await settle();
  expect(m._state().error).toBeTruthy();
  mockIap.initConnection.mockImplementation(async () => true); // signal back: Apple says "not owned"
  await m.refresh();
  expect(m._state()).toMatchObject({ status: 'free', error: null });
});

test('43bu: a keychain that keeps refusing never piles up copies of the unlock', async () => {
  mockKeychain.refuseWrites = true;
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const p = load();
  await p.startPro();
  for (let i = 0; i < 3; i++) { await p.refresh(); await p._saved(); await settle(); }
  expect([...mockFiles.values()]).toEqual([expect.stringMatching(/^1@/)]);
}, 20_000);

test('43dq: a purchase answer overtaken by a newer check frees the Buy button', async () => {
  mockIap.fetchProducts.mockResolvedValueOnce([{ id: SKU_, displayPrice: '4.99' }]);
  const p = load();
  await p.startPro();
  await p.buy();
  await p.refresh();
  let answer!: (v: unknown[]) => void;
  mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise(r => { answer = r; }));
  const onBought = (mockIap.purchaseUpdatedListener.mock.calls[0] as unknown as [(x: unknown) => Promise<void>])[0];
  const bought = onBought(owned[0]);
  await p.refresh();
  answer([]);
  await bought;
  expect(p._state().busy).toBe(false);
});

test('43be: someone who never bought is not warned about Pro when the keychain refuses', async () => {
  mockKeychain.refuseWrites = true;
  const p = load();
  await p.startPro();
  await p._saved();
  expect(p._state().saveWarning).toBe(false);
});

// The unreadable case of this test moved to 43bu/43gm above: there "not bought" is held back on purpose, so nothing is unsaved.
test.each([['1@5', false]] as const)('43be: a "not bought" that could not be saved over %s is warned about', async (value, unreadable) => {
  mockKeychain.value = value;
  mockKeychain.refuseReads = unreadable;
  mockKeychain.refuseWrites = true;
  const p = load();
  await p.startPro();
  await p._saved();
  expect(p._state().saveWarning).toBe(true);
});

test('43ch: once the App Store has answered, a later check with no signal does not bring the warning back', async () => {
  mockKeychain.refuseReads = true;
  const p = load();
  await p.startPro();
  mockIap.getAvailablePurchases.mockRejectedValueOnce(new Error('offline'));
  await p.refresh();
  expect(p._state().error).toBeNull();
});

test('43dq: a purchase recheck overtaken by a newer "owned" answer never turns Pro off', async () => {
  mockIap.fetchProducts.mockResolvedValueOnce([{ id: SKU_, displayPrice: '4.99' }]);
  const p = load();
  await p.startPro();
  await p.buy();
  await p.refresh();
  let answer!: (v: unknown[]) => void;
  let held = false;
  mockIap.getAvailablePurchases.mockImplementation(() => {
    if (held) return Promise.resolve(owned);
    held = true;
    return new Promise(r => { answer = r; });
  });
  const onBought = (mockIap.purchaseUpdatedListener.mock.calls[0] as unknown as [(x: unknown) => Promise<void>])[0];
  const bought = onBought(owned[0]);
  await p.refresh();
  expect(p.isPro()).toBe(true);
  answer([]);
  await bought;
  expect(p.isPro()).toBe(true);
  expect(p._state().busy).toBe(false);
});

test('C4: a Restore that could not sync and lists nothing leaves a remembered purchase alone', async () => {
  mockKeychain.value = '1@5';
  mockIap.getAvailablePurchases.mockRejectedValueOnce(new Error('offline'));
  const p = load();
  await p.startPro();
  expect(p.isPro()).toBe(true);
  mockIap.restorePurchases.mockRejectedValueOnce(new Error('sign-in cancelled'));
  expect(await p.restore()).toBe('failed');
  expect(p.isPro()).toBe(true);
});

test('43bu: a refund saved while the clock is behind an older copy still wins on the next offline launch', async () => {
  mockFiles.set('support/.pro.saved.99999999999999', '1@99999999999999');
  const p = load();
  await p.startPro(); // the App Store says: not owned
  await p._saved();
  mockIap.initConnection.mockImplementation(async () => false);
  const offline = load();
  await offline.startPro();
  expect(offline.isPro()).toBe(false);
});

test('43bu: a refund saved after the clock moved back still wins over the purchase saved before', async () => {
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const p = load();
  await p.startPro();
  await p._saved();
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now - 3_600_000);
  mockIap.getAvailablePurchases.mockImplementation(async () => []);
  await p.refresh();
  await p._saved();
  mockIap.initConnection.mockImplementation(async () => false);
  const offline = load();
  await offline.startPro();
  expect(offline.isPro()).toBe(false);
});

test('43fc: a saved copy that never answers cannot hold the launch check', async () => {
  mockFiles.set('support/.pro.saved.5', '1@5');
  mockTextHang.add('support/.pro.saved.5');
  mockIap.initConnection.mockImplementation(async () => false);
  const p = load();
  await p.startPro();
  expect(p._state().status).not.toBe('checking');
}, 20_000);

// ---- Codex re-read of the 1.0.1 update (2026-12-17) ----
test('Codex re-read: an older check that says "not bought" while Restore is syncing does not take Pro away', async () => {
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const p = load();
  await p.startPro();
  expect(p.isPro()).toBe(true);
  let older!: (v: unknown[]) => void;
  let sync!: () => void;
  mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise(r => { older = r; }));
  mockIap.restorePurchases.mockImplementationOnce(() => new Promise<undefined>(r => { sync = () => r(undefined); }));
  void p.refresh();
  await new Promise(res => setTimeout(res, 0));
  const r = p.restore();
  await new Promise(res => setTimeout(res, 0));
  older([]); // the older check's answer lands while Apple is still syncing the Restore
  await new Promise(res => setTimeout(res, 0));
  expect(p.isPro()).toBe(true);
  sync();
  expect(await r).toBe('restored');
  expect(p.isPro()).toBe(true);
});

test('Codex re-read: a Restore tapped while the launch read is still out never saves "not bought" over the purchase', async () => {
  mockKeychain.value = '1@5';
  let readDone!: () => void;
  mockKeychain.readHold = new Promise<void>(r => { readDone = r; });
  const p = load();
  const started = p.startPro();
  const r = p.restore();
  expect(await r).toBe('none');
  mockIap.getAvailablePurchases.mockImplementation(async () => { throw new Error('no signal'); });
  readDone();
  await started;
  await settle();
  expect(mockKeychain.value).toBe('1@5');
  expect(p.isPro()).toBe(true); // the store cannot be asked again: the payer stays unlocked
});

test('Codex re-read: Restore does not say "none found" when a newer check is still asking', async () => {
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const p = load();
  await p.startPro();
  let restoreLookup!: (v: unknown[]) => void;
  let newer!: (v: unknown[]) => void;
  mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise(r => { restoreLookup = r; }));
  const r = p.restore();
  await new Promise(res => setTimeout(res, 0));
  mockIap.getAvailablePurchases.mockImplementationOnce(() => new Promise(r => { newer = r; }));
  void p.refresh();
  await new Promise(res => setTimeout(res, 0));
  restoreLookup([]);
  expect(await r).toBe('failed');
  expect(p.isPro()).toBe(true);
  newer(owned);
  await new Promise(res => setTimeout(res, 0));
  expect(p.isPro()).toBe(true);
});

test('43hm: a failed refund save outranks the stale purchase when startup reads it later', async () => {
  mockKeychain.value = '1@4';
  mockKeychain.refuseWrites = true;
  mockFileRefuse.on = true;
  const p = load();
  expect(await p.restore()).toBe('none');
  await p._saved();
  mockIap.getAvailablePurchases.mockRejectedValueOnce(new Error('offline'));
  await p.startPro();
  expect(p.isPro()).toBe(false);
});
