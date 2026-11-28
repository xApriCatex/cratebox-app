// The smart features added on top of the basics: new rule fields, minute limits, rules that point at other lists,
// skip counting, Forgotten favourites / Never played, smart shuffle, Clear Up Next, and backups that carry it all.
import { makeBackup, restoreBackup } from '../backup';
import { countSmart, forgottenFavourites, matches, neverPlayed, pointsAt, type Rule, runSmart, type Smart, type Track } from '../library';
import { clearUpcoming, EMPTY, mixFor, playList, smartMix } from '../queue';
import { describeSmart, ruleProblem, ruleText } from '../smart-words';
import { countsAsSkip } from '../sync';

const DAY = 86_400_000;
const NOW = 2_000_000_000_000;
let n = 0;
const T = (p: Partial<Track>): Track => ({
  id: `t${++n}`, file: `x${n}.mp3`, size: 1, title: `Song ${n}`, artist: null, albumArtist: null, album: null, trackNo: null,
  discNo: null, year: null, genre: null, duration: 180, art: null, playable: true, addedAt: NOW - 400 * DAY, plays: 0, lastPlayed: null,
  rating: 0, ...p,
});
const S = (rules: Rule[], p: Partial<Smart> = {}): Smart => ({ id: 's', name: 'S', match: 'all', rules, limit: null, sort: 'title', ...p });
const ids = (ts: Track[]) => ts.map(t => t.id);

describe('new rule fields', () => {
  test('title, folder and format', () => {
    const a = T({ title: 'Live at Leeds', file: 'Rock/Who/live.FLAC' }), b = T({ title: 'Studio', file: 'top.mp3' }), c = T({ file: 'Old/x.aif' });
    const run = (r: Rule) => ids(runSmart([a, b, c], S([r]), NOW));
    expect(run({ field: 'title', op: 'contains', value: 'live' })).toEqual([a.id]);
    expect(run({ field: 'folder', op: 'startsWith', value: 'rock' })).toEqual([a.id]);
    expect(run({ field: 'format', op: 'is', value: '.flac' })).toEqual([a.id]);
    expect(run({ field: 'format', op: 'is', value: 'aiff' })).toEqual([c.id]); // .aif and .aiff are one format
    expect(run({ field: 'format', op: 'isNot', value: 'mp3' }).sort()).toEqual([a.id, c.id].sort());
  });

  test('length in minutes, unknown length never matches', () => {
    const short = T({ duration: 120 }), long = T({ duration: 600 }), unknown = T({ duration: null });
    expect(ids(runSmart([short, long, unknown], S([{ field: 'length', op: 'atMost', value: 6 }]), NOW))).toEqual([short.id]);
    expect(ids(runSmart([short, long, unknown], S([{ field: 'length', op: 'atLeast', value: 6 }]), NOW))).toEqual([long.id]);
  });

  test('skips and last skipped', () => {
    const a = T({ skips: 4, lastSkipped: NOW - 5 * DAY }), b = T({ skips: 1, lastSkipped: NOW - 90 * DAY }), c = T({});
    const run = (r: Rule) => ids(runSmart([a, b, c], S([r]), NOW)).sort();
    expect(run({ field: 'skips', op: 'atLeast', value: 3 })).toEqual([a.id]);
    expect(run({ field: 'skipped', op: 'withinDays', value: 30 })).toEqual([a.id]);
    expect(run({ field: 'skipped', op: 'notWithinDays', value: 30 })).toEqual([b.id, c.id].sort());
    expect(run({ field: 'skipped', op: 'never', value: 30 })).toEqual([c.id]);
  });

  test('unrated is rating is 0', () => {
    const a = T({ rating: 0 }), b = T({ rating: 3 });
    expect(ids(runSmart([a, b], S([{ field: 'rating', op: 'is', value: 0 }]), NOW))).toEqual([a.id]);
  });
});

