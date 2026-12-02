import { BACKUP_KIND, makeBackup, restoreBackup } from '../backup';
import { artistOf, type Smart, type Track } from '../library';
import type { Playlist } from '../model';

let n = 0;
const T = (p: Partial<Track>): Track => ({
  id: `t${++n}`, file: `x${n}.mp3`, size: 1, title: `Song ${n}`, artist: null, albumArtist: null, album: null, trackNo: null,
  discNo: null, year: null, genre: null, duration: 180, art: null, playable: true, addedAt: 1000, plays: 0, lastPlayed: null,
  rating: 0, ...p,
});
const PL = (id: string, name: string, items: string[]): Playlist => ({ id, name, items, createdAt: 1, updatedAt: 1 });
const SM = (id: string, name: string): Smart => ({ id, name, match: 'all', rules: [{ field: 'rating', op: 'atLeast', value: 4 }], limit: null, sort: 'plays' });
let k = 0;
const ids = () => `new${++k}`;
const NOW = 2_000_000_000_000;

describe('library backup', () => {
  test('43bt: an archived recording keeps its exact backup match when its path has a new recording', () => {
    const saved = T({ file: 'one.wav', title: 'Old song', rating: 5 });
    const text = makeBackup({ tracks: [saved], playlists: [], smart: [] }, NOW);
    const old = { ...saved, rating: 0, unavailable: true };
    const otherCopy = { ...old, id: 'copy', file: 'another.wav' };
    const replacement = T({ file: old.file, title: 'New song', duration: 300 });
    const restored = restoreBackup(text, { tracks: [old, otherCopy, replacement], playlists: [], smart: [] }, ids, NOW);
    expect(restored.next.tracks.map(t => t.rating)).toEqual([5, 0, 0]);
  });

  test.each([0, 1])('43bt: a copy in the folder gets its history back before a missing one, whatever the order (%i)', first => {
    const saved = T({ file: 'one.wav', title: 'Song', rating: 5 });
    const text = makeBackup({ tracks: [saved], playlists: [], smart: [] }, NOW);
    const here = { ...saved, id: 'here', file: 'moved.wav', rating: 0 };
    const gone = { ...saved, id: 'gone', file: 'older.wav', rating: 0, unavailable: true };
    const go = (tracks: Track[]) => restoreBackup(text, { tracks, playlists: [], smart: [] }, ids, NOW).next.tracks;
    expect(go(first ? [gone, here] : [here, gone]).find(t => t.id === 'here')!.rating).toBe(5);
    expect(go([gone])[0].rating).toBe(5);
    expect(go([gone, { ...gone, id: 'gone2', file: 'x.wav' }]).map(t => t.rating)).toEqual([0, 0]);
    expect(go([here, { ...here, id: 'here2', file: 'y.wav' }, gone]).map(t => t.rating)).toEqual([0, 0, 0]);
  });

  test('43bt: two copies in the folder after a missing one still cannot be told apart', () => {
    const saved = T({ file: 'one.wav', title: 'Song', rating: 5 });
    const text = makeBackup({ tracks: [saved], playlists: [], smart: [] }, NOW);
    const gone = { ...saved, id: 'gone', file: 'older.wav', rating: 0, unavailable: true };
    const here = { ...saved, id: 'here', file: 'moved.wav', rating: 0 };
    const tracks = [gone, here, { ...here, id: 'here2', file: 'y.wav' }];
    expect(restoreBackup(text, { tracks, playlists: [], smart: [] }, ids, NOW).next.tracks.map(t => t.rating)).toEqual([0, 0, 0]);
  });

  test('43bt: at the backed-up path, the song in the folder gets its history, not a missing one saved there too', () => {
    const saved = T({ file: 'one.wav', title: 'Song', rating: 5 });
    const text = makeBackup({ tracks: [saved], playlists: [], smart: [] }, NOW);
    const here = { ...saved, id: 'here', rating: 0 };
    const gone = { ...saved, id: 'gone', rating: 0, unavailable: true };
    const next = restoreBackup(text, { tracks: [here, gone], playlists: [], smart: [] }, ids, NOW).next.tracks;
    expect(next.find(t => t.id === 'here')!.rating).toBe(5);
  });

  test('a different recording at the backed-up path inherits no history or playlist membership', () => {
    const old = T({ file: 'one.wav', title: 'Old', duration: 180, plays: 9, rating: 5 });
    const text = makeBackup({ tracks: [old], playlists: [PL('p', 'Mix', [old.id])], smart: [] }, NOW);
    const replacement = T({ file: old.file, title: 'Different', duration: 300 });
    const r = restoreBackup(text, { tracks: [replacement], playlists: [], smart: [] }, ids, NOW);
    expect(r.next.tracks).toEqual([replacement]);
    expect(r.found).toBe(0);
    expect(r.notFound).toBe(1);
    expect(r.next.playlists[0].items).toEqual([]);
  });

  test.each<Partial<Track>>([{ title: 'Different' }, { artist: 'Different' }, { album: 'Different' }, { duration: 300 }])(
    'path match must agree on every identity field: %o', change => {
      const old = T({ file: 'one.wav', title: 'Song', artist: 'Artist', album: 'Album', plays: 9 });
      const text = makeBackup({ tracks: [old], playlists: [], smart: [] }, NOW);
      const here = { ...old, ...change, plays: 0 };
      const r = restoreBackup(text, { tracks: [here], playlists: [], smart: [] }, ids, NOW);
      expect(r.found).toBe(0);
      expect(r.next.tracks).toEqual([here]);
    },
  );

  test('a verified path disambiguates duplicate tags while a replacement falls back to the unique recording', () => {
    const old = T({ file: 'one.wav', title: 'Song', plays: 9 });
    const text = makeBackup({ tracks: [old], playlists: [], smart: [] }, NOW);
    const here = { ...old, plays: 0 };
    const copy = { ...here, id: 'copy', file: 'copy.wav' };
    const exact = restoreBackup(text, { tracks: [here, copy], playlists: [], smart: [] }, ids, NOW);
    expect(exact.next.tracks.map(t => t.plays)).toEqual([9, 0]);
    const replacement = { ...here, title: 'Different' };
    const moved = restoreBackup(text, { tracks: [replacement, copy], playlists: [], smart: [] }, ids, NOW);
    expect(moved.next.tracks.map(t => t.plays)).toEqual([0, 9]);
  });

  test('ambiguous metadata fallback restores to neither recording', () => {
    const old = T({ file: 'old.wav', title: 'Same', plays: 9, rating: 5 });
    const text = makeBackup({ tracks: [old], playlists: [], smart: [] }, NOW);
    const a = { ...old, id: 'a', file: 'a.wav', plays: 0, rating: 0 };
    const b = { ...a, id: 'b', file: 'b.wav' };
    const r = restoreBackup(text, { tracks: [a, b], playlists: [], smart: [] }, ids, NOW);
    expect(r.next.tracks).toEqual([a, b]);
    expect(r.found).toBe(0);
    expect(r.notFound).toBe(1);
  });

  test('keeps only songs with history or on a playlist, and no ids', () => {
    const a = T({ plays: 3 }), b = T({}), c = T({ rating: 5 }), d = T({});
    const text = makeBackup({ tracks: [a, b, c, d], playlists: [PL('p', 'Mix', [d.id, a.id, d.id])], smart: [SM('s', 'Faves')] }, NOW);
    const j = JSON.parse(text);
    expect(j.kind).toBe(BACKUP_KIND);
    expect(j.songs.map((s: { file: string }) => s.file)).toEqual([a.file, c.file, d.file]);
    expect(j.playlists[0].songs).toEqual([2, 0, 2]);
    expect(j.smart[0].id).toBeUndefined();
    expect(text).not.toContain(a.id);
  });

  test('restores onto a fresh library by file path, and by title/artist/album/length when the path changed', () => {
    const a = T({ file: 'A/one.mp3', title: 'One', artist: 'X', album: 'Al', plays: 7, rating: 4, lastPlayed: 500, addedAt: 10 });
    const b = T({ file: 'B/two.mp3', title: 'Two', artist: 'Y', album: null, duration: 200.4, plays: 2 });
    const text = makeBackup({ tracks: [a, b], playlists: [PL('p', 'Mix', [b.id, a.id])], smart: [SM('s', 'Faves')] }, NOW);
    const a2 = T({ file: 'A/one.mp3', title: 'One', artist: 'X', album: 'Al', addedAt: 900 });
    const b2 = T({ file: 'Moved/two.mp3', title: 'two', artist: 'y', duration: 200 });
    const other = T({});
    const r = restoreBackup(text, { tracks: [a2, b2, other], playlists: [], smart: [] }, ids, NOW);
    expect(r.found).toBe(2);
    expect(r.notFound).toBe(0);
    const got = new Map(r.next.tracks.map(t => [t.id, t]));
    expect(got.get(a2.id)).toMatchObject({ plays: 7, rating: 4, lastPlayed: 500, addedAt: 10 });
    expect(got.get(b2.id)!.plays).toBe(2);
    expect(got.get(other.id)).toEqual(other);
    expect(r.next.playlists.map(p => [p.name, p.items])).toEqual([['Mix', [b2.id, a2.id]]]);
    expect(r.next.smart.map(s => s.name)).toEqual(['Faves']);
    expect(r.playlistsAdded).toBe(1);
    expect(r.smartAdded).toBe(1);
  });

  test('merges: more plays win, a rating made here stays, nothing here is overwritten', () => {
    const a = T({ file: 'a.mp3', plays: 5, rating: 2, lastPlayed: 100 });
    const text = makeBackup({ tracks: [a], playlists: [PL('p', 'Mix', [a.id])], smart: [] }, NOW);
    const here = { ...a, plays: 9, rating: 5, lastPlayed: 50 };
    const mine = PL('q', 'Mix', []);
    const r = restoreBackup(text, { tracks: [here], playlists: [mine], smart: [] }, ids, NOW);
    expect(r.next.tracks[0]).toMatchObject({ plays: 9, rating: 5, lastPlayed: 100 });
    expect(r.next.playlists.map(p => p.name)).toEqual(['Mix', 'Mix (backup)']);
    expect(r.next.playlists[0]).toBe(mine);
  });

  test('restoring the same backup twice changes nothing the second time', () => {
    const a = T({ file: 'a.mp3', plays: 5 });
    const lib = { tracks: [a], playlists: [PL('p', 'Mix', [a.id])], smart: [SM('s', 'Faves')] };
    const text = makeBackup(lib, NOW);
    const once = restoreBackup(text, { tracks: [{ ...a, plays: 0 }], playlists: [], smart: [] }, ids, NOW);
    const twice = restoreBackup(text, once.next, ids, NOW);
    expect(twice.next).toEqual(once.next);
    expect(twice.playlistsAdded).toBe(0);
    expect(twice.smartAdded).toBe(0);
  });

  test('songs not in the library yet are counted, and left off restored playlists', () => {
    const a = T({ file: 'a.mp3', plays: 1 }), b = T({ file: 'b.mp3', title: 'Gone', plays: 1 });
    const text = makeBackup({ tracks: [a, b], playlists: [PL('p', 'Mix', [a.id, b.id])], smart: [] }, NOW);
    const r = restoreBackup(text, { tracks: [{ ...a, plays: 0 }], playlists: [], smart: [] }, ids, NOW);
    expect(r.found).toBe(1);
    expect(r.notFound).toBe(1);
    expect(r.next.playlists[0].items).toEqual([a.id]);
  });

  test('refuses files that are not a backup, and backups from a newer version, in words', () => {
    const empty = { tracks: [], playlists: [], smart: [] };
    expect(() => restoreBackup('not json', empty)).toThrow(/isn't a Cratebox library backup/);
    expect(() => restoreBackup('{"kind":"other"}', empty)).toThrow(/isn't a Cratebox library backup/);
    expect(() => restoreBackup(JSON.stringify({ kind: BACKUP_KIND, version: 3, songs: [], playlists: [], smart: [] }), empty)).toThrow(/newer Cratebox/);
  });

  test('out-of-range numbers in a hand-edited backup are clamped, not trusted', () => {
    const a = T({ file: 'a.mp3' });
    const text = JSON.stringify({ kind: BACKUP_KIND, version: 1, savedAt: 1, smart: [],
      songs: [{ file: a.file, title: a.title, artist: artistOf(a), album: a.album, duration: a.duration, plays: -4, rating: 99, lastPlayed: NOW * 10, addedAt: 'x' }, { file: 'gone.mp3' }],
      playlists: [{ name: 'Odd', songs: [0, 1] }] });
    const r = restoreBackup(text, { tracks: [a], playlists: [], smart: [] }, ids, NOW);
    expect(r.next.tracks[0]).toMatchObject({ plays: 0, rating: 5, lastPlayed: null, addedAt: a.addedAt });
    expect(r.next.playlists.map(p => [p.name, p.items])).toEqual([['Odd', [a.id]]]);
    expect(r.notFound).toBe(1);
  });

  test('a backup with any unreadable list or song is refused whole, and nothing changes', () => {
    const empty = { tracks: [], playlists: [], smart: [] };
    const base = { kind: BACKUP_KIND, version: 1, savedAt: 1, songs: [{ file: 'a.mp3' }], playlists: [], smart: [] };
    for (const bad of [
      { playlists: [{ name: '', songs: [0] }] },
      { playlists: [{ name: 'Odd', songs: [0, 7] }] },
      { playlists: [{ name: 'Odd', songs: ['z'] }] },
      { smart: [{ name: 'Broken' }] },
      { songs: [{ file: 'a.mp3' }, null] },
    ]) expect(() => restoreBackup(JSON.stringify({ ...base, ...bad }), empty, ids, NOW)).toThrow(/damaged.*Nothing was changed/);
  });
});

describe('QA sweep 2026-11-24: restore', () => {
  test('H3: a song record with no file in it is damage, so nothing (not even an empty playlist) is restored', () => {
    const empty = { tracks: [], playlists: [], smart: [] };
    for (const bad of [{}, { file: '' }, { file: 'a.mp3', title: 7 }, { file: 'a.mp3', duration: 'long' }, []]) {
      const text = JSON.stringify({ kind: BACKUP_KIND, version: 2, savedAt: 1, songs: [bad], playlists: [{ name: 'Road', songs: [0] }], smart: [] });
      expect(() => restoreBackup(text, empty, ids, NOW)).toThrow(/damaged.*Nothing was changed/);
    }
  });

  test('H4: a smart playlist that points at a different "Base" comes in as its own copy, pointing at that Base', () => {
    const a = T({ file: 'a.mp3', rating: 5 });
    const b = T({ file: 'b.mp3', rating: 3 });
    const rule = (id: string, name: string, rules: Smart['rules']): Smart => ({ ...SM(id, name), rules });
    const herePicks = rule('hp', 'Picks', [{ field: 'playlist', op: 'in', value: 'hb' }]);
    const hereBase = rule('hb', 'Base', [{ field: 'rating', op: 'atLeast', value: 5 }]);
    const theirs = makeBackup({ tracks: [a, b], playlists: [], smart: [
      rule('tp', 'Picks', [{ field: 'playlist', op: 'in', value: 'tb' }]), rule('tb', 'Base', [{ field: 'rating', op: 'atLeast', value: 3 }])] }, NOW);
    const r = restoreBackup(theirs, { tracks: [a, b], playlists: [], smart: [herePicks, hereBase] }, ids, NOW);
    expect(r.smartAdded).toBe(2);
    const by = (name: string) => r.next.smart.find(x => x.name === name)!;
    expect(by('Base (backup)').rules[0]).toMatchObject({ field: 'rating', value: 3 });
    expect(by('Picks (backup)').rules[0]).toMatchObject({ field: 'playlist', value: by('Base (backup)').id });
    expect(by('Picks').rules[0]).toMatchObject({ value: 'hb' });
    // The same lists restored onto themselves, whichever order they sit in the file: nothing new.
    const again = restoreBackup(makeBackup({ tracks: [a, b], playlists: [], smart: [herePicks, hereBase] }, NOW),
      { tracks: [a, b], playlists: [], smart: [herePicks, hereBase] }, ids, NOW);
    expect(again.smartAdded).toBe(0);
  });

  test('re-read: two different lists of the same name in a backup stay two lists, each with its own smart rule', () => {
    const a = T({ file: 'a.mp3' });
    const b = T({ file: 'b.mp3' });
    const rule = (id: string, name: string, to: string): Smart => ({ ...SM(id, name), rules: [{ field: 'playlist', op: 'in', value: to }] });
    const src = { tracks: [a, b], playlists: [PL('r1', 'Road', [a.id]), PL('r2', 'Road', [a.id, b.id])],
      smart: [rule('s1', 'From short', 'r1'), rule('s2', 'From long', 'r2')] };
    const text = makeBackup(src, NOW);
    const here = { tracks: [{ ...a, id: 'ha' }, { ...b, id: 'hb' }], playlists: [], smart: [] };
    const r = restoreBackup(text, here, ids, NOW + 5);
    expect(r.playlistsAdded).toBe(2);
    expect(r.next.playlists.map(p => [p.name, p.items])).toEqual([['Road', ['ha']], ['Road (backup)', ['ha', 'hb']]]);
    const to = (n: string) => r.next.smart.find(x => x.name === n)!.rules[0].value;
    expect(to('From short')).toBe(r.next.playlists[0].id);
    expect(to('From long')).toBe(r.next.playlists[1].id);
    // Restoring the same file again adds nothing and leaves both as they are.
    const again = restoreBackup(text, r.next, ids, NOW + 9);
    expect(again.playlistsAdded).toBe(0);
    expect(again.smartAdded).toBe(0);
    expect(again.next.playlists).toEqual(r.next.playlists);
  });

  test('H13: a list made on this phone with the same name is never filled from the backup', () => {
    const a = T({ file: 'road.mp3', plays: 3 });
    const text = makeBackup({ tracks: [a], playlists: [PL('p', 'Road', [a.id])], smart: [] }, NOW);
    const mine = { ...PL('mine', 'Road', []), createdAt: NOW + 1, updatedAt: NOW + 1 };
    const r = restoreBackup(text, { tracks: [{ ...a, id: 'here' }], playlists: [mine], smart: [] }, ids, NOW + 5);
    expect(r.next.playlists.map(p => [p.name, p.items])).toEqual([['Road', []], ['Road (backup)', ['here']]]);
  });

  test('H13: restoring again once the music is copied finishes the list the first restore made', () => {
    const a = T({ file: 'road.mp3', plays: 3 });
    const text = makeBackup({ tracks: [a], playlists: [PL('p', 'Road', [a.id])], smart: [] }, NOW);
    const first = restoreBackup(text, { tracks: [], playlists: [], smart: [] }, ids, NOW);
    expect(first.next.playlists.map(p => [p.name, p.items])).toEqual([['Road', []]]);
    const here = { ...a, id: 'here', plays: 0 };
    const second = restoreBackup(text, { tracks: [here], playlists: first.next.playlists, smart: [] }, ids, NOW + 5);
    expect(second.next.playlists.map(p => [p.name, p.items])).toEqual([['Road', ['here']]]);
    expect(second.playlistsAdded).toBe(0);
    // A Road edited on this phone since is never changed: the backup's comes in beside it.
    const edited = first.next.playlists.map(p => ({ ...p, updatedAt: NOW + 3 }));
    const third = restoreBackup(text, { tracks: [here], playlists: edited, smart: [] }, ids, NOW + 5);
    expect(third.next.playlists.map(p => [p.name, p.items])).toEqual([['Road', []], ['Road (backup)', ['here']]]);
  });
});
