// The bar that says what just happened ("Added to the queue: Song") or what's wrong with the saved library.
import { useEffect } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useClock } from '@/components/ui';
import { scan, useScanProgress } from '@/lib/importer';
import { retryProSave, usePro } from '@/lib/pro';
import { dismissProblem, retrySaving, SAVE_FAILED, useNotices } from '@/lib/store';
import { F, themed } from '@/theme';

const READ_FAILED_BAR = "Cratebox couldn't open your library, so saving is paused. Your music files are safe.";
/** Fresh for `ms` after it was made; one stamped in the future (the clock moved back) does not stick. */
const fresh = (at: number, now: number, ms: number) => at <= now + 2000 && now - at < ms;

export function SavingWarning({ noHeader }: { noHeader: boolean }) {
  const { readFailed, saveFailed, problem } = useNotices();
  const { saveWarning } = usePro();
  const { inboxStalled } = useScanProgress();
  const st = useSt();
  const words = saveFailed ? SAVE_FAILED : saveWarning ? "Cratebox couldn't finish saving your Pro access on this phone."
    : readFailed ? READ_FAILED_BAR : problem ? "Some saved entries couldn't be read. They are kept as they are, and the rest of your library works."
      : inboxStalled ? "Cratebox couldn't finish moving music from another app." : '';
  const onlyProblem = !!problem && !saveFailed && !saveWarning && !readFailed;
  useEffect(() => {
    if (words && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(words);
  }, [words]);
  if (!words) return null;
  return (
    <SafeAreaView edges={noHeader ? ['top', 'left', 'right'] : ['left', 'right']}>
      <View style={st.bar} accessibilityLiveRegion="polite">
        <Text style={st.text}>{words}</Text>
        <Pressable onPress={() => {
          if (onlyProblem) { dismissProblem(); return; }
          if (saveWarning) void retryProSave();
          if ((readFailed || saveFailed || problem || inboxStalled) && retrySaving()) void scan().catch(() => undefined);
        }} accessibilityRole="button" accessibilityLabel={onlyProblem ? 'Dismiss' : 'Try again'} hitSlop={12}>
          <Text style={[st.text, st.action]}>{onlyProblem ? 'OK' : 'Try again'}</Text>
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
  const blocked = n.readFailed || n.saveFailed || !!n.problem;
  const spoken = blocked ? '' : flash ? `flash:${flash.at}` : '';
  const words = flash?.text ?? '';
  useEffect(() => {
    if (spoken && Platform.OS !== 'android') AccessibilityInfo.announceForAccessibility(words);
  }, [spoken]); // eslint-disable-line react-hooks/exhaustive-deps -- once per message, not on every tick
  if (blocked) return null;
  // Taps pass through it: for five seconds it lies over whatever is under it.
  if (flash) return <View pointerEvents="none" style={st.bar} accessibilityLiveRegion="polite"><Text style={st.text}>{flash.text}</Text></View>;
  return null;
}

const useSt = themed(c => StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, backgroundColor: c.text, borderRadius: 12,
    paddingHorizontal: 16, paddingVertical: 12 },
  text: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, color: c.bg, flexShrink: 1 },
  action: { fontWeight: '700', textDecorationLine: 'underline' },
}));