describe('limits', () => {
  test('a minutes limit fills up to the cap and skips what would overflow', () => {
    const a = T({ title: 'A', duration: 30 * 60 }), b = T({ title: 'B', duration: 40 * 60 }), c = T({ title: 'C', duration: 20 * 60 });
    const s = S([], { limit: 60, limitBy: 'minutes' });
    expect(ids(runSmart([a, b, c], s, NOW))).toEqual([a.id, c.id]);
    expect(countSmart([a, b, c], s, NOW)).toBe(2);
  });

  test('a songs limit still counts songs', () => {
    const ts = [T({}), T({}), T({})];
    expect(countSmart(ts, S([], { limit: 2 }), NOW)).toBe(2);
  });

  test('least recently played first: never-played, then oldest', () => {
    const old = T({ plays: 1, lastPlayed: NOW - 50 * DAY }), recent = T({ plays: 1, lastPlayed: NOW - DAY }), never = T({});
    expect(ids(runSmart([recent, old, never], S([], { sort: 'leastRecent' }), NOW))).toEqual([never.id, old.id, recent.id]);
  });
});

describe('rules that point at other lists', () => {
  const a = T({ rating: 5 }), b = T({ rating: 2 }), c = T({ rating: 5 });
  const ctx = (smart: Smart[]) => ({ playlists: [{ id: 'p1', items: [a.id, b.id] }], smart });

  test('in and not in a playlist', () => {
    expect(ids(runSmart([a, b, c], S([{ field: 'playlist', op: 'in', value: 'p1' }]), NOW, Math.random, ctx([])))).toEqual([a.id, b.id]);
    expect(ids(runSmart([a, b, c], S([{ field: 'playlist', op: 'notIn', value: 'p1' }]), NOW, Math.random, ctx([])))).toEqual([c.id]);
  });

  test('in another smart playlist, with its limit applied', () => {
    const faves = S([{ field: 'rating', op: 'atLeast', value: 4 }], { id: 'f', limit: 1 });
    const s = S([{ field: 'playlist', op: 'in', value: 'f' }]);
    expect(runSmart([a, b, c], s, NOW, Math.random, ctx([faves, s]))).toHaveLength(1);
  });

  test('a loop counts as an empty list instead of hanging', () => {
    const x = S([{ field: 'playlist', op: 'in', value: 'y' }], { id: 'x' });
    const y = S([{ field: 'playlist', op: 'notIn', value: 'x' }], { id: 'y' });
    expect(() => runSmart([a, b, c], x, NOW, Math.random, ctx([x, y]))).not.toThrow();
    expect(pointsAt([x, y], 'y', 'x')).toBe(true);
    expect(pointsAt([x, y], 'p1', 'x')).toBe(false);
  });

  test('a random limited list is the same songs everywhere in one run', () => {
    const many = Array.from({ length: 30 }, () => T({}));
    const b = S([], { id: 'b', sort: 'random', limit: 1 });
    const c = S([{ field: 'playlist', op: 'in', value: 'b' }], { id: 'c' });
    const top = S([{ field: 'playlist', op: 'in', value: 'b' }, { field: 'playlist', op: 'notIn', value: 'c' }], { id: 'top' });
    for (let i = 0; i < 20; i++) expect(runSmart(many, top, NOW, Math.random, { playlists: [], smart: [b, c, top] })).toEqual([]);
  });

  test('a deleted list matches nothing', () => {
    expect(runSmart([a, b, c], S([{ field: 'playlist', op: 'in', value: 'gone' }]), NOW, Math.random, ctx([]))).toEqual([]);
    expect(matches(a, { field: 'playlist', op: 'in', value: 'p1' }, NOW)).toBe(false); // no lists passed
  });
});

