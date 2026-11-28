import {
  EMPTY, addToQueue, afterEnd, current, cycleRepeat, dropMissing, goTo, keepPlayable, move, next, playList, playNext, previous, removeAt,
  setShuffle, shuffleAll, type Queue,
} from '../queue';

/** A repeatable "random" source. */
function seeded(seed = 7) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}
const ids = ['a', 'b', 'c', 'd', 'e'];
const sameSet = (x: string[], y: string[]) => expect(x.slice().sort()).toEqual(y.slice().sort());

describe('queue', () => {
  test('play a list from a track', () => {
    const q = playList(EMPTY, ids, 2);
    expect(current(q)).toBe('c');
    expect(next(q)).toBe(3);
    expect(playList(EMPTY, [], 0).at).toBe(-1);
    expect(current(playList(EMPTY, ids, 99))).toBe('e');
  });

  test('with shuffle on, the chosen track plays first and every track is still there once', () => {
    const q = playList({ ...EMPTY, shuffle: true }, ids, 3, seeded());
    expect(current(q)).toBe('d');
    sameSet(q.order, ids);
    expect(q.original).toEqual(ids);
  });

  test('shuffle all', () => {
    const q = shuffleAll(EMPTY, ids, seeded(3));
    sameSet(q.order, ids);
    expect(q.shuffle).toBe(true);
    expect(q.at).toBe(0);
    expect(shuffleAll(EMPTY, [], seeded()).at).toBe(-1);
  });

  test('Play next goes after the current track and after earlier Play nexts, in the order chosen', () => {
    let q = playList(EMPTY, ids, 0);
    q = playNext(q, 'x');
    q = playNext(q, 'y');
    expect(q.order).toEqual(['a', 'x', 'y', 'b', 'c', 'd', 'e']);
    q = goTo(q, 1); // x plays; y is still "next"
    q = playNext(q, 'z');
    expect(q.order.slice(1, 4)).toEqual(['x', 'y', 'z']);
  });

  test('Play next / Add to queue on an empty queue starts it', () => {
    expect(current(playNext(EMPTY, 'q'))).toBe('q');
    expect(current(addToQueue(EMPTY, 'q'))).toBe('q');
    expect(addToQueue(playList(EMPTY, ids, 0), 'z').order.at(-1)).toBe('z');
  });

  test('removing tracks keeps the right one playing', () => {
    let q = playList(EMPTY, ids, 2);
    q = removeAt(q, 0);
    expect(current(q)).toBe('c');
    q = removeAt(q, q.at); // remove the playing track: the next one takes over
    expect(current(q)).toBe('d');
    q = removeAt(q, q.order.length - 1);
    q = removeAt(q, q.at); // removing the last remaining-after track moves back to the end
    expect(current(q)).toBe('b');
    expect(removeAt(q, 99)).toBe(q);
    let one = playList(EMPTY, ['a'], 0);
    one = removeAt(one, 0);
    expect(one.at).toBe(-1);
  });

  test('removing a Play-next track shortens the run', () => {
    let q = playNext(playNext(playList(EMPTY, ids, 0), 'x'), 'y');
    q = removeAt(q, 1);
    expect(q.nextCount).toBe(1);
    q = playNext(q, 'z');
    expect(q.order.slice(0, 4)).toEqual(['a', 'y', 'z', 'b']);
  });

  test('dragging keeps the playing track playing', () => {
    const q = playList(EMPTY, ids, 2);
    expect(current(move(q, 4, 0))).toBe('c');
    expect(current(move(q, 0, 4))).toBe('c');
    expect(current(move(q, 2, 4))).toBe('c');
    expect(move(q, 2, 4).order).toEqual(['a', 'b', 'd', 'e', 'c']);
    expect(move(q, 1, 1)).toBe(q);
  });

  test('end of a track, Next and Previous with each repeat mode', () => {
    const last = playList(EMPTY, ids, 4);
    expect(afterEnd(last)).toBeNull();
    expect(next(last)).toBeNull();
    expect(afterEnd({ ...last, repeat: 'all' })).toBe(0);
    expect(afterEnd({ ...last, repeat: 'one' })).toBe(4);
    expect(next({ ...last, repeat: 'one' })).toBe(0); // Next still moves on with repeat one
    expect(afterEnd(EMPTY)).toBeNull();

    const first = playList(EMPTY, ids, 0);
    expect(previous(first, 10)).toBe('restart');
    expect(previous(first, 1)).toBe('restart');
    expect(previous({ ...first, repeat: 'all' }, 1)).toBe(4);
    expect(previous(playList(EMPTY, ids, 3), 2)).toBe(2);
    expect(previous(EMPTY, 0)).toBe('restart');
  });

  test('shuffle on keeps what has played and the current track; off restores the order at the same song', () => {
    let q = playList(EMPTY, ids, 1);
    q = setShuffle(q, true, seeded(11));
    expect(q.order.slice(0, 2)).toEqual(['a', 'b']);
    sameSet(q.order, ids);
    q = goTo(q, 3);
    const playing = current(q);
    q = setShuffle(q, false);
    expect(q.order).toEqual(ids);
    expect(current(q)).toBe(playing);
    expect(setShuffle(q, false)).toBe(q);
  });

  test('repeat cycles off, all, one', () => {
    expect(cycleRepeat('off')).toBe('all');
    expect(cycleRepeat('all')).toBe('one');
    expect(cycleRepeat('one')).toBe('off');
  });

  test('deleted songs leave the queue; the current one is replaced by the next', () => {
    let q: Queue = playList(EMPTY, ids, 2);
    q = dropMissing(q, id => id !== 'c' && id !== 'a');
    expect(q.order).toEqual(['b', 'd', 'e']);
    expect(q.original).toEqual(['b', 'd', 'e']);
    expect(current(q)).toBe('d');
    expect(dropMissing(q, () => false).at).toBe(-1);
  });

  test('goTo ignores bad positions', () => {
    const q = playList(EMPTY, ids, 0);
    expect(goTo(q, -1)).toBe(q);
    expect(goTo(q, 5)).toBe(q);
  });
});

test('playing a song that is on a list twice starts at the copy tapped, skipping songs that cannot play', () => {
  const ok = (id: string) => id !== 'x';
  expect(keepPlayable(['a', 'b', 'a', 'c'], 2, ok)).toEqual({ ids: ['a', 'b', 'a', 'c'], at: 2 });
  expect(keepPlayable(['a', 'x', 'b', 'a'], 3, ok)).toEqual({ ids: ['a', 'b', 'a'], at: 2 });
  expect(keepPlayable(['a', 'x', 'b'], 1, ok)).toEqual({ ids: ['a', 'b'], at: 1 });
  expect(keepPlayable(['a', 'x'], 1, ok)).toEqual({ ids: ['a'], at: 0 });
});
