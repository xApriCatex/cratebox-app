import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { attempt } from '@/components/attempt';
import { ask, confirm, menu } from '@/components/confirm';
import { DetailHeader, Missing } from '@/components/detail';
import { SongList } from '@/components/music';
import { Muted } from '@/components/ui';
import type { Track } from '@/lib/library';
import { useHeaderAction } from '@/lib/header';
import { deletePlaylist, movePlaylistItem, removeFromPlaylist, renamePlaylist, setFlash, useData } from '@/lib/store';

/** One of your playlists. Songs are moved and removed from each song's menu (touch and hold, or the … button). */
export default function PlaylistPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { playlists, tracks } = useData();
  const p = playlists.find(x => x.id === id);
  useHeaderAction('playlist', more, p ? 'Playlist options' : null);
  const byId = useMemo(() => new Map(tracks.map(t => [t.id, t])), [tracks]);
  // Keep each song's place in the playlist, so Remove and Move act on that copy even when a song is on it twice.
  const rows = useMemo(() => (p?.items ?? []).map((tid, at) => ({ t: byId.get(tid), at })).filter((r): r is { t: Track; at: number } => !!r.t), [p, byId]);
  if (!p) return <><Stack.Screen options={{ title: '' }} /><Missing text="This playlist isn't here. It may have been deleted." /></>;
  const list = rows.map(r => r.t);
  const last = p.items.length - 1;

  function more() {
    if (!p) return;
    menu(p.name, [
    { label: 'Add songs…', run: () => router.push({ pathname: '/add-songs', params: { id: p.id } }) },
    { label: 'Rename…', run: async () => { const n = await ask('Rename playlist', '', 'Rename', p.name); if (n !== null) attempt(() => renamePlaylist(p.id, n), "Couldn't rename"); } },
    { label: 'Delete playlist…', danger: true, run: async () => {
      if (!(await confirm(`Delete "${p.name}"?`, 'The songs stay in your library. Only the playlist goes.', 'Delete'))) return;
      if (attempt(() => deletePlaylist(p.id), "Couldn't delete")) { setFlash(`Deleted ${p.name}`); router.back(); }
    } },
    ]);
  }

  return (
    <>
      <SongList tracks={list}
        extraFor={(_, i) => {
          // The song the menu opened on goes along, so a playlist changed meanwhile (a scan) moves nothing by mistake.
          const { at, t } = rows[i];
          return [
            ...(at > 0 ? [{ label: 'Move up', run: () => { attempt(() => movePlaylistItem(p.id, at, at - 1, t.id)); } }] : []),
            ...(at < last ? [{ label: 'Move down', run: () => { attempt(() => movePlaylistItem(p.id, at, at + 1, t.id)); } }] : []),
            ...(at > 0 ? [{ label: 'Move to top', run: () => { attempt(() => movePlaylistItem(p.id, at, 0, t.id)); } }] : []),
            { label: 'Remove from this playlist', run: () => { attempt(() => removeFromPlaylist(p.id, at, t.id)); } },
          ];
        }}
        header={<DetailHeader title={p.name} art={list.find(t => t.art)?.art ?? null} tracks={list} />}
        empty={<Muted style={{ padding: 16, textAlign: 'center' }}>No songs yet. Tap ⋯ and choose Add songs, or touch and hold any song in your library and choose Add to a playlist.</Muted>} />
    </>
  );
}