describe('words', () => {
  test('new rules read as plain sentences', () => {
    expect(ruleText({ field: 'rating', op: 'is', value: 0 })).toBe('Not rated');
    expect(ruleText({ field: 'skips', op: 'atLeast', value: 3 })).toBe('Skipped at least 3 times');
    expect(ruleText({ field: 'skipped', op: 'never', value: 30 })).toBe('Never skipped');
    expect(ruleText({ field: 'length', op: 'atMost', value: 1 })).toBe('At most 1 minute long');
    expect(ruleText({ field: 'playlist', op: 'in', value: 'p' }, () => 'Road trip')).toBe('On “Road trip”');
    expect(ruleText({ field: 'playlist', op: 'notIn', value: 'p' })).toBe('Not on a list that was deleted');
  });

  test('describeSmart says the limit and what is picked first', () => {
    expect(describeSmart(S([], { limit: 60, limitBy: 'minutes', sort: 'random' }))).toBe('Every song · up to 60 minutes, random first');
    expect(describeSmart(S([], { limit: 25, sort: 'title' }))).toBe('Every song · up to 25 songs');
  });

  test('problems are caught before saving', () => {
    expect(ruleProblem({ field: 'playlist', op: 'in', value: '' })).toMatch(/Pick a playlist/);
    expect(ruleProblem({ field: 'title', op: 'contains', value: '  ' })).toMatch(/Type what/);
    expect(ruleProblem({ field: 'length', op: 'atMost', value: 6 })).toBeNull();
  });
});

describe('ready-made lists', () => {
  test('never played: playable songs with no plays, newest first', () => {
    const old = T({ addedAt: 1 }), fresh = T({ addedAt: 5 }), played = T({ plays: 1 }), gone = T({ playable: false });
    expect(ids(neverPlayed([old, fresh, played, gone]))).toEqual([fresh.id, old.id]);
  });

  test('forgotten favourites: loved songs not heard for 60 days', () => {
    const loved = T({ rating: 5, plays: 2, lastPlayed: NOW - 90 * DAY });
    const heavy = T({ plays: 9, lastPlayed: NOW - 70 * DAY });
    const lovedRecent = T({ rating: 5, lastPlayed: NOW - 3 * DAY });
    const lovedNever = T({ rating: 4 });
    const meh = T({ plays: 1, lastPlayed: NOW - 200 * DAY });
    expect(ids(forgottenFavourites([heavy, meh, lovedRecent, loved, lovedNever], NOW))).toEqual([loved.id, lovedNever.id, heavy.id]);
  });
});

describe('smart shuffle', () => {
  const info = (artist: Record<string, string>, last: Record<string, number> = {}, out: string[] = []) => ({
    artist: (id: string) => artist[id] ?? '', lastPlayed: (id: string) => last[id] ?? null, noShuffle: (id: string) => out.includes(id),
  });

  test('spreads artists apart when it can', () => {
    const artist: Record<string, string> = {};
    const all = ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3'];
    for (const id of all) artist[id] = id[0];
    for (let seed = 0; seed < 20; seed++) {
      let x = seed + 1;
      const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
      const out = smartMix(all, info(artist), NOW, rnd);
      expect(out.slice().sort()).toEqual(all.slice().sort());
      for (let i = 1; i < out.length; i++) expect(artist[out[i]]).not.toBe(artist[out[i - 1]]);
    }
  });

  test('songs heard in the last two days go last; left-out songs are dropped', () => {
    const out = smartMix(['a', 'b', 'c', 'd'], info({ a: 'x', b: 'y', c: 'z', d: 'w' }, { a: NOW - DAY }, ['d']), NOW);
    expect(out).toHaveLength(3);
    expect(out[2]).toBe('a');
  });

  test('spreading artists never pulls a recently heard song ahead of a fresh one', () => {
    for (let i = 0; i < 20; i++) {
      const out = smartMix(['a1', 'a2', 'b'], info({ a1: 'A', a2: 'A', b: 'B' }, { b: NOW - DAY }), NOW);
      expect(out[2]).toBe('b');
    }
  });

  test('a list made only of left-out songs still plays', () => {
    expect(smartMix(['a', 'b'], info({}, {}, ['a', 'b']), NOW).sort()).toEqual(['a', 'b']);
  });

  test('mixFor reads the library', () => {
    const a = T({ noShuffle: true }), b = T({}), c = T({});
    expect(mixFor([a, b, c], NOW)([a.id, b.id, c.id]).sort()).toEqual([b.id, c.id].sort());
  });
});

