// The top of an album, artist, folder or playlist page: cover, name, what it holds, and Play / Shuffle.
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Art, PlayShuffle } from '@/components/music';
import { Button, HEADING_MAX, Muted } from '@/components/ui';
import { useScanProgress } from '@/lib/importer';
import { fmtCount, type Track } from '@/lib/library';
import { F, S, themed } from '@/theme';

/**
 * What a page shows when what it was opened for isn't there (an old or mistyped link, a deleted list): until the first
 * check of the music folder since launch is done it may still turn up, so it says so instead of calling it gone.
 */
export function Missing({ text }: { text: string }) {
  const { checked, busy } = useScanProgress();
  const ready = checked && !busy;
  return (
    <View style={{ padding: S.m, gap: S.m }}>
      <Muted>{ready ? text : 'Looking for it in your music…'}</Muted>
      {ready ? <Button label="Go to Library" kind="quiet" onPress={() => router.replace('/')} /> : null}
    </View>
  );
}

export function DetailHeader({ title, sub, art, tracks, children }: { title: string; sub?: string; art?: string | null; tracks: readonly Track[]; children?: ReactNode }) {
  const st = useSt();
  const { width } = useWindowDimensions();
  const size = Math.min(260, width * 0.62);
  const seconds = tracks.reduce((s, t) => s + (t.duration ?? 0), 0);
  return (
    <View style={st.wrap}>
      {art !== undefined ? <View style={st.art}><Art art={art} seed={title} size={size} radius={10} /></View> : null}
      <Text style={st.title} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>{title}</Text>
      {sub ? <Text style={st.sub}>{sub}</Text> : null}
      <Text style={st.count}>{fmtCount(tracks.length, seconds)}</Text>
      {children}
      {tracks.length ? <View style={st.buttons}><PlayShuffle tracks={tracks} /></View> : null}
    </View>
  );
}

const useSt = themed(c => StyleSheet.create({
  wrap: { paddingTop: S.s, paddingBottom: S.s, gap: 4, alignItems: 'center' },
  art: { marginBottom: S.s, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
  title: { fontFamily: F.serif, fontSize: 24, lineHeight: 30, fontWeight: '600', color: c.text, textAlign: 'center', paddingHorizontal: S.m },
  sub: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, color: c.accent, textAlign: 'center', paddingHorizontal: S.m },
  count: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, color: c.muted, marginBottom: S.s },
  buttons: { alignSelf: 'stretch' },
}));
