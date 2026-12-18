// The cover shown when a file carries no artwork: one of twenty drawn record sleeves (tools/blank-covers.js), chosen from the
// album, or the artist when there is no album, so the same one always gets the same cover, on every screen and after every restart.
const COVERS = [
  require('../../assets/covers/0.jpg'),
  require('../../assets/covers/1.jpg'),
  require('../../assets/covers/2.jpg'),
  require('../../assets/covers/3.jpg'),
  require('../../assets/covers/4.jpg'),
  require('../../assets/covers/5.jpg'),
  require('../../assets/covers/6.jpg'),
  require('../../assets/covers/7.jpg'),
  require('../../assets/covers/8.jpg'),
  require('../../assets/covers/9.jpg'),
  require('../../assets/covers/10.jpg'),
  require('../../assets/covers/11.jpg'),
  require('../../assets/covers/12.jpg'),
  require('../../assets/covers/13.jpg'),
  require('../../assets/covers/14.jpg'),
  require('../../assets/covers/15.jpg'),
  require('../../assets/covers/16.jpg'),
  require('../../assets/covers/17.jpg'),
  require('../../assets/covers/18.jpg'),
  require('../../assets/covers/19.jpg'),
];

/** Which of the twenty: a plain string hash, so it never changes between launches or devices. */
export function blankCoverIndex(seed: string): number {
  let h = 2166136261;
  for (const ch of seed.trim().toLowerCase()) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) % COVERS.length;
}

export const blankCover = (seed: string): number => COVERS[blankCoverIndex(seed)];

/** What a song's blank cover is chosen from: its album, so a whole album matches; else its artist; else its own name. */
export const coverSeed = (t: { album?: string | null; artist?: string | null; title: string }): string => t.album || t.artist || t.title;