describe('queue and skips', () => {
  test('Clear Up Next keeps what is playing and what was played', () => {
    const q = playList(EMPTY, ['a', 'b', 'c', 'd'], 1);
    const c = clearUpcoming(q);
    expect(c.order).toEqual(['a', 'b']);
    expect(c.at).toBe(1);
    expect(clearUpcoming(EMPTY)).toBe(EMPTY);
  });

  test('a skip is 2 to 20 seconds of listening', () => {
    expect(countsAsSkip(1)).toBe(false);
    expect(countsAsSkip(2)).toBe(true);
    expect(countsAsSkip(19.9)).toBe(true);
    expect(countsAsSkip(20)).toBe(false);
  });
});

describe('backup v2', () => {
  test('skips, shuffle choice and list rules survive, and restoring twice adds nothing', () => {
    const a = T({ skips: 3, lastSkipped: NOW - DAY, noShuffle: true }), b = T({ rating: 4 });
    const d = {
      tracks: [a, b],
      playlists: [{ id: 'p1', name: 'Road', items: [a.id], createdAt: 1, updatedAt: 1 }],
      smart: [
        S([{ field: 'playlist', op: 'in', value: 'p1' }], { id: 'x', name: 'From road' }),
        S([{ field: 'playlist', op: 'notIn', value: 'x' }], { id: 'y', name: 'Not from road' }),
      ],
    };
    const text = makeBackup(d, NOW);
    expect(text).not.toContain('"p1"');

    // A new phone: same songs, no history, no lists.
    const fresh = { tracks: [{ ...a, id: 'A', skips: 0, lastSkipped: null, noShuffle: false }, { ...b, id: 'B', rating: 0 }], playlists: [], smart: [] };
    let k = 0;
    const r = restoreBackup(text, fresh, () => `n${++k}`, NOW);
    const A = r.next.tracks.find(t => t.id === 'A')!;
    expect(A).toMatchObject({ skips: 3, lastSkipped: NOW - DAY, noShuffle: true });
    const road = r.next.playlists.find(p => p.name === 'Road')!;
    const x = r.next.smart.find(s => s.name === 'From road')!;
    const y = r.next.smart.find(s => s.name === 'Not from road')!;
    expect(x.rules[0]).toMatchObject({ field: 'playlist', value: road.id });
    expect(y.rules[0]).toMatchObject({ field: 'playlist', value: x.id });
    expect(ids(runSmart(r.next.tracks, x, NOW, Math.random, r.next))).toEqual(['A']);

    const again = restoreBackup(text, r.next, () => `m${++k}`, NOW);
    expect(again.playlistsAdded + again.smartAdded).toBe(0);
    expect(again.next.smart).toHaveLength(2);
    expect(again.next.tracks.find(t => t.id === 'A')!.skips).toBe(3);
  });

  test('a rule pointing at a different list of the same name is not taken for the one already here', () => {
    const a = T({ plays: 1 }), b = T({ plays: 1 });
    const mine = { tracks: [a, b], playlists: [{ id: 'r1', name: 'Road', items: [a.id], createdAt: 1, updatedAt: 1 }],
      smart: [S([{ field: 'playlist', op: 'in', value: 'r1' }], { id: 'x', name: 'From road' })] };
    const theirs = { tracks: [a, b], playlists: [{ id: 'r9', name: 'Road', items: [b.id], createdAt: 1, updatedAt: 1 }],
      smart: [S([{ field: 'playlist', op: 'in', value: 'r9' }], { id: 'z', name: 'From road' })] };
    let k = 0;
    const r = restoreBackup(makeBackup(theirs, NOW), mine, () => `q${++k}`, NOW);
    const copy = r.next.playlists.find(p => p.name !== 'Road')!;
    expect(r.smartAdded).toBe(1);
    expect(r.next.smart.find(s => s.id !== 'x')!.rules[0]).toMatchObject({ value: copy.id });
  });
});
