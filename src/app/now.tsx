// Now playing: big cover, the progress bar, the controls, and the extras (queue, speed, sleep timer, rating).
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { attempt } from '@/components/attempt';
import { menu } from '@/components/confirm';
import { Art, IconButton, songMenu } from '@/components/music';
import { SeekBar } from '@/components/seek-bar';
import { Button, HEADING_MAX, Muted, useClock } from '@/components/ui';
import { coverSeed } from '@/lib/blank-cover';
import { artistOf } from '@/lib/library';
import * as P from '@/lib/player';
import { usePro } from '@/lib/pro';
import { setRating, useData } from '@/lib/store';
import { F, S, themed, useC } from '@/theme';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const speedText = (r: number) => `${r}×`;

export default function NowPlaying() {
  const st = useSt();
  const c = useC();
  const now = P.useNow();
  const { tracks, settings } = useData();
  const { pro } = usePro();
  const win = useWindowDimensions();
  const { fontScale } = win;
  // The artwork is sized from the space the screen really has (split view, Stage Manager, the home indicator), not the window.
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const { width, height } = box ?? win;
  // Very large text: the control rows wrap onto two lines instead of squeezing.
  const wrap = fontScale > 1.5 ? { flexWrap: 'wrap' as const, justifyContent: 'center' as const, rowGap: S.s, columnGap: S.m } : null;
  const t = now.id ? tracks.find(x => x.id === now.id) : undefined;
  const q = settings.queue;
  // The sleep timer's minutes left, redrawn each half-minute.
  const clock = useClock(15_000);

  if (!t) {
    return (
      <SafeAreaView style={st.screen} onLayout={e => { const { width: w, height: h } = e.nativeEvent.layout; if (w > 0 && h > 0) setBox(b => (b && b.width === w && b.height === h ? b : { width: w, height: h })); }}>
        <View style={st.top}><IconButton name="chevron.down" label="Close" onPress={() => router.back()} /></View>
        <Muted style={{ padding: S.m, textAlign: 'center' }}>Nothing is playing. Tap a song in your library to start.</Muted>
      </SafeAreaView>
    );
  }
  const size = Math.min(width - S.m * 2, height * 0.42, 420);
  const speed = pro ? settings.speed : 1; // what the player actually uses: without Pro it plays at normal speed
  const sleepLabel = now.sleepAt === 'end' ? 'Stops after this song'
    : typeof now.sleepAt === 'number' ? `Stops in ${Math.max(1, Math.ceil((now.sleepAt - clock) / 60_000))} min` : null;

  const pickSpeed = () => pro
    ? menu('Playback speed', SPEEDS.map(r => ({ label: `${speedText(r)}${r === speed ? '  ✓' : ''}${r === 1 ? ' (normal)' : ''}`, run: () => { attempt(() => P.setSpeed(r), "Couldn't change the speed"); } })))
    : router.push('/pro');
  const pickSleep = () => pro
    ? menu('Sleep timer', [
      ...[15, 30, 45, 60].map(m => ({ label: `In ${m} minutes`, run: () => { attempt(() => P.setSleep(m), "Couldn't set the timer"); } })),
      { label: 'At the end of this song', run: () => { attempt(() => P.setSleep('end'), "Couldn't set the timer"); } },
      ...(now.sleepAt !== null ? [{ label: 'Turn off the timer', run: () => { attempt(() => P.setSleep(null)); } }] : []),
    ])
    : router.push('/pro');
  const repeatName = q?.repeat === 'one' ? 'repeat.1' : 'repeat';
  const repeatLabel = q?.repeat === 'one' ? 'Repeat: this song' : q?.repeat === 'all' ? 'Repeat: all' : 'Repeat: off';

  return (
    <SafeAreaView style={st.screen}>
      <View style={st.top}>
        <IconButton name="chevron.down" label="Close" onPress={() => router.back()} />
        <View style={{ flex: 1 }} />
        <IconButton name="ellipsis" label={`More for ${t.title}`} onPress={() => songMenu(t)} />
      </View>
      <ScrollView contentContainerStyle={st.body} bounces={false}>
        <View style={st.art}><View style={[st.shadow, { width: size, height: size }]}><Art art={t.art} seed={coverSeed(t)} size={size} radius={12} /></View></View>
        <View style={st.words}>
          <Text style={st.title} numberOfLines={2} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>{t.title}</Text>
          <Text style={st.artist} numberOfLines={1} onPress={() => { router.back(); router.push({ pathname: '/artist/[name]', params: { name: artistOf(t) } }); }}
            accessibilityRole="link" accessibilityHint="Opens the artist">{t.artist ?? artistOf(t)}</Text>
          {t.album ? <Text style={st.album} numberOfLines={1}>{t.album}</Text> : null}
        </View>
        {now.failed ? (
          <View style={st.failed} accessibilityRole="alert">
            <Text style={st.failedText}>This song won't play. The file may be damaged, or in a format iPhone can't play.</Text>
            <View style={st.failedButtons}>
              <Button label="Try again" onPress={P.retry} />
              <Button label="Skip" kind="quiet" onPress={P.next} />
            </View>
          </View>
        ) : null}
        <View style={st.stars} accessibilityRole="adjustable" accessibilityLabel="Rating" accessibilityValue={{ text: t.rating ? `${t.rating} of 5 stars` : 'Not rated' }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={e => attempt(() => setRating(t.id, t.rating + (e.nativeEvent.actionName === 'increment' ? 1 : -1)))}>
          {[1, 2, 3, 4, 5].map(n => (
            <IconButton key={n} name={n <= t.rating ? 'star.fill' : 'star'} label={`${n} ${n === 1 ? 'star' : 'stars'}`} size={20}
              color={n <= t.rating ? c.accent : c.faint} onPress={() => attempt(() => setRating(t.id, n === t.rating ? 0 : n))} />
          ))}
        </View>
        <View style={[st.extras, wrap]}>
          <Extra label={speed === 1 ? 'Speed' : speedText(speed)} icon="gauge.with.needle" onPress={pickSpeed} lock={!pro} />
          <Extra label={sleepLabel ?? 'Sleep'} icon="moon.zzz" onPress={pickSleep} lock={!pro} />
          <Extra label="Queue" icon="list.bullet" onPress={() => router.push('/queue')} />
        </View>
      </ScrollView>
      {/* The progress bar and the buttons sit in a fixed bar below the page, as media players do: inside the scrolling
          page, the page's own scrolling took a sideways drag over part-way (APP-CHECKLIST 43ar; Replay robot run 13). */}
      <View style={st.dock}>
        <SeekBar time={now.time} duration={now.duration || t.duration || 0} onSeek={P.seek} />
        <View style={[st.controls, wrap]}>
          <IconButton name="shuffle" label="Shuffle" on={!!q?.shuffle} size={20}
            color={q?.shuffle ? c.accent : c.muted} onPress={() => attempt(() => P.setShuffle(!q?.shuffle), "Couldn't change shuffle")} />
          <IconButton name="backward.fill" label="Previous song" size={30} onPress={P.previous} />
          <IconButton name={now.playing ? 'pause.fill' : 'play.fill'} label={now.playing ? 'Pause' : 'Play'} size={46} onPress={P.toggle} />
          <IconButton name="forward.fill" label="Next song" size={30} onPress={P.next} />
          <IconButton name={repeatName} label={repeatLabel} on={!!q && q.repeat !== 'off'} size={20}
            color={q && q.repeat !== 'off' ? c.accent : c.muted} onPress={() => attempt(() => P.cycleRepeat(), "Couldn't change repeat")} />
        </View>
      </View>
    </SafeAreaView>
  );
}

function Extra({ label, icon, onPress, lock, on }: { label: string; icon: 'gauge.with.needle' | 'moon.zzz' | 'list.bullet'; onPress: () => void; lock?: boolean; on?: boolean }) {
  const st = useSt();
  const c = useC();
  return (
    <View style={st.extra}>
      <IconButton name={icon} label={lock ? `${label}, part of Cratebox Pro` : label} onPress={onPress} size={22} color={on ? c.accent : c.text} />
      <Text style={[st.extraText, on && { color: c.accent }]} numberOfLines={1} importantForAccessibility="no">{label}{lock ? ' · Pro' : ''}</Text>
    </View>
  );
}

const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: S.s },
  body: { paddingHorizontal: S.m, paddingBottom: S.l, gap: S.m, maxWidth: 520, width: '100%', alignSelf: 'center' },
  dock: { paddingHorizontal: S.m, paddingTop: S.s, paddingBottom: S.s, gap: S.s, maxWidth: 520, width: '100%', alignSelf: 'center' },
  art: { alignItems: 'center' },
  // The shadow follows the cover's own rounded square, not the full-width row.
  shadow: { borderRadius: 12, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } },
  words: { gap: 2 },
  title: { fontFamily: F.serif, fontSize: 24, lineHeight: 30, fontWeight: '600', color: c.text },
  artist: { fontFamily: F.sans, fontSize: 18, lineHeight: 23, color: c.accent },
  album: { fontFamily: F.sans, fontSize: 15, lineHeight: 20, color: c.muted },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stars: { flexDirection: 'row', justifyContent: 'center', gap: 2 },
  extras: { flexDirection: 'row', justifyContent: 'space-around' },
  failed: { gap: S.s, padding: S.m, borderRadius: 12, backgroundColor: c.card },
  failedText: { fontFamily: F.sans, fontSize: 15, lineHeight: 21, color: c.text },
  failedButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: S.s },
  extra: { alignItems: 'center', gap: 2, minWidth: 90 },
  extraText: { fontFamily: F.sans, fontSize: 13, lineHeight: 18, color: c.muted },
}));
