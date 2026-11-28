// Pick the playlist a song (or several) goes on. Opened from any song's menu.
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { attempt } from '@/components/attempt';
import { Missing } from '@/components/detail';
import { Icon, newPlaylist } from '@/components/music';
import { Muted } from '@/components/ui';
import { byKey } from '@/lib/library';
import { addToPlaylist, getData, setFlash, useData } from '@/lib/store';
import { F, S, themed, useC } from '@/theme';

export default function AddToPlaylist() {
  const { ids = '' } = useLocalSearchParams<{ ids: string }>();
  const st = useSt();
  const c = useC();
  const { playlists, tracks } = useData();
  // Only songs that are in the library: a mistyped or old link never puts a dead entry on a list.
  const songIds = useMemo(() => { const have = new Set(tracks.map(t => t.id)); return ids.split(',').filter(x => have.has(x)); }, [ids, tracks]);
  const lists = useMemo(() => playlists.slice().sort((a, b) => b.updatedAt - a.updatedAt || byKey(a.name, b.name)), [playlists]);
  const what = songIds.length === 1 ? 'the song' : `${songIds.length} songs`;

  const put = (id: string, name: string) => {
    if (attempt(() => addToPlaylist(id, songIds), "Couldn't add to the playlist")) {
      setFlash(`Added ${what} to ${name}`);
      router.back();
    }
  };

  if (!songIds.length) return <Missing text="That song isn't in your library any more." />;
  return (
    <FlatList style={st.screen} contentContainerStyle={st.list} data={lists} keyExtractor={p => p.id}
      ListHeaderComponent={
        <Pressable onPress={() => void newPlaylist(id => put(id, getName(id)))} accessibilityRole="button" accessibilityLabel="New playlist"
          style={({ pressed }) => [st.row, pressed && { backgroundColor: c.cardHigh }]}>
          <View style={st.tile}><Icon name="plus" size={20} color={c.accent} /></View>
          <Text style={[st.name, { color: c.accent }]}>New playlist…</Text>
        </Pressable>
      }
      ListEmptyComponent={<Muted style={{ padding: S.m }}>You have no playlists yet. Make one above and {what === 'the song' ? 'the song goes' : 'the songs go'} straight on it.</Muted>}
      renderItem={({ item: p }) => {
        const has = songIds.length === 1 && p.items.includes(songIds[0]);
        return (
          <Pressable onPress={() => put(p.id, p.name)} accessibilityRole="button" accessibilityLabel={`${p.name}${has ? ', already has this song' : ''}`}
            style={({ pressed }) => [st.row, pressed && { backgroundColor: c.cardHigh }]}>
            <View style={st.tile}><Icon name="music.note.list" size={20} color={c.muted} /></View>
            <View style={{ flex: 1 }}>
              <Text style={st.name} numberOfLines={1}>{p.name}</Text>
              <Text style={st.sub}>{p.items.length} {p.items.length === 1 ? 'song' : 'songs'}{has ? ' · already on it' : ''}</Text>
            </View>
          </Pressable>
        );
      }} />
  );
}

// newPlaylist hands back only the id; the name comes from the store, which already has it.
const getName = (id: string) => getData().playlists.find(p => p.id === id)?.name ?? 'the playlist';

const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  list: { paddingVertical: S.s },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: S.m, paddingVertical: 6 },
  tile: { width: 46, height: 46, borderRadius: 6, backgroundColor: c.cardHigh, alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, fontWeight: '600', color: c.text },
  sub: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, color: c.muted },
}));
