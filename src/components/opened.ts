// A song opened in Cratebox from another app or the Files app (src/app/+native-intent.ts hands its address over).
import { notify } from '@/components/confirm';
import { tellImport } from '@/components/music';
import { errorWords } from '@/lib/error-words';
import { importOpened } from '@/lib/importer';
import { noteTrouble } from '@/lib/rate';
import { setFlash } from '@/lib/store';

/** Several songs opened together arrive one by one within moments: they are brought in, and told about, as one. */
const GATHER_MS = 250;
/** iOS can hand the same address over twice (as the app opens, and again once it runs). */
const SAME_MS = 5000;
// Rule 43cm: short waits go by the steady clock.
const steady = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

let waiting: string[] = [];
const lately = new Map<string, number>();
let last: Promise<void> = Promise.resolve();

export function openedElsewhere(uri: string): void {
  const at = steady();
  for (const [u, t] of lately) if (at - t >= SAME_MS) lately.delete(u);
  if (lately.has(uri)) return;
  lately.set(uri, at);
  noteTrouble(); // the person came for this song, not to be asked for a rating
  waiting.push(uri);
  if (waiting.length === 1) setTimeout(() => { const all = waiting; waiting = []; last = last.then(() => bringIn(all)); }, GATHER_MS);
}

async function bringIn(uris: string[]): Promise<void> {
  try {
    const r = await importOpened(uris);
    if (r.added || r.skipped.length) await tellImport(r);
    else setFlash(uris.length === 1 ? 'That song is already in your library.' : 'Those songs are already in your library.');
  } catch (e) { notify(uris.length === 1 ? "Couldn't add that song" : "Couldn't add those songs", errorWords(e)); }
  finally { noteTrouble(); } // a song can have counted while this one was copied
}
