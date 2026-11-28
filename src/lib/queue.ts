// The play queue as plain data: what plays now, what plays next, shuffle and repeat. The player (player.native.ts)
// only mirrors this onto the iPhone's audio engine, so every rule here is tested without a phone (queue.test.ts).
import { artistOf, type Track } from './library';

export type Repeat = 'off' | 'all' | 'one';

export type Queue = {
  /** Track ids in the order they will play (already shuffled when shuffle is on). */
  order: string[];
  /** Position in `order` of the track playing now; -1 when the queue is empty. */
  at: number;
  /** The order before shuffling, so turning shuffle off goes back to the album or playlist order. */
  original: string[];
  shuffle: boolean;
  repeat: Repeat;
  /** How many tracks right after `at` were put there with "Play next": the next "Play next" goes after them. */
  nextCount: number;
};

export const EMPTY: Queue = { order: [], at: -1, original: [], shuffle: false, repeat: 'off', nextCount: 0 };

export const current = (q: Queue): string | null => (q.at >= 0 && q.at < q.order.length ? q.order[q.at] : null);

/** Fisher-Yates with an injectable random source, so tests are repeatable. */
export function shuffled<T>(xs: readonly T[], rnd: () => number = Math.random): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Puts a list in shuffled order. The player passes the smart mix; tests and the default use a plain shuffle. */
export type Mix = (ids: readonly string[]) => string[];

export type MixInfo = { artist: (id: string) => string; lastPlayed: (id: string) => number | null; noShuffle: (id: string) => boolean };

/** Songs heard in the last two days go to the back of a shuffle. */
export const RECENT_MS = 2 * 86_400_000;
/** How far ahead the artist spread looks for a song by someone else (keeps a 10,000-song shuffle instant). */
const LOOK = 300;

/**
 * Smart shuffle, the one complaint every player gets ("it keeps playing the same songs", "three by one artist in a row"):
 * songs marked "Don't play in shuffle" are left out, songs heard in the last two days go to the back, and the same
 * artist doesn't come round again until up to four others have played, wherever the list allows it.
 */
export function smartMix(ids: readonly string[], info: MixInfo, now: number, rnd: () => number = Math.random): string[] {
  const allowed = ids.filter(id => !info.noShuffle(id));
  const pool = allowed.length ? allowed : ids.slice(); // a list made only of left-out songs still shuffles
  const fresh: string[] = [];
  const recent: string[] = [];
  for (const id of pool) { const lp = info.lastPlayed(id); (lp !== null && now - lp < RECENT_MS ? recent : fresh).push(id); }
  // Each group is spread on its own, so spreading never pulls a song heard yesterday ahead of one not heard lately.
  return [...spread(shuffled(fresh, rnd), info.artist), ...spread(shuffled(recent, rnd), info.artist)];
}

function spread(order: string[], artistOf: (id: string) => string): string[] {
  const gap = Math.min(4, new Set(order.map(artistOf)).size - 1);
  if (gap <= 0) return order;
  for (let i = 1; i < order.length; i++) {
    const near = new Set(order.slice(Math.max(0, i - gap), i).map(artistOf));
    if (!near.has(artistOf(order[i]))) continue;
    const end = Math.min(order.length, i + LOOK);
    for (let j = i + 1; j < end; j++) {
      if (near.has(artistOf(order[j]))) continue;
      // Move it up to i by shifting only the songs in between (splice on a 10,000-song list would be slow).
      const x = order[j];
      for (let k = j; k > i; k--) order[k] = order[k - 1];
      order[i] = x;
      break;
    }
  }
  return order;
}

/** The smart shuffle over the library as it is now (what the player passes to every shuffle). */
export function mixFor(tracks: readonly Track[], now = Date.now()): Mix {
  const m = new Map(tracks.map(t => [t.id, t]));
  return ids => smartMix(ids, {
    artist: id => { const t = m.get(id); return t ? artistOf(t) : ''; },
    lastPlayed: id => m.get(id)?.lastPlayed ?? null,
    noShuffle: id => !!m.get(id)?.noShuffle,
  }, now);
}

/** Start playing a list at one of its tracks. With shuffle on, that track plays first and the rest follow in a random order. */
/**
 * The songs that can play, and where the tapped one is among them: the tapped copy of a song that is on a list twice,
 * not its first copy. A tapped song that can't play starts at the next one that can.
 */
export function keepPlayable(ids: readonly string[], start: number, ok: (id: string) => boolean): { ids: string[]; at: number } {
  const out: string[] = [];
  let at = -1;
  ids.forEach((id, i) => { if (ok(id)) { if (at < 0 && i >= start) at = out.length; out.push(id); } });
  return { ids: out, at: at < 0 ? 0 : at };
}

export function playList(q: Queue, ids: readonly string[], start: number, rnd: () => number = Math.random, mix?: Mix): Queue {
  if (!ids.length) return { ...q, order: [], original: [], at: -1, nextCount: 0 };
  const s = Math.min(Math.max(0, Math.floor(start)), ids.length - 1);
  const original = ids.slice();
  if (!q.shuffle) return { ...q, order: original, original, at: s, nextCount: 0 };
  const others = original.filter((_, i) => i !== s);
  const rest = mix ? mix(others) : shuffled(others, rnd);
  return { ...q, order: [original[s], ...rest], original, at: 0, nextCount: 0 };
}

