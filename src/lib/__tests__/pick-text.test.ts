/* eslint-disable @typescript-eslint/no-require-imports -- the browser and phone versions are loaded by file name */
// APP-CHECKLIST 43ce: the Restore file picker ends on every outcome. Nothing picked (including the browser chooser's
// Cancel) is quiet; a file that can't be read is refused in plain words, never a raw system error or a picker that
// never answers.
const mockPicked = { result: { canceled: false, assets: [{ uri: 'file:///cache/backup.json' }] } as unknown, read: (): string => '{}' };
jest.mock('expo-document-picker', () => ({ getDocumentAsync: async () => mockPicked.result }));
jest.mock('expo-file-system', () => ({
  File: class { exists = false; textSync() { return mockPicked.read(); } delete() {} },
  Directory: class {},
  Paths: { cache: '' },
}));
jest.mock('expo-sharing', () => ({}));

type Input = { type: string; accept: string; files: { text(): Promise<string> }[] | null; onchange?: () => void; oncancel?: () => void; click(): void };
let input: Input;
beforeEach(() => {
  input = { type: '', accept: '', files: null, click() {} };
  (globalThis as { document?: unknown }).document = { createElement: () => input };
});

describe('43ce: browser preview', () => {
  const { pickText } = require('../share.ts') as typeof import('../share');

  test('Cancel ends the picker quietly', async () => {
    const p = pickText();
    input.oncancel?.();
    await expect(p).resolves.toBeNull();
  });

  test('a file that cannot be read is refused in plain words', async () => {
    const p = pickText();
    input.files = [{ text: () => Promise.reject(new Error('NotReadableError: 0x80070005')) }];
    input.onchange?.();
    await expect(p).rejects.toThrow(/couldn't read that file/i);
  });
});

describe('43ce: on the phone', () => {
  const { pickText } = require('../share.native.ts') as typeof import('../share');

  test('Cancel is quiet', async () => {
    mockPicked.result = { canceled: true, assets: null };
    await expect(pickText()).resolves.toBeNull();
  });

  test('a file that cannot be read is refused in plain words, not the system error', async () => {
    mockPicked.result = { canceled: false, assets: [{ uri: 'file:///cache/backup.json' }] };
    mockPicked.read = () => { throw new Error('Call to function FileSystemFile.textSync has been rejected'); };
    await expect(pickText()).rejects.toThrow(/^Couldn't read that file/);
  });
});
