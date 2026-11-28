import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { DetailHeader } from '@/components/detail';
import { SongList } from '@/components/music';
import { Muted } from '@/components/ui';
import { albumOrder, artistSongs, byKey, type Track } from '@/lib/library';
import { useData } from '@/lib/store';

/** An artist's songs, album by album (newest album first), loose songs last. */
export default function ArtistPage() {
  const { name } = useLocalSearchParams<{ name: string }>();
  const { tracks } = useData();
  const list = useMemo(() => {
    const mine = artistSongs(tracks, name ?? '');
    const byAlbum = new Map<string, Track[]>();
    for (const t of mine) { const k = t.album ?? ''; byAlbum.set(k, [...(byAlbum.get(k) ?? []), t]); }
    return Array.from(byAlbum, ([album, ts]) => ({ album, ts: albumOrder(ts), year: ts.find(t => t.year)?.year ?? 0 }))
      .sort((a, b) => (a.album ? 0 : 1) - (b.album ? 0 : 1) || b.year - a.year || byKey(a.album, b.album))
      .flatMap(g => g.ts);
  }, [tracks, name]);
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <SongList tracks={list} sub={t => t.album ?? 'Single'}
        header={<DetailHeader title={name ?? ''} art={list.find(t => t.art)?.art ?? null} tracks={list} />}
        empty={<Muted style={{ padding: 16 }}>No songs by this artist are left in your library.</Muted>} />
    </>
  );
}
