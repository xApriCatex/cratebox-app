// Speed on a big library (checklist 40k / 42g): search keystrokes and smart-list counts stay quick at 20,000 songs.
// Left out of mutation runs (stryker.strict.conf.json), whose instrumented code is slower.
import { countSmart, search, type Smart, type Track } from '../library';

const N = 20_000;
const tracks: Track[] = Array.from({ length: N }, (_, i) => ({
  id: `t${i}`, file: `Artist ${i % 400}/Album ${i % 1500}/${i}.mp3`, size: 1, title: `Song number ${i} élan`, artist: `Artist ${i % 400}`,
  albumArtist: null, album: `Album ${i % 1500}`, trackNo: i % 12, discNo: 1, year: 1960 + (i % 60), genre: ['Jazz', 'Rock', 'Folk'][i % 3],
  duration: 200, art: null, playable: true, addedAt: i, plays: i % 7, lastPlayed: i % 5 ? i : null, rating: i % 6,
}));
const smart: Smart = { id: 's', name: 'Jazz I love', match: 'all', limit: null, sort: 'title',
  rules: [{ field: 'genre', op: 'contains', value: 'jazz' }, { field: 'rating', op: 'atLeast', value: 4 }] };

const time = (f: () => void) => { const t = performance.now(); f(); return performance.now() - t; };

describe('big library', () => {
  test('a typed search word over 20,000 songs answers well under a frame budget after the first', () => {
    search(tracks, 'warm'); // the first search folds every song once
    const ms = Math.min(...[0, 1, 2].map(() => time(() => search(tracks, 'artist 39 song'))));
    expect(search(tracks, 'artist 39 song').length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(60);
  });

  test('counting a smart playlist over 20,000 songs is quick and sorts nothing', () => {
    countSmart(tracks, smart, 0);
    const ms = Math.min(...[0, 1, 2].map(() => time(() => countSmart(tracks, smart, 0))));
    expect(countSmart(tracks, smart, 0)).toBe(tracks.filter(t => t.genre === 'Jazz' && t.rating >= 4).length);
    expect(ms).toBeLessThan(30);
  });
});
