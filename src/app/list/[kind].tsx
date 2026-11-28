import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { DetailHeader, Missing } from '@/components/detail';
import { SongList } from '@/components/music';
import { Muted } from '@/components/ui';
import { useClock } from '@/lib/clock';
import { forgottenFavourites, FORGOTTEN_DAYS, mostPlayed, neverPlayed, recentlyAdded, recentlyPlayed } from '@/lib/library';
import { useData } from '@/lib/store';

// Each list takes only the songs (and the moment, if it needs one): the moment is never mistaken for a list's length.
type Songs = Parameters<typeof recentlyAdded>[0];
const KINDS = {
  recent: { title: 'Recently added', make: (ts: Songs) => recentlyAdded(ts), empty: 'Songs you add show up here, newest first.' },
  most: { title: 'Most played', make: (ts: Songs) => mostPlayed(ts), empty: 'A song counts as played after half of it or four minutes. Play some music and it shows up here.' },
  played: { title: 'Recently played', make: (ts: Songs) => recentlyPlayed(ts), empty: 'Songs you have played show up here, latest first.' },
  forgotten: { title: 'Forgotten favourites', make: (ts: Songs, at: number) => forgottenFavourites(ts, at),
    empty: `Songs you rated 4 stars or more, or played 5 times or more, show up here once you haven't heard them for ${FORGOTTEN_DAYS} days.` },
  never: { title: 'Never played', make: (ts: Songs) => neverPlayed(ts), empty: "Every song in your library has been played at least once." },
} as const;

/** The free automatic lists. */
export default function AutoList() {
  const { kind } = useLocalSearchParams<{ kind: string }>();
  const k = Object.hasOwn(KINDS, kind ?? '') ? KINDS[kind as keyof typeof KINDS] : null;
  const { tracks } = useData();
  // "Not heard for 60 days" moves on with the calendar while the list is open (clock.ts).
  const at = useClock();
  const list = useMemo(() => (k ? k.make(tracks, at) : []), [tracks, k, at]);
  if (!k) return <><Stack.Screen options={{ title: '' }} /><Missing text="This list doesn't exist." /></>;
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <SongList tracks={list} sub={kind === 'most' ? t => `${t.plays} ${t.plays === 1 ? 'play' : 'plays'}${t.artist ? ` · ${t.artist}` : ''}` : undefined}
        header={<DetailHeader title={k.title} tracks={list} />} empty={<Muted style={{ padding: 16, textAlign: 'center' }}>{k.empty}</Muted>} />
    </>
  );
}
