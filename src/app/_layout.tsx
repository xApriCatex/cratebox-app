import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconButton } from '@/components/music';
import { Notices, SavingWarning } from '@/components/notices';
import { runHeaderAction, useHeaderLabel } from '@/lib/header';

import { invalidateScan, scan, tidyCovers, watchFolder } from '@/lib/importer';
import { startPlayer } from '@/lib/player';
import { startPro } from '@/lib/pro';
import { sweepShares } from '@/lib/share';
import { F, useC } from '@/theme';

// A screen that fails to draw shows a plain message with Try again instead of closing the app (43dc).
export { Crash as ErrorBoundary } from '@/components/crash';

// The header buttons of screens whose button depends on what the screen shows (APP-CHECKLIST 27): drawn here,
// where the header lives, from what the screen last said; no button at all while the screen has none.
function useHeaderButtons(accent: string) {
  const labels = {
    playlist: useHeaderLabel('playlist'), smart: useHeaderLabel('smart'),
    'smart-edit': useHeaderLabel('smart-edit'), 'add-songs': useHeaderLabel('add-songs'),
  };
  const icon = (key: 'playlist' | 'smart') => labels[key] === null ? undefined
    : () => <IconButton name="ellipsis.circle" label={labels[key]!} onPress={() => runHeaderAction(key)} color={accent} />;
  const word = (key: 'smart-edit' | 'add-songs') => labels[key] === null ? undefined
    : () => (
      <Pressable onPress={() => runHeaderAction(key)} accessibilityRole="button" hitSlop={12}>
        <Text style={{ fontFamily: F.sans, fontSize: 17, lineHeight: 22, fontWeight: '600', color: accent }}>{labels[key]}</Text>
      </Pressable>
    );
  return { playlist: icon('playlist'), smart: icon('smart'), smartEdit: word('smart-edit'), addSongs: word('add-songs') };
}
export default function RootLayout() {
  const c = useC();
  const hb = useHeaderButtons(c.accent);
  const insets = useSafeAreaInsets();
  // Launch: Pro from the App Store, the player as it was left, then the music folder read for new or removed songs,
  // read again whenever the app comes back to the front (music copied in from a computer or the Files app meanwhile).
  useEffect(() => {
    void startPro();
    void startPlayer();
    sweepShares();
    void scan().then(o => tidyCovers(o)).catch(() => undefined);
    const stopWatch = watchFolder();
    const sub = AppState.addEventListener('change', s => {
      invalidateScan();
      if (s === 'active') void scan().catch(() => undefined);
    });
    return () => { stopWatch(); sub.remove(); };
  }, []);
  const base = c.scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = { ...base, colors: { ...base.colors, background: c.bg, card: c.bg, text: c.text, border: c.line, primary: c.accent } };
  const pushed = { headerShown: true, headerStyle: { backgroundColor: c.bg }, headerTintColor: c.text, headerShadowVisible: false,
    headerTitleStyle: { fontFamily: F.serif, fontWeight: '600' as const }, headerBackButtonDisplayMode: 'minimal' as const };
  const modal = { ...pushed, presentation: 'modal' as const, contentStyle: { backgroundColor: c.bg } };
  return (
    <ThemeProvider value={theme}>
      <StatusBar style={c.scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}
        screenLayout={({ children, options }) => (
          <View style={{ flex: 1 }}>
            <SavingWarning noHeader={options.headerShown === false} />
            {children}
          </View>
        )}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="album/[key]" options={{ ...pushed, title: '' }} />
        <Stack.Screen name="artist/[name]" options={{ ...pushed, title: '' }} />
        <Stack.Screen name="folder" options={{ ...pushed, title: 'Folders' }} />
        <Stack.Screen name="playlist/[id]" options={{ ...pushed, title: '', headerRight: hb.playlist }} />
        <Stack.Screen name="smart/[id]" options={{ ...pushed, title: '', headerRight: hb.smart }} />
        <Stack.Screen name="list/[kind]" options={{ ...pushed, title: '' }} />
        <Stack.Screen name="queue" options={{ ...pushed, title: 'Queue' }} />
        <Stack.Screen name="settings" options={{ ...pushed, title: 'Settings' }} />
        <Stack.Screen name="privacy" options={{ ...pushed, title: 'Privacy' }} />
        <Stack.Screen name="pro" options={{ ...pushed, title: 'Cratebox Pro' }} />
        <Stack.Screen name="now" options={{ presentation: 'modal', contentStyle: { backgroundColor: c.bg } }} />
        <Stack.Screen name="add-to-playlist" options={{ ...modal, title: 'Add to a playlist' }} />
        <Stack.Screen name="add-songs" options={{ ...modal, title: 'Add songs', headerRight: hb.addSongs }} />
        <Stack.Screen name="smart-edit" options={{ ...modal, title: 'Smart playlist', headerRight: hb.smartEdit }} />
      </Stack>
      {/* What just happened, floating above the tabs and the mini player: inside the page it pushed the rows down and let them jump
          back five seconds later, so a tap could land on the wrong row (APP-CHECKLIST 43gz). */}
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, bottom: insets.bottom + 124, maxWidth: 616, alignSelf: 'center' }}><Notices /></View>
    </ThemeProvider>
  );
}
