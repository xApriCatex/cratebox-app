// Shown by the root layout when a screen fails to draw (APP-CHECKLIST 43dc), instead of the app closing. It says only
// what is known: this screen could not be shown. It does not promise anything about the library, and it reads no
// saved data or Pro state itself, since either may be what failed.
import type { ErrorBoundaryProps } from 'expo-router';
import { Pressable, Text, useColorScheme, View } from 'react-native';

import { DARK, F, LIGHT } from '@/theme';

export function Crash({ retry }: ErrorBoundaryProps) {
  const c = useColorScheme() === 'dark' ? DARK : LIGHT;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, justifyContent: 'center', padding: 24, gap: 16 }}>
      <Text accessibilityRole="header" style={{ fontFamily: F.serif, fontSize: 24, lineHeight: 30, fontWeight: '600', color: c.text }}>
        Cratebox couldn&apos;t show this screen
      </Text>
      <Text style={{ fontFamily: F.sans, fontSize: 17, lineHeight: 24, color: c.muted }}>
        Try again. If it keeps happening, close Cratebox and open it again.
      </Text>
      <Pressable onPress={() => void retry()} accessibilityRole="button" accessibilityLabel="Try again"
        style={({ pressed }) => ({ minHeight: 48, borderRadius: 12, backgroundColor: c.accent, justifyContent: 'center', alignItems: 'center',
          opacity: pressed ? 0.8 : 1 })}>
        <Text style={{ fontFamily: F.sans, fontSize: 17, fontWeight: '600', color: c.accentText }}>Try again</Text>
      </Pressable>
    </View>
  );
}