/** Shuffle everything given, starting from a random track ("Shuffle all"). */
export function shuffleAll(q: Queue, ids: readonly string[], rnd: () => number = Math.random, mix?: Mix): Queue {
  const order = mix ? mix(ids) : shuffled(ids, rnd);
  return { ...q, shuffle: true, order, original: ids.slice(), at: order.length ? 0 : -1, nextCount: 0 };
}

/** "Play next": right after the current track and after anything else already put there with Play next. */
export function playNext(q: Queue, id: string): Queue {
  if (q.at < 0) return { ...q, order: [id], original: [id], at: 0, nextCount: 0 };
  const pos = q.at + 1 + q.nextCount;
  const order = [...q.order.slice(0, pos), id, ...q.order.slice(pos)];
  return { ...q, order, original: [...q.original, id], nextCount: q.nextCount + 1 };
}

/** "Add to queue": at the very end. */
export function addToQueue(q: Queue, id: string): Queue {
  if (q.at < 0) return { ...q, order: [id], original: [id], at: 0, nextCount: 0 };
  return { ...q, order: [...q.order, id], original: [...q.original, id] };
}

/** Remove one entry (by its position). Removing the playing track moves on to the one after it. */
export function removeAt(q: Queue, i: number): Queue {
  if (i < 0 || i >= q.order.length) return q;
  const order = q.order.filter((_, k) => k !== i);
  const id = q.order[i];
  const oi = q.original.indexOf(id);
  const original = oi >= 0 ? q.original.filter((_, k) => k !== oi) : q.original;
  let at = q.at;
  let nextCount = q.nextCount;
  if (i < q.at) at--;
  else if (i > q.at && i <= q.at + q.nextCount) nextCount--;
  else if (i === q.at) { nextCount = Math.max(0, nextCount - 1); if (at >= order.length) at = order.length - 1; }
  return { ...q, order, original, at: order.length ? at : -1, nextCount: order.length ? nextCount : 0 };
}

/** Drag an upcoming entry to a new place. The playing track stays playing wherever it ends up. */
export function move(q: Queue, from: number, to: number): Queue {
  if (from === to || from < 0 || to < 0 || from >= q.order.length || to >= q.order.length) return q;
  const order = q.order.slice();
  const [x] = order.splice(from, 1);
  order.splice(to, 0, x);
  let at = q.at;
  if (from === q.at) at = to;
  else if (from < q.at && to >= q.at) at--;
  else if (from > q.at && to <= q.at) at++;
  return { ...q, order, at, nextCount: 0 };
}

/** Where the queue goes when a track finishes by itself. Null: stop (end of the list with repeat off). */
export function afterEnd(q: Queue): number | null {
  if (q.at < 0) return null;
  if (q.repeat === 'one') return q.at;
  if (q.at + 1 < q.order.length) return q.at + 1;
  return q.repeat === 'all' ? 0 : null;
}

/** The Next button: like a finished track, except "repeat one" still moves on (the user asked for the next song). */
export function next(q: Queue): number | null {
  if (q.at < 0) return null;
  if (q.at + 1 < q.order.length) return q.at + 1;
  return q.repeat === 'off' ? null : 0;
}

/** Previous: more than 3 seconds in restarts the song (what every player does); otherwise the one before. */
export function previous(q: Queue, seconds: number): number | 'restart' {
  if (seconds > 3 || q.at < 0) return 'restart';
  if (q.at > 0) return q.at - 1;
  return q.repeat === 'all' && q.order.length > 1 ? q.order.length - 1 : 'restart';
}

/** Moving to another position uses up the Play-next run before it. */
export function goTo(q: Queue, i: number): Queue {
  if (i < 0 || i >= q.order.length) return q;
  const passed = i > q.at ? Math.min(q.nextCount, i - q.at) : 0;
  return { ...q, at: i, nextCount: i > q.at ? Math.max(0, q.nextCount - passed) : 0 };
}

/** Turn shuffle on (the playing track stays, the rest is shuffled) or off (back to the original order, same track). */
export function setShuffle(q: Queue, on: boolean, rnd: () => number = Math.random, mix?: Mix): Queue {
  if (on === q.shuffle) return q;
  const cur = current(q);
  if (on) {
    const upcoming = q.order.slice(q.at + 1);
    const order = [...q.order.slice(0, q.at + 1), ...(mix ? mix(upcoming) : shuffled(upcoming, rnd))];
    return { ...q, shuffle: true, order, nextCount: 0 };
  }
  const order = q.original.slice();
  // A song can be on the list twice (A, B, A, C): go back to the same time it comes up, not its first, or B plays again.
  const nth = cur === null ? 0 : q.order.slice(0, q.at + 1).filter(id => id === cur).length;
  const places = order.flatMap((id, i) => (id === cur ? [i] : []));
  const at = cur === null || !places.length ? -1 : places[Math.min(nth, places.length) - 1];
  return { ...q, shuffle: false, order, at: at >= 0 ? at : order.length ? 0 : -1, nextCount: 0 };
}

/** "Clear upcoming": the playing song stays, everything after it goes, in one tap. */
export function clearUpcoming(q: Queue): Queue {
  if (q.at < 0) return q;
  const order = q.order.slice(0, q.at + 1);
  return { ...q, order, original: order.slice(), nextCount: 0 };
}

export const cycleRepeat = (r: Repeat): Repeat => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off');

/** Tracks deleted from the library leave every queue. */
export function dropMissing(q: Queue, exists: (id: string) => boolean): Queue {
  let out = q;
  for (let i = out.order.length - 1; i >= 0; i--) if (!exists(out.order[i])) out = removeAt(out, i);
  return { ...out, original: out.original.filter(exists) };
}
