import { applyOps, countsAsPlay, syncOps, type Op } from '../sync';

const ids = (s: string) => s.split('');
/** Replays the steps and checks the playing song (if anchored) is never removed. */
function check(before: string, after: string, keep?: { from: number; to: number }) {
  const ops = syncOps(ids(before), ids(after), keep);
  expect(applyOps(ids(before), ops).join('')).toBe(after);
  if (keep && before[keep.from] === after[keep.to]) {
    let list = ids(before);
    let at = keep.from;
    for (const op of ops) {
      expect(op.kind).not.toBe('reset');
      if (op.kind === 'remove') { expect(op.at).not.toBe(at); if (op.at < at) at--; }
      if (op.kind === 'insert' && op.at <= at) at++;
      list = applyOps(list, [op]);
    }
    expect(list[at]).toBe(before[keep.from]);
    expect(at).toBe(keep.to);
  }
  return ops;
}

describe('syncOps', () => {
  test('no change, no steps', () => expect(check('abc', 'abc', { from: 1, to: 1 })).toEqual([]));
  test('play next inserts one song after the playing one', () =>
    expect(check('abcd', 'abxcd', { from: 1, to: 1 })).toEqual([{ kind: 'insert', at: 2, id: 'x' }] as Op[]));
  test('add to queue appends', () => expect(check('abc', 'abcz', { from: 0, to: 0 })).toHaveLength(1));
  test('removing a song before the playing one', () => { check('abcde', 'acde', { from: 2, to: 1 }); });
  test('moving songs around the playing one', () => { check('abcdef', 'ebcadf', { from: 2, to: 2 }); });
  test('shuffle turned on keeps the playing song', () => { check('abcdefgh', 'abcdhgfe', { from: 3, to: 3 }); });
  test('shuffle turned off: the playing song changes position', () => { check('dacbe', 'abcde', { from: 0, to: 3 }); });
  test('a new album replaces the list in one step', () => expect(syncOps(ids('abcdef'), ids('uvwxyz'))).toEqual([{ kind: 'reset', ids: ids('uvwxyz') }]));
  test('the same song twice in a row', () => { check('aab', 'aaab', { from: 1, to: 2 }); });
  test('empty to full and back', () => { check('', 'abc'); check('abc', ''); });
});

test('a play counts after half the song or four minutes', () => {
  expect(countsAsPlay(59, 120)).toBe(false);
  expect(countsAsPlay(60, 120)).toBe(true);
  expect(countsAsPlay(240, 3600)).toBe(true);
  expect(countsAsPlay(10, 0)).toBe(false);
});
