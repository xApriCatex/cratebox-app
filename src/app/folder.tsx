import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { DetailHeader } from '@/components/detail';
import { SongList } from '@/components/music';
import { folders } from '@/lib/library';
import { useData } from '@/lib/store';

/** One folder as it sits in the Files app. */
export default function FolderPage() {
  const { path = '' } = useLocalSearchParams<{ path: string }>();
  const { tracks } = useData();
  const list = useMemo(() => folders(tracks).find(x => x.path === path)?.tracks ?? [], [tracks, path]);
  const name = path ? path.split('/').pop()! : 'Loose songs';
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <SongList tracks={list} header={<DetailHeader title={name} sub={path.includes('/') ? path : undefined} tracks={list} />} />
    </>
  );
}
