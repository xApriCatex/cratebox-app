// Turns the native playlist's current track list into the queue's, with as few insert/remove steps as possible and
// without ever removing the song that is playing (removing it would cut the music for a "Play next" or a reorder).
// Pure, so it is tested without a phone (sync.test.ts); player.native.ts applies the steps in order.

export type Op = { kind: 'remove'; at: number } | { kind: 'insert'; at: number; id: string } | { kind: 'reset'; ids: string[] };

/** Prefix/suffix trim, then remove the old middle and insert the new middle. Indices are absolute, applied in order. */
function plain(before: readonly string[], after: readonly string[], offset: number, ops: Op[]) {
  let s = 0;
  while (s < before.length && s < after.length && before[s] === after[s]) s++;
  let e = 0;
  while (e < before.length - s && e < after.length - s && before[before.length - 1 - e] === after[after.length - 1 - e]) e++;
  for (let i = before.length - e - 1; i >= s; i--) ops.push({ kind: 'remove', at: offset + i });
  for (let i = s; i < after.length - e; i++) ops.push({ kind: 'insert', at: offset + i, id: after[i] });
}

/** Inserts the iPhone's playlist handles one by one: each one rebuilds the list from the playing song on, so a few is fine
 * and 2,000 (a first tap in a big library) is millions of steps. Past this many, one fresh load is used instead. */
const MANY_INSERTS = 16;

/**
 * Steps that turn `before` into `after`. `keep` is the playing track: its position in `before` and in `after`; when
 * the same song sits at both, it is never removed. When the playing song is not kept and the steps would outnumber
 * simply loading the new list, or load an empty one song by song, one reset is returned instead (a whole new album
 * or playlist, the queue at launch).
 */
export function syncOps(before: readonly string[], after: readonly string[], keep?: { from: number; to: number }): Op[] {
  const ops: Op[] = [];
  const anchored = keep && keep.from >= 0 && keep.to >= 0 && before[keep.from] !== undefined && before[keep.from] === after[keep.to];
  if (anchored) {
    // Everything after the playing song first, so the indices before it stay valid; then everything before it.
    const tail: Op[] = [];
    plain(before.slice(keep.from + 1), after.slice(keep.to + 1), keep.from + 1, tail);
    const head: Op[] = [];
    plain(before.slice(0, keep.from), after.slice(0, keep.to), 0, head);
    ops.push(...tail, ...head);
  } else {
    plain(before, after, 0, ops);
  }
  const inserts = ops.filter(o => o.kind === 'insert').length;
  if (!anchored && ops.length && (before.length === 0 || ops.length > after.length + 1 || inserts > MANY_INSERTS)) return [{ kind: 'reset', ids: after.slice() }];
  return ops;
}

/** Applies steps to a plain list: what the native playlist does, for the tests. */
export function applyOps(list: readonly string[], ops: readonly Op[]): string[] {
  let out = list.slice();
  for (const op of ops) {
    if (op.kind === 'reset') out = op.ids.slice();
    else if (op.kind === 'remove') out.splice(op.at, 1);
    else out.splice(op.at, 0, op.id);
  }
  return out;
}

/** Half the song or four minutes, whichever comes first: when a listen counts as a play (the common scrobbling rule). */
export const countsAsPlay = (listened: number, duration: number) => duration > 0 && listened >= Math.min(duration / 2, 240);
/** A skip, as iTunes counts one: moved on after at least 2 and under 20 seconds of listening (a fumbled tap is not a skip). */
export const countsAsSkip = (listened: number) => listened >= 2 && listened < 20;
