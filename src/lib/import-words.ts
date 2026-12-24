// What the person is told once songs were brought in. Pure: tested on its own (import-words.test.ts).
// All went well: one short line. Something didn't: a message that stays until it is read, naming the files and saying
// what to do about them, never "Added 3 songs" for songs the iPhone can't play.
import { extOf, kindOf, whyNot } from './formats';
import type { ImportResult } from './importer';

const songs = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`;
/** The first few in full: a long list of files would push the OK button off a small screen. */
const some = (all: readonly string[], most: number, join: string, more: (n: number) => string) =>
  all.length <= most ? all.join(join) : [...all.slice(0, most - 1), more(all.length - most + 1)].join(join);

/** Songs that were added but won't play, told together when the reason is the same. */
function cantPlayLines(names: readonly string[]): string {
  const by = new Map<string, string[]>();
  for (const n of names) {
    const e = kindOf(n) === 'playable' ? '' : extOf(n);
    by.set(e, [...(by.get(e) ?? []), n]);
  }
  return [...by.values()].map(group => {
    const one = group.length === 1;
    const why = whyNot(group[0]) ?? (one ? 'The name says it is music, but there is no sound in it that this iPhone can play.'
      : 'The names say they are music, but there is no sound in them that this iPhone can play.');
    return `${some(group, 3, ', ', n => `${n} more`)}: ${one ? why
      : why.replace('Convert it', 'Convert them').replace('This is a copy-protected iTunes purchase', 'These are copy-protected iTunes purchases').replace('can play it', 'can play them')}`;
  }).join('\n');
}

/** `detail` is empty when every song came in and plays. */
export function importWords(r: Pick<ImportResult, 'added' | 'skipped' | 'cantPlay'>): { title: string; detail: string } {
  const bad = r.cantPlay.length;
  const title = !r.added ? 'Nothing was added'
    : bad === r.added && !r.skipped.length ? `Added, but this iPhone can't play ${bad === 1 ? 'it' : 'them'}`
      : [`Added ${songs(r.added)}`, r.skipped.length ? `skipped ${r.skipped.length}` : '', bad ? `${bad} can't be played` : ''].filter(Boolean).join(', ');
  // The importer's own reasons ("notes.txt: not an audio file"), so a copy that failed is never blamed on the file's format.
  const skipped = some(r.skipped.map(s => `${s}.`), 4, '\n', n => `And ${n} more.`);
  return { title, detail: [skipped, cantPlayLines(r.cantPlay)].filter(Boolean).join('\n\n') };
}
