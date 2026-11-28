import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { DetailHeader, Missing } from '@/components/detail';
import { SongList } from '@/components/music';
import { albums } from '@/lib/library';
import { useData } from '@/lib/store';

export default function AlbumPage() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const { tracks } = useData();
  const a = useMemo(() => albums(tracks).find(x => x.key === key), [tracks, key]);
  if (!a) return <><Stack.Screen options={{ title: '' }} /><Missing text="This album isn't in your library." /></>;
  const multiDisc = new Set(a.tracks.map(t => t.discNo ?? 1)).size > 1;
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <SongList tracks={a.tracks} numbered art={false}
        sub={t => [multiDisc ? `Disc ${t.discNo ?? 1}` : null, t.artist && t.artist !== a.artist ? t.artist : null].filter(Boolean).join(' · ')}
        header={<DetailHeader title={a.title} sub={a.year ? `${a.artist} · ${a.year}` : a.artist} art={a.art} tracks={a.tracks} />} />
    </>
  );
}
