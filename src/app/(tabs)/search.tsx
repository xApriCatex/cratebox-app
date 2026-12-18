// Search: songs, albums and artists as you type. Accents and case don't matter; words can come in any order.
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Art, SongList } from '@/components/music';
import { Field, HEADING_MAX, Muted } from '@/components/ui';
import { albums, artists, search, sortKey } from '@/lib/library';
import { useData } from '@/lib/store';
import { F, S, themed } from '@/theme';

export default function Search() {
  const st = useSt();
  const { tracks } = useData();
  const [q, setQ] = useState('');
  const songs = useMemo(() => search(tracks, q), [tracks, q]);
  const key = sortKey(q);
  const albumHits = useMemo(() => (key ? albums(tracks).filter(a => sortKey(a.title).includes(key) || sortKey(a.artist).includes(key)).slice(0, 8) : []), [tracks, key]);
  const artistHits = useMemo(() => (key ? artists(tracks).filter(a => sortKey(a.name).includes(key)).slice(0, 5) : []), [tracks, key]);
  const header = (
    <View style={st.header}>
      <Text style={st.title} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>Search</Text>
      <Field value={q} onChangeText={setQ} placeholder="Songs, albums, artists" autoCorrect={false} autoCapitalize="none" clearButtonMode="while-editing"
        returnKeyType="search" accessibilityLabel="Search your music" />
      {artistHits.map(a => (
        <Pressable key={a.name} onPress={() => router.push({ pathname: '/artist/[name]', params: { name: a.name } })} accessibilityRole="button"
          accessibilityLabel={`Artist: ${a.name}`} style={st.hit}>
          <Art art={a.tracks.find(t => t.art)?.art ?? null} seed={a.name} size={40} radius={20} />
          <Text style={st.hitText} numberOfLines={1}>{a.name}</Text><Muted>Artist</Muted>
        </Pressable>
      ))}
      {albumHits.map(a => (
        <Pressable key={a.key} onPress={() => router.push({ pathname: '/album/[key]', params: { key: a.key } })} accessibilityRole="button"
          accessibilityLabel={`Album: ${a.title}, ${a.artist}`} style={st.hit}>
          <Art art={a.art} seed={a.title} size={40} />
          <Text style={st.hitText} numberOfLines={1}>{a.title}</Text><Muted numberOfLines={1}>Album</Muted>
        </Pressable>
      ))}
      {key && songs.length ? <Text style={st.h2} accessibilityRole="header">Songs</Text> : null}
    </View>
  );
  const nothing = key && !songs.length && !albumHits.length && !artistHits.length;
  return <SongList tracks={songs} header={header} empty={nothing ? <Muted style={st.pad}>Nothing matches “{q.trim()}”.</Muted> : undefined} />;
}

const useSt = themed(c => StyleSheet.create({
  header: { paddingHorizontal: S.m, paddingTop: S.s, gap: S.s },
  title: { fontFamily: F.serif, fontSize: 32, lineHeight: 40, fontWeight: '600', color: c.text },
  h2: { fontFamily: F.serif, fontSize: 21, lineHeight: 27, fontWeight: '600', color: c.text, marginTop: S.s },
  hit: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
  hitText: { flex: 1, fontFamily: F.sans, fontSize: 17, lineHeight: 22, color: c.text },
  pad: { paddingHorizontal: S.m },
}));
