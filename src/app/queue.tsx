// The queue: what's playing and what comes next. Tap to jump; the … menu moves or removes a song.
import { useMemo } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { attempt } from '@/components/attempt';
import { SongRow } from '@/components/music';
import { Muted } from '@/components/ui';
import type { Track } from '@/lib/library';
import * as P from '@/lib/player';
import { setFlash, useData } from '@/lib/store';
import { F, S, themed, useC } from '@/theme';

export default function QueuePage() {
  const st = useSt();
  const c = useC();
  const { tracks, settings } = useData();
  const q = settings.queue;
  const byId = useMemo(() => new Map(tracks.map(t => [t.id, t])), [tracks]);
  const rows = useMemo(() => (q && q.at >= 0
    ? q.order.map((id, i) => ({ t: byId.get(id), i })).filter((r): r is { t: Track; i: number } => !!r.t && r.i >= q.at)
    : []), [q, byId]);
  if (!q || !rows.length) return <View style={st.screen}><Muted style={{ padding: S.m }}>The queue is empty. Play a song, or choose Play next on any song.</Muted></View>;
  const last = q.order.length - 1;
  const after = rows.length - 1;
  return (
    <FlatList style={st.screen} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ paddingBottom: 60 }} data={rows} keyExtractor={r => `${r.t.id}:${r.i}`}
      renderItem={({ item: { t, i } }) => (
        <>
          {i === q.at ? <Text style={st.h} accessibilityRole="header">Now playing</Text> : null}
          {i === q.at + 1 ? (
            <View style={st.upNext}>
              <Text style={[st.h, { flex: 1 }]} accessibilityRole="header">Up next · {after} {after === 1 ? 'song' : 'songs'}{q.repeat === 'all' ? ', then from the start' : ''}</Text>
              {/* One tap, no "are you sure": the playing song carries on, and what was cleared is only a queue. */}
              <Pressable onPress={() => { let ok = false; if (attempt(() => { ok = P.clearUpcoming(q); }, "Couldn't change the queue") && ok) setFlash('Cleared Up Next'); }} accessibilityRole="button"
                accessibilityLabel="Clear Up Next" hitSlop={8} style={({ pressed }) => [st.clear, pressed && { opacity: 0.6 }]}>
                <Text style={[st.clearText, { color: c.accent }]}>Clear</Text>
              </Pressable>
            </View>
          ) : null}
          <SongRow t={t} onPress={() => { attempt(() => P.jumpTo(i), "Couldn't play"); }}
            extra={i === q.at ? [] : [
              ...(i > q.at + 1 ? [{ label: 'Move up', run: () => { attempt(() => P.moveInQueue(i, i - 1, q)); } }, { label: 'Play next', replaces: true, run: () => { attempt(() => P.moveInQueue(i, q.at + 1, q)); } }] : []),
              ...(i < last ? [{ label: 'Move down', run: () => { attempt(() => P.moveInQueue(i, i + 1, q)); } }] : []),
              { label: 'Remove from queue', run: () => { attempt(() => P.removeAt(i, q)); } },
            ]} />
        </>
      )} />
  );
}

const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  upNext: { flexDirection: 'row', alignItems: 'flex-end' },
  clear: { minHeight: 44, justifyContent: 'flex-end', paddingHorizontal: S.m, paddingBottom: 4 },
  clearText: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, fontWeight: '600' },
  h: { fontFamily: F.serif, fontSize: 19, lineHeight: 25, fontWeight: '600', color: c.text, paddingHorizontal: S.m, paddingTop: S.m, paddingBottom: 4 },
}));
