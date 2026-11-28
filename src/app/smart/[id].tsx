import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { attempt } from '@/components/attempt';
import { confirm, menu } from '@/components/confirm';
import { DetailHeader, Missing } from '@/components/detail';
import { SongList } from '@/components/music';
import { Muted } from '@/components/ui';
import { describeSmart } from '@/lib/smart-words';
import { runSmart } from '@/lib/library';
import { useClock } from '@/lib/clock';
import { useHeaderAction } from '@/lib/header';
import { usePro } from '@/lib/pro';
import { createPlaylist, deleteSmart, setFlash, useData } from '@/lib/store';

/** A smart playlist: the songs that match its rules right now. Anyone can play or delete one; changing the rules needs Pro. */
export default function SmartPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { smart, tracks, playlists } = useData();
  const { pro } = usePro();
  const s = smart.find(x => x.id === id);
  useHeaderAction('smart', more, s ? 'Smart playlist options' : null);
  // Date rules are worked out against this moment (clock.ts); random order is drawn again only when it moves.
  const opened = useClock();
  const list = useMemo(() => (s ? runSmart(tracks, s, opened, Math.random, { playlists, smart }) : []), [s, tracks, opened, playlists, smart]);
  const listName = (lid: string) => playlists.find(p => p.id === lid)?.name ?? smart.find(x => x.id === lid)?.name;
  if (!s) return <><Stack.Screen options={{ title: '' }} /><Missing text="This smart playlist isn't here. It may have been deleted." /></>;
  function more() {
    if (!s) return;
    menu(s.name, [
    { label: pro ? 'Edit rules…' : 'Edit rules (Pro)…', run: () => router.push(pro ? { pathname: '/smart-edit', params: { id: s.id } } : '/pro') },
    // A frozen copy: the songs as they are now, kept even when the rules would pick others later.
    { label: 'Save as a regular playlist', run: () => {
      if (!list.length) { setFlash('No songs to save yet'); return; }
      if (attempt(() => createPlaylist(`${s.name} (${new Date(opened).toLocaleDateString()})`, list.map(t => t.id)), "Couldn't save")) setFlash(`Saved ${list.length} songs as a playlist`);
    } },
    { label: 'Delete smart playlist…', danger: true, run: async () => {
      if (!(await confirm(`Delete "${s.name}"?`, 'Only the rules go. Your songs stay in your library.', 'Delete'))) return;
      if (attempt(() => deleteSmart(s.id), "Couldn't delete")) { setFlash(`Deleted ${s.name}`); router.back(); }
    } },
    ]);
  }
  return (
    <>
      <SongList tracks={list} header={<DetailHeader title={s.name} sub={describeSmart(s, listName)} tracks={list} />}
        empty={<Muted style={{ padding: 16, textAlign: 'center' }}>No songs match these rules yet.</Muted>} />
    </>
  );
}
