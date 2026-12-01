// The bar that says what just happened ("Added to the queue: Song") or what's wrong with the saved library.
import { useEffect } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useClock } from '@/components/ui';
import { scan } from '@/lib/importer';
import { retryProSave, usePro } from '@/lib/pro';
import { dismissProblem, retrySaving, SAVE_FAILED, useNotices } from '@/lib/store';
import { F, themed } from '@/theme';

const READ_FAILED_BAR = "Cratebox couldn't open your library, so saving is paused. Your music files are safe.";
const problemText = (k: number) =>
  `${k === 1 ? 'One saved item' : `${k} saved items`} couldn't be read and ${k === 1 ? 'is' : 'are'} left out. Your music files are untouched.`;

/** Fresh for `ms` after it was made; one stamped in the future (the clock moved back) does not stick. */
const fresh = (at: number, now: number, ms: number) => at <= now + 2000 && now - at < ms;

export function SavingWarning({ noHeader }: { noHeader: boolean }) {
  const { readFailed, saveFailed } = useNotices();
  const { saveWarning } = usePro();
  const st = useSt();
  const words = saveFailed ? SAVE_FAILED : saveWarning ? "Cratebox couldn't finish saving your Pro access on this phone." : readFailed ? READ_FAILED_BAR : '';
  useEffect(() => {
    if (words && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(words);
  }, [words]);
  if (!words) return null;
  return (
    <SafeAreaView edges={noHeader ? ['top', 'left', 'right'] : ['left', 'right']}>
      <View style={st.bar} accessibilityLiveRegion="polite">
        <Text style={st.text}>{words}</Text>
        <Pressable onPress={() => {
          if (saveWarning) void retryProSave();
          if ((readFailed || saveFailed) && retrySaving()) void scan().catch(() => undefined);
        }} accessibilityRole="button" accessibilityLabel="Try again" hitSlop={12}>
          <Text style={[st.text, st.action]}>Try again</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

export function Notices() {
  const n = useNotices();
  const now = useClock(1000);
  const flash = n.flash && fresh(n.flash.at, now, 5000) ? n.flash : null;
  const st = useSt();
  // VoiceOver ignores accessibilityLiveRegion (Android only), so each new message is spoken once on iOS.
  const blocked = n.readFailed || n.saveFailed;
  const spoken = blocked ? '' : n.problem ? `problem:${n.problem}` : flash ? `flash:${flash.at}` : '';
  const words = n.problem ? problemText(n.problem) : flash ? flash.text : '';
  useEffect(() => {
    if (spoken && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(words);
  }, [spoken]); // eslint-disable-line react-hooks/exhaustive-deps -- once per message, not on every tick
  if (blocked) return null;
  if (n.problem) {
    return (
      <View style={st.bar} accessibilityLiveRegion="polite">
        <Text style={st.text}>{problemText(n.problem)}</Text>
        <Pressable onPress={dismissProblem} accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={12}>
          <Text style={[st.text, st.action]}>OK</Text>
        </Pressable>
      </View>
    );
  }
  if (flash) return <View style={st.bar} accessibilityLiveRegion="polite"><Text style={st.text}>{flash.text}</Text></View>;
  return null;
}

const useSt = themed(c => StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, backgroundColor: c.text, borderRadius: 12,
    paddingHorizontal: 16, paddingVertical: 12 },
  text: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, color: c.bg, flexShrink: 1 },
  action: { fontWeight: '700', textDecorationLine: 'underline' },
}));
