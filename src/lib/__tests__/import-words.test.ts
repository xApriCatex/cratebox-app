// What the person is told after bringing songs in: never "Added" for a song that won't play without saying so.
import { importWords } from '../import-words';

const told = (added: number, skipped: string[] = [], cantPlay: string[] = []) => importWords({ added, skipped, cantPlay });

test('all well: one short line, nothing more to read', () => {
  expect(told(1)).toEqual({ title: 'Added 1 song', detail: '' });
  expect(told(12)).toEqual({ title: 'Added 12 songs', detail: '' });
});

test('songs the iPhone can\'t play are never a plain "Added": which ones, why, and what to do', () => {
  expect(told(1, [], ['Old tape.wma'])).toEqual({
    title: "Added, but this iPhone can't play it",
    detail: "Old tape.wma: WMA files can't be played on iPhone. Convert it to MP3, M4A or FLAC on a computer first.",
  });
  const some = told(5, [], ['a.ogg', 'b.ogg', 'c.wma']);
  expect(some.title).toBe("Added 5 songs, 3 can't be played");
  expect(some.detail).toBe("a.ogg, b.ogg: OGG files can't be played on iPhone. Convert them to MP3, M4A or FLAC on a computer first.\n"
    + "c.wma: WMA files can't be played on iPhone. Convert it to MP3, M4A or FLAC on a computer first.");
  expect(told(2, [], ['a.m4p', 'b.m4p']).detail).toBe('a.m4p, b.m4p: These are copy-protected iTunes purchases (.m4p). Only Apple Music can play them.');
});

test('a file that is music by name only is not blamed on its type', () => {
  expect(told(1, [], ['notes.mp3']).detail).toBe('notes.mp3: The name says it is music, but there is no sound in it that this iPhone can play.');
  expect(told(2, [], ['x.mp3', 'y.flac']).detail).toMatch(/^x\.mp3, y\.flac: The names say they are music/);
});

test('files left out are named with the reason; none added says so', () => {
  expect(told(0, ['booklet.pdf: not an audio file'])).toEqual({ title: 'Nothing was added', detail: 'booklet.pdf: not an audio file.' });
  expect(told(3, ['booklet.pdf: not an audio file']).title).toBe('Added 3 songs, skipped 1');
  expect(told(2, ['x: y'], ['a.wma']).title).toBe("Added 2 songs, skipped 1, 1 can't be played");
});

test('a long list stays short enough for a small screen', () => {
  const r = told(9, Array.from({ length: 30 }, (_, i) => `f${i}.pdf: not an audio file`), Array.from({ length: 9 }, (_, i) => `s${i}.wma`));
  expect(r.detail.split('\n').length).toBeLessThanOrEqual(6);
  expect(r.detail).toContain('And 27 more.');
  expect(r.detail).toContain('s0.wma, s1.wma, 7 more: WMA files');
});
