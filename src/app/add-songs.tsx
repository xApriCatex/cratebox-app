// Tick songs from the library to put on a playlist. Opened from a playlist's ⋯ menu.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { attempt } from '@/components/attempt';
import { Missing } from '@/components/detail';
import { Art, Icon } from '@/components/music';
import { Field } from '@/components/ui';
import { coverSeed } from '@/lib/blank-cover';
import { useHeaderAction } from '@/lib/header';
import { artistOf, search, sortSongs } from '@/lib/library';
import { addToPlaylist, setFlash, useData } from '@/lib/store';
import { F, S, themed, useC } from '@/theme';

export default function AddSongs() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const st = useSt();
  const c = useC();
  const { tracks, playlists } = useData();
  const p = playlists.find(x => x.id === id);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  // Ticks on songs a scan has since removed drop out, so the count and the save only cover songs that are here.
  const live = useMemo(() => { const have = new Set(tracks.map(t => t.id)); return picked.filter(x => have.has(x)); }, [picked, tracks]);
  useHeaderAction('add-songs', done, live.length ? `Add ${live.length}` : 'Done');
  const all = useMemo(() => sortSongs(tracks), [tracks]);
  const shown = useMemo(() => (q.trim() ? search(tracks, q) : all), [tracks, all, q]);
  const flip = (tid: string) => setPicked(ps => (ps.includes(tid) ? ps.filter(x => x !== tid) : [...ps, tid]));
  /** True once the job is done and the screen is closing, so a second tap before it closes adds nothing (header.ts). */
  function done(): boolean {
    if (!p || !live.length) { router.back(); return true; }
    if (!attempt(() => addToPlaylist(p.id, live), "Couldn't add the songs")) return false;
    setFlash(`Added ${live.length} ${live.length === 1 ? 'song' : 'songs'} to ${p.name}`);
    router.back();
    return true;
  }
  if (id && !p) return <><Stack.Screen options={{ title: 'Add songs' }} /><Missing text="This playlist isn't here. It may have been deleted." /></>;
  return (
    <>
      <Stack.Screen options={{
        title: p ? `Add to ${p.name}` : 'Add songs',
      }} />
      <FlatList style={st.screen} contentInsetAdjustmentBehavior="automatic" data={shown} keyExtractor={t => t.id} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 60 }}
        ListHeaderComponent={<View style={{ padding: S.m }}><Field value={q} onChangeText={setQ} placeholder="Find songs" autoCorrect={false}
          autoCapitalize="none" clearButtonMode="while-editing" accessibilityLabel="Find songs" /></View>}
        renderItem={({ item: t }) => {
          const on = picked.includes(t.id);
          return (
            <Pressable onPress={() => flip(t.id)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} aria-checked={on}
              accessibilityLabel={`${t.title}, ${artistOf(t)}`} style={({ pressed }) => [st.row, pressed && { backgroundColor: c.cardHigh }]}>
              <Art art={t.art} seed={coverSeed(t)} size={42} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={st.title} numberOfLines={1}>{t.title}</Text>
                <Text style={st.sub} numberOfLines={1}>{artistOf(t)}</Text>
              </View>
              <Icon name={on ? 'checkmark.circle.fill' : 'circle'} size={22} color={on ? c.accent : c.faint} />
            </Pressable>
          );
        }} />
    </>
  );
}

const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: S.m, paddingVertical: 6 },
  title: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, color: c.text },
  sub: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, color: c.muted },
}));
