// APP-CHECKLIST 43bz and 43cs on Restore: every link inside the file and every name is checked before anything changes,
// a number wider than its field is never trusted, and a restore that adjusts a value says so.
import { BACKUP_KIND, restoreBackup } from '../backup';
import type { Track } from '../library';

const T: Track = {
  id: 't1', file: 'a.mp3', size: 1, title: 'A', artist: 'X', albumArtist: null, album: null, trackNo: null, discNo: null,
  year: null, genre: null, duration: 180, art: null, playable: true, addedAt: 1000, plays: 2, lastPlayed: null, rating: 0,
};
const song = (extra: object = {}) => ({ file: 'a.mp3', title: 'A', artist: 'X', album: null, duration: 180, plays: 1, lastPlayed: null, rating: 0, addedAt: 1000, ...extra });
const file = (over: object) => JSON.stringify({ kind: BACKUP_KIND, version: 2, savedAt: 1, songs: [song()], playlists: [{ name: 'Mix', songs: [0] }], smart: [], ...over });
const rule = (value: string) => ({ name: 'Linked', match: 'all', rules: [{ field: 'playlist', op: 'in', value }], limit: null, sort: 'plays' });
const here = { tracks: [T], playlists: [], smart: [] };
const NOW = 2_000_000_000_000;

test.each([['p:5'], ['s:3'], ['p:-1'], ['banana']])('43bz: a smart rule pointing at list %s, which the file does not have, refuses the whole file', ref => {
  expect(() => restoreBackup(file({ smart: [rule(ref)] }), here, () => 'n', NOW)).toThrow(/damaged.*Nothing was changed/);
});

test('43bz: links the file does have, and "gone", restore normally', () => {
  const r = restoreBackup(file({ smart: [rule('p:0'), { ...rule('gone'), name: 'Other' }] }), here, () => `n${Math.random()}`, NOW);
  expect(r.smartAdded).toBe(2);
});

test('43bz: a smart playlist with a blank name refuses the file', () => {
  expect(() => restoreBackup(file({ smart: [{ ...rule('p:0'), name: '   ' }] }), here, () => 'n', NOW)).toThrow(/damaged/);
});

test('43cs: a play count wider than a safe number is not trusted, and the restore says it adjusted a song', () => {
  const r = restoreBackup(file({ songs: [song({ plays: 2 ** 60 })] }), here, () => 'n', NOW);
  expect(r.next.tracks[0].plays).toBe(2); // the phone's own count kept
  expect(r.adjusted).toBe(1);
});

test('43bz: clamped values are counted; a clean file adjusts nothing', () => {
  expect(restoreBackup(file({ songs: [song({ rating: 99, plays: -4 })] }), here, () => 'n', NOW).adjusted).toBe(1);
  expect(restoreBackup(file({}), here, () => 'n', NOW).adjusted).toBe(0);
});
