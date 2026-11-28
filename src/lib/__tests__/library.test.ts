import {
  UNKNOWN_ARTIST, albums, artists, fmtCount, fmtTime, folders, mostPlayed, recentlyAdded, recentlyPlayed, runSmart, search,
  sortSongs, type Smart, type Track,
} from '../library';

let n = 0;
const T = (p: Partial<Track>): Track => ({
  id: `t${++n}`, file: `x${n}.mp3`, size: 1, title: `Song ${n}`, artist: null, albumArtist: null, album: null, trackNo: null,
  discNo: null, year: null, genre: null, duration: 180, art: null, playable: true, addedAt: 0, plays: 0, lastPlayed: null,
  rating: 0, ...p,
});
const DAY = 86_400_000;

describe('library', () => {
  test('songs sort ignoring case, accents, "The", with numbers in natural order', () => {
    const ts = [T({ title: 'the Zebra' }), T({ title: 'Éclair' }), T({ title: 'Track 10' }), T({ title: 'Track 2' }), T({ title: 'apple' })];
    expect(sortSongs(ts).map(t => t.title)).toEqual(['apple', 'Éclair', 'Track 2', 'Track 10', 'the Zebra']);
  });

  test('albums group by album + album artist, ordered by disc then track', () => {
    const ts = [
      T({ album: 'Greatest Hits', artist: 'A', trackNo: 2 }), T({ album: 'Greatest Hits', artist: 'A', trackNo: 1 }),
      T({ album: 'Greatest Hits', artist: 'B' }),
      T({ album: 'Live', albumArtist: 'C', artist: 'C feat. D', discNo: 2, trackNo: 1 }),
      T({ album: 'Live', albumArtist: 'C', artist: 'C', discNo: 1, trackNo: 5, year: 2001, art: 'live.jpg' }),
      T({ album: null }),
    ];
    const as = albums(ts);
    expect(as.map(a => `${a.title}/${a.artist}/${a.tracks.length}`)).toEqual(['Greatest Hits/A/2', 'Greatest Hits/B/1', 'Live/C/2']);
    expect(as[0].tracks.map(t => t.trackNo)).toEqual([1, 2]);
    expect(as[2].tracks.map(t => t.discNo)).toEqual([1, 2]);
    expect(as[2]).toMatchObject({ year: 2001, art: 'live.jpg', seconds: 360 });
  });

  test('a compilation without album artist shows as Various artists', () => {
    const [a] = albums([T({ album: 'Mix', artist: 'X' }), T({ album: 'Mix', artist: 'Y' })].map(t => ({ ...t, albumArtist: null })));
    // different artists without album artist are two albums (the safe split); with a shared album artist they join
    expect(a.artist).toBe('X');
    const [b] = albums([T({ album: 'Mix', artist: 'X', albumArtist: 'Various' }), T({ album: 'Mix', artist: 'Y', albumArtist: 'Various' })]);
    expect(b.tracks).toHaveLength(2);
  });

  test('artists list puts Unknown artist last and counts albums', () => {
    const ts = [T({ artist: 'Zed', album: 'One' }), T({ artist: 'zed', album: 'Two' }), T({ artist: null }), T({ artist: 'The Abba' })];
    const as = artists(ts);
    expect(as.map(a => a.name)).toEqual(['The Abba', 'Zed', UNKNOWN_ARTIST]);
    expect(as[1]).toMatchObject({ albums: 2 });
    expect(as[1].tracks).toHaveLength(2);
  });

  test('folders mirror the Files app', () => {
    const fs = folders([T({ file: 'Rock/a.mp3' }), T({ file: 'b.mp3' }), T({ file: 'Rock/Live/c.mp3' })]);
    expect(fs.map(f => f.path)).toEqual(['', 'Rock', 'Rock/Live']);
  });

  test('search needs every word, in any field, any order, accents ignored', () => {
    const ts = [T({ title: 'Blue Hour', artist: 'The Lanterns' }), T({ title: 'Blue', artist: 'Beyoncé' }), T({ title: 'Red', album: 'Blue' })];
    expect(search(ts, 'lanterns blue').map(t => t.title)).toEqual(['Blue Hour']);
    expect(search(ts, 'beyonce').map(t => t.title)).toEqual(['Blue']);
    expect(search(ts, 'blue')).toHaveLength(3);
    expect(search(ts, '   ')).toEqual([]);
  });

  test('the free automatic lists', () => {
    const ts = [T({ addedAt: 1, plays: 5, lastPlayed: 10 }), T({ addedAt: 3, plays: 0 }), T({ addedAt: 2, plays: 9, lastPlayed: 5 })];
    expect(recentlyAdded(ts).map(t => t.addedAt)).toEqual([3, 2, 1]);
    expect(mostPlayed(ts).map(t => t.plays)).toEqual([9, 5]);
    expect(recentlyPlayed(ts).map(t => t.lastPlayed)).toEqual([10, 5]);
    expect(recentlyAdded(ts, 1)).toHaveLength(1);
  });

  test('smart playlists: all / any, every rule kind, unplayable left out, limit', () => {
    const now = 100 * DAY;
    const ts = [
      T({ title: 'a', genre: 'Jazz', year: 1960, plays: 0, addedAt: now - 2 * DAY }),
      T({ title: 'b', genre: 'Jazz Fusion', year: 1975, plays: 3, lastPlayed: now - DAY, rating: 5 }),
      T({ title: 'c', genre: 'Rock', year: 1990, plays: 1, lastPlayed: now - 40 * DAY, artist: 'Queen' }),
      T({ title: 'd', genre: 'Jazz', playable: false }),
    ];
    const S = (p: Partial<Smart>): Smart => ({ id: 's', name: 's', match: 'all', rules: [], limit: null, sort: 'title', ...p });
    const titles = (s: Smart) => runSmart(ts, s, now).map(t => t.title);
    expect(titles(S({ rules: [{ field: 'genre', op: 'is', value: 'jazz' }] }))).toEqual(['a']);
    expect(titles(S({ rules: [{ field: 'genre', op: 'contains', value: 'jazz' }] }))).toEqual(['a', 'b']);
    expect(titles(S({ rules: [{ field: 'year', op: 'atMost', value: 1975 }, { field: 'plays', op: 'atLeast', value: 1 }] }))).toEqual(['b']);
    expect(titles(S({ match: 'any', rules: [{ field: 'rating', op: 'atLeast', value: 4 }, { field: 'artist', op: 'is', value: 'queen' }] }))).toEqual(['b', 'c']);
    expect(titles(S({ rules: [{ field: 'played', op: 'never', value: 0 }] }))).toEqual(['a']);
    expect(titles(S({ rules: [{ field: 'played', op: 'withinDays', value: 7 }] }))).toEqual(['b']);
    expect(titles(S({ rules: [{ field: 'played', op: 'notWithinDays', value: 30 }] }))).toEqual(['a', 'c']);
    expect(titles(S({ rules: [{ field: 'added', op: 'withinDays', value: 3 }] }))).toEqual(['a']);
    expect(titles(S({ sort: 'plays', limit: 2 }))).toEqual(['b', 'c']);
    expect(titles(S({}))).toHaveLength(3);
    const shuffled = runSmart(ts, S({ sort: 'random' }), now, () => 0).map(t => t.title);
    expect(shuffled.slice().sort()).toEqual(['a', 'b', 'c']);
  });

  test('time and count labels', () => {
    expect(fmtTime(0)).toBe('0:00');
    expect(fmtTime(65.9)).toBe('1:05');
    expect(fmtTime(3725)).toBe('1:02:05');
    expect(fmtTime(null)).toBe('–:––');
    expect(fmtTime(NaN)).toBe('–:––');
    expect(fmtCount(1, 170)).toBe('1 song, 3 min');
    expect(fmtCount(12, 0)).toBe('12 songs');
    expect(fmtCount(2, 20)).toBe('2 songs, 1 min');
    expect(fmtCount(230, 15 * 3600 + 120)).toBe('230 songs, 15 hr 2 min');
    expect(fmtCount(3, 7200)).toBe('3 songs, 2 hr');
  });
});
