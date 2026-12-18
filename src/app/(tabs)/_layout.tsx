import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MiniPlayer } from '@/components/music';
import * as P from '@/lib/player';
import { useData } from '@/lib/store';
import { useC } from '@/theme';

/** iOS 26 has a place for the mini player in the tab bar itself (as Apple Music does); older iOS gets a card above the tabs. */
const NATIVE_ACCESSORY = Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26;

function Accessory() {
  const placement = NativeTabs.BottomAccessory.usePlacement();
  return <MiniPlayer inline={placement === 'inline'} />;
}

export default function TabsLayout() {
  const c = useC();
  const insets = useSafeAreaInsets();
  // iOS draws the accessory's glass pill even when the mini player inside is empty, so it is only there with a song.
  const now = P.useNow();
  const { tracks } = useData();
  const playing = !!now.id && tracks.some(t => t.id === now.id);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NativeTabs tintColor={c.accent} labelStyle={{ color: c.muted }} backgroundColor={c.bg}>
        {NATIVE_ACCESSORY && playing ? <NativeTabs.BottomAccessory><Accessory /></NativeTabs.BottomAccessory> : null}
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'square.stack', selected: 'square.stack.fill' }} md={{ default: 'library_music', selected: 'library_music' }} />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="playlists">
          <NativeTabs.Trigger.Label>Playlists</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'music.note.list', selected: 'music.note.list' }} md={{ default: 'queue_music', selected: 'queue_music' }} />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="search" role="search">
          <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'magnifyingglass', selected: 'magnifyingglass' }} md={{ default: 'search', selected: 'search' }} />
        </NativeTabs.Trigger>
      </NativeTabs>
      {NATIVE_ACCESSORY ? null : <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 57, height: 56 }}><MiniPlayer floating /></View>}
    </View>
  );
}
