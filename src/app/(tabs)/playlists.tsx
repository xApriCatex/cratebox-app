// Playlists: your own lists (free, without limit) and smart playlists that fill themselves (Pro).
import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Art, Icon, IconButton, newPlaylist } from '@/components/music';
import { Notices } from '@/components/notices';
import { HEADING_MAX, Muted, useClock } from '@/components/ui';
import { byKey, fmtCount, countSmart, type Track } from '@/lib/library';
import { usePro } from '@/lib/pro';
import { useData } from '@/lib/store';
import { F, S, themed, useC } from '@/theme';

function Line({ title, sub, art, onPress, icon }: { title: string; sub: string; art?: string | null; onPress: () => void; icon?: 'line.3.horizontal.decrease.circle' }) {
  const st = useSt();
  const c = useC();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}, ${sub}`} style={({ pressed }) => [st.row, pressed && { backgroundColor: c.cardHigh }]}>
      {icon ? <View style={st.smartTile}><Icon name={icon} size={20} color={c.accent} /></View> : <Art art={art ?? null} size={52} radius={6} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={st.lineTitle} numberOfLines={1}>{title}</Text>
        <Text style={st.lineSub} numberOfLines={1}>{sub}</Text>
      </View>
      <Icon name="chevron.right" size={14} color={c.faint} />
    </Pressable>
  );
}

export default function Playlists() {
  const st = useSt();
  const c = useC();
  const { playlists, smart, tracks } = useData();
  const { pro } = usePro();
  const byId = useMemo(() => new Map(tracks.map(t => [t.id, t])), [tracks]);
  const lists = useMemo(() => playlists.slice().sort((a, b) => byKey(a.name, b.name)), [playlists]);
  const smarts = useMemo(() => smart.slice().sort((a, b) => byKey(a.name, b.name)), [smart]);
  const now = useClock(60_000);
  const counts = useMemo(() => new Map(smarts.map(s => [s.id, countSmart(tracks, s, now, { playlists, smart })])), [tracks, smarts, now, playlists, smart]);
  return (
    <SafeAreaView style={st.screen} edges={['left', 'right']}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={st.scroll}>
        <View style={st.titleRow}>
          <Text style={st.title} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>Playlists</Text>
          <IconButton name="plus" label="New playlist" color={c.accent} onPress={() => void newPlaylist(id => router.push({ pathname: '/playlist/[id]', params: { id } }))} />
        </View>
        <Notices />
        {lists.length === 0 ? <Muted style={st.pad}>No playlists yet. Tap + to make one, or touch and hold any song and choose Add to a playlist.</Muted> : null}
        {lists.map(p => {
          const items = p.items.map(id => byId.get(id)).filter((t): t is Track => !!t);
          return <Line key={p.id} title={p.name} sub={fmtCount(items.length, items.reduce((s, t) => s + (t.duration ?? 0), 0))}
            art={items.find(t => t.art)?.art} onPress={() => router.push({ pathname: '/playlist/[id]', params: { id: p.id } })} />;
        })}
        <View style={[st.titleRow, { marginTop: S.l }]}>
          <Text style={st.h2} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>Smart playlists</Text>
          <IconButton name="plus" label="New smart playlist" color={c.accent} onPress={() => router.push(pro ? '/smart-edit' : '/pro')} />
        </View>
        {smarts.length === 0 ? (
          <Muted style={st.pad}>{pro ? 'Lists that fill themselves: "Never played", "Rated 4 stars or more", "Jazz added this month". Tap + to make one.'
            : 'Lists that fill themselves by your rules, like "Never played" or "Rated 4 stars or more". Part of Cratebox Pro.'}</Muted>
        ) : null}
        {smarts.map(s => {
          const n = counts.get(s.id) ?? 0;
          return <Line key={s.id} title={s.name} sub={`${n} ${n === 1 ? 'song' : 'songs'}${pro ? '' : ' · editing needs Pro'}`} icon="line.3.horizontal.decrease.circle"
            onPress={() => router.push({ pathname: '/smart/[id]', params: { id: s.id } })} />;
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  scroll: { paddingTop: S.s, paddingBottom: 160, gap: 2, maxWidth: 640, width: '100%', alignSelf: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: S.m, gap: 4 },
  title: { flex: 1, fontFamily: F.serif, fontSize: 32, lineHeight: 40, fontWeight: '600', color: c.text },
  h2: { flex: 1, fontFamily: F.serif, fontSize: 21, lineHeight: 27, fontWeight: '600', color: c.text },
  pad: { paddingHorizontal: S.m, paddingVertical: S.s },
  row: { minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: S.m, paddingVertical: 7 },
  smartTile: { width: 52, height: 52, borderRadius: 6, backgroundColor: c.cardHigh, alignItems: 'center', justifyContent: 'center' },
  lineTitle: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, fontWeight: '600', color: c.text },
  lineSub: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, color: c.muted },
}));
