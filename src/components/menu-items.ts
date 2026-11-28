// Every action sheet goes through this, so no two buttons show the same words. A screen's own item marked `replaces`
// (the queue's "Play next" that moves the song) takes the place of the general one with its label (the song menu's
// "Play next" that adds another copy). Two different choices that happen to share a name (two playlists both called
// Road) are both kept, numbered "Road", "Road (2)", so each can still be picked.
export function onePerLabel<T extends { label: string; replaces?: boolean }>(items: readonly T[]): T[] {
  const out: T[] = [];
  for (const it of items) {
    const i = it.replaces ? out.findIndex(x => x.label === it.label) : -1;
    if (i >= 0) { out[i] = it; continue; }
    let label = it.label;
    for (let n = 2; out.some(x => x.label === label); n++) label = `${it.label} (${n})`;
    out.push(label === it.label ? it : { ...it, label });
  }
  return out;
}
