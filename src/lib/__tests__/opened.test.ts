// A song opened in Cratebox from another app: brought in, never "Page not found" (as it was up to 1.1.1).
import { redirectSystemPath } from '../../app/+native-intent';
import { AppError } from '../error-words';
import { noteTrouble } from '../rate';

const mockOpened = { asked: [] as string[][], answer: null as null | (() => Promise<unknown>) };
const mockTold = { notify: [] as string[][], flash: [] as string[], result: [] as unknown[] };
const none = { picked: 1, added: 0, files: [], listed: 0, skipped: [], cantPlay: [], outcome: 'ok' };
jest.mock('../importer', () => ({ importOpened: (uris: string[]) => { mockOpened.asked.push(uris); return mockOpened.answer!(); } }));
jest.mock('../../components/confirm', () => ({ notify: (...a: string[]) => { mockTold.notify.push(a); } }));
jest.mock('../../components/music', () => ({ tellImport: async (r: unknown) => { mockTold.result.push(r); } }));
jest.mock('../store', () => ({ setFlash: (t: string) => { mockTold.flash.push(t); } }));
jest.mock('../rate', () => ({ noteTrouble: jest.fn() }));

const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const open = (path: string, initial = false) => redirectSystemPath({ path, initial });
const at = (name: string) => `file:///private/var/mobile/Library/Mobile%20Documents/${name}`;

beforeAll(() => { jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }); }); // once: the steady clock never goes back
beforeEach(async () => {
  await wait(6000); // the last test's addresses are forgotten
  mockOpened.asked = [];
  mockOpened.answer = async () => ({ ...none, added: 1, listed: 1 });
  mockTold.notify = []; mockTold.flash = []; mockTold.result = [];
  (noteTrouble as jest.Mock).mockClear();
});
afterAll(() => { jest.useRealTimers(); });

test('the person lands on the Library, the song is brought in, and what came of it is said', async () => {
  expect(open(at('My%20Song.mp3'), true)).toBe('/');
  await wait(1000);
  expect(mockOpened.asked).toEqual([[at('My%20Song.mp3')]]);
  expect(mockTold.result).toHaveLength(1);
  expect(noteTrouble).toHaveBeenCalled(); // no rating prompt over it
});

test('a song that counted while the opened one was copied brings no rating prompt up either: the moment ends with the import', async () => {
  for (const answer of [async () => ({ ...none, added: 1, listed: 1 }), async () => { throw new AppError('No room.'); }]) {
    mockOpened.answer = () => { (noteTrouble as jest.Mock).mockClear(); return answer(); }; // from here on only the end counts
    open(at('My%20Song.mp3'));
    await wait(1000);
    expect(noteTrouble).toHaveBeenCalled();
    await wait(6000);
  }
});

test('any other address is left to the router', async () => {
  for (const p of ['/', '/settings', 'cratebox:///now', 'https://example.com/file:x']) expect(open(p)).toBe(p);
  await wait(1000);
  expect(mockOpened.asked).toEqual([]);
});

test('several songs opened together are one import; the same address handed over twice counts once', async () => {
  open(at('a.mp3'), true); open(at('b.mp3')); open(at('a.mp3'));
  await wait(1000);
  open(at('b.mp3'));
  await wait(1000);
  expect(mockOpened.asked).toEqual([[at('a.mp3'), at('b.mp3')]]);
  await wait(6000);
  open(at('a.mp3')); // opened again on purpose, later
  await wait(1000);
  expect(mockOpened.asked).toHaveLength(2);
});

test('a second song opened while the first is still copied waits its turn', async () => {
  let done!: () => void;
  mockOpened.answer = () => new Promise(r => { done = () => r({ ...none, added: 1, listed: 1 }); });
  open(at('a.mp3'));
  await wait(1000);
  open(at('b.mp3'));
  await wait(1000);
  expect(mockOpened.asked).toHaveLength(1);
  done();
  await wait(10);
  expect(mockOpened.asked).toHaveLength(2);
  done();
  await wait(10);
});

test('already in Cratebox: said so, not "added"; a failure is said in words, and the next song still comes in', async () => {
  mockOpened.answer = async () => none;
  open(at('a.mp3'));
  await wait(1000);
  expect(mockTold.flash).toEqual(['That song is already in your library.']);
  mockOpened.answer = async () => { throw new AppError('No room.'); };
  open(at('b.mp3'));
  await wait(1000);
  expect(mockTold.notify).toEqual([["Couldn't add that song", 'No room.']]);
  mockOpened.answer = async () => ({ ...none, added: 1, listed: 1 });
  open(at('c.mp3'));
  await wait(1000);
  expect(mockTold.result).toHaveLength(1);
});
