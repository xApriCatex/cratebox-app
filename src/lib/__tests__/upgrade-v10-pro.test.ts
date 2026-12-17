// Update proof for 1.0.1 (APP-CHECKLIST 43ez, 43gp): someone who bought Pro on the live 1.0 (build 3) still has Pro after
// the App Store updates them to this version. The 1.0 purchase code is copied word for word from the live build's commit
// (d9924a7a) into fixtures/v1.0; it runs first on a pretend keychain and file store, then this version's code opens what
// it left. The simulator cannot buy, so this is the purchase half of the upgrade run.
/* eslint-disable @typescript-eslint/no-require-imports -- each version's purchase code is loaded fresh after its fakes */
const SKU_ = 'cratebox.pro';
const mockFiles = new Map<string, string>();
const mockKeychain = { value: null as string | null, refuseWrites: false, refuseReads: false };
const mockIap = {
  ErrorCode: { DeferredPayment: 'deferred', Pending: 'pending', UserCancelled: 'cancelled' },
  initConnection: jest.fn(async (): Promise<boolean> => true),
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
  getItemAsync: async () => { if (mockKeychain.refuseReads) throw new Error('keychain locked'); return mockKeychain.value; },
  setItemAsync: async (_k: string, v: string) => {
    if (mockKeychain.refuseWrites) throw new Error('keychain refused');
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
    async write(s: string) { mockFiles.set(this.path, s); }
    async text() { return mockFiles.get(this.path) ?? ''; }
    async move(to: File, options?: { overwrite?: boolean }) {
      if (options?.overwrite) mockFiles.delete(to.path);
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
// The offline launch schedules a retry a minute later; the tests end long before it.
const realSetTimeout = global.setTimeout;
beforeEach(() => {
  jest.spyOn(global, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) =>
    ((ms ?? 0) >= 60_000 ? 0 : realSetTimeout(fn, ms))) as unknown as typeof setTimeout);
});

type Pro = typeof import('../pro.native');
const load = (path: string): Pro => { let m!: Pro; jest.isolateModules(() => { m = require(path); }); return m; };
const OLD = './fixtures/v1.0/pro.native';
const NEW = '../pro.native';
const owned = [{ productId: SKU_, purchaseState: 'purchased' }];
const settle = () => new Promise(r => realSetTimeout(r, 1200)); // the keychain's own retries wait up to ~0.9 s
const offline = () => mockIap.initConnection.mockImplementation(async () => false);

/** A person on 1.0 whose launch check found their Pro purchase, and 1.0 remembered it. */
async function boughtOn10(keychainRefuses = false) {
  mockKeychain.refuseWrites = keychainRefuses;
  mockIap.getAvailablePurchases.mockImplementation(async () => owned);
  const old = load(OLD);
  await old.startPro();
  expect(old.isPro()).toBe(true);
  await settle();
  mockKeychain.refuseWrites = false;
}

beforeEach(() => {
  mockFiles.clear();
  mockKeychain.value = null;
  mockKeychain.refuseWrites = false;
  mockKeychain.refuseReads = false;
  for (const f of Object.values(mockIap)) if (typeof f === 'function') (f as jest.Mock).mockClear();
  mockIap.initConnection.mockImplementation(async () => true);
  mockIap.getAvailablePurchases.mockImplementation(async () => []);
  mockIap.fetchProducts.mockImplementation(async () => []);
});

describe('Pro bought on 1.0 is still on after the update to 1.0.1', () => {
  it('1.0 left the purchase in both of its places', async () => {
    await boughtOn10();
    expect(mockKeychain.value).toMatch(/^1@\d+$/);
    expect(mockFiles.get('support/.pro.saved')).toMatch(/^1@\d+$/);
  });

  it('the App Store still says owned: Pro is on', async () => {
    await boughtOn10();
    const pro = load(NEW);
    await pro.startPro();
    expect(pro.isPro()).toBe(true);
  });

  it('no signal at the first launch after the update: Pro is on', async () => {
    await boughtOn10();
    offline();
    const pro = load(NEW);
    await pro.startPro();
    expect(pro.isPro()).toBe(true);
  });

  it('the App Store never answers: Pro is on before it gives up', async () => {
    await boughtOn10();
    let answer!: (v: boolean) => void;
    mockIap.initConnection.mockImplementation(() => new Promise<boolean>(r => { answer = r; }));
    const pro = load(NEW);
    const started = pro.startPro();
    await settle();
    expect(pro.isPro()).toBe(true);
    offline(); // the price check after it gets a quick "no signal"
    answer(false);
    await started;
    expect(pro.isPro()).toBe(true);
  });

  it('1.0 could only save to its file (keychain refused): Pro is on offline', async () => {
    await boughtOn10(true);
    expect(mockKeychain.value).toBeNull();
    offline();
    const pro = load(NEW);
    await pro.startPro();
    expect(pro.isPro()).toBe(true);
  });

  it('1.0 could only save to the keychain (file gone): Pro is on offline', async () => {
    await boughtOn10();
    mockFiles.clear();
    offline();
    const pro = load(NEW);
    await pro.startPro();
    expect(pro.isPro()).toBe(true);
  });

  it('after the update saves again, a later offline restart still has Pro', async () => {
    await boughtOn10();
    const pro = load(NEW);
    await pro.startPro();
    await pro._saved();
    await settle();
    offline();
    const again = load(NEW);
    await again.startPro();
    expect(again.isPro()).toBe(true);
  });

  it('someone who never bought on 1.0 stays free after the update', async () => {
    await load(OLD).startPro();
    await settle();
    offline();
    const pro = load(NEW);
    await pro.startPro();
    expect(pro.isPro()).toBe(false);
  });

  it('a refund 1.0 recorded stays off after the update', async () => {
    await boughtOn10();
    mockIap.getAvailablePurchases.mockImplementation(async () => []);
    await load(OLD).startPro();
    await settle();
    expect(mockKeychain.value).toMatch(/^0@\d+$/);
    offline();
    const pro = load(NEW);
    await pro.startPro();
    expect(pro.isPro()).toBe(false);
  });
});

// Codex 1.0.1 read, finding 1 (APP-CHECKLIST 43gm): the keychain holding 1.0's purchase can't be read at the first launch
// after the update (the file copy is gone too) and the App Store says "not owned": no "0" may be written over it.
test('a locked keychain plus a "not owned" answer never overwrites the 1.0 purchase', async () => {
  await boughtOn10();
  mockFiles.clear();
  const paid = mockKeychain.value;
  mockKeychain.refuseReads = true;
  mockIap.getAvailablePurchases.mockImplementation(async () => []); // one empty answer from the App Store
  const pro = load(NEW);
  await pro.startPro();
  await pro._saved();
  await settle();
  expect(pro.isPro()).toBe(false);
  expect(mockKeychain.value).toBe(paid);
  expect([...mockFiles.values()].filter(v => v.startsWith('0'))).toEqual([]);
  mockKeychain.refuseReads = false;
  offline();
  const again = load(NEW);
  await again.startPro();
  expect(again.isPro()).toBe(true);
});

// Finding 2 (41b): two checks overlap; the older gets "not owned" while the newer is still asking, then the newer gets
// no answer. 1.0 ignored the older answer, and so must 1.0.1: Pro stays on, also after an offline restart.
test('an older "not owned" while a newer check is still asking never switches Pro off', async () => {
  await boughtOn10();
  const answers: ((v: unknown[] | Error) => void)[] = [];
  mockIap.getAvailablePurchases.mockImplementation(() => new Promise((ok, no) => {
    answers.push(v => (v instanceof Error ? no(v) : ok(v)));
  }));
  const pro = load(NEW);
  const started = pro.startPro();
  await settle();
  expect(pro.isPro()).toBe(true);
  const newer = pro.refresh();
  await settle();
  expect(answers).toHaveLength(2);
  answers[0]([]); // the older check: "not owned"
  await settle();
  expect(pro.isPro()).toBe(true);
  answers[1](new Error('no signal')); // the newer one gets no answer
  await newer;
  mockIap.getAvailablePurchases.mockImplementation(async () => []);
  offline();
  await started;
  await pro._saved();
  expect(pro.isPro()).toBe(true);
  const again = load(NEW);
  await again.startPro();
  expect(again.isPro()).toBe(true);
});
