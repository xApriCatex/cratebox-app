// Anything that covers the screen ends the moment for a rating (rate.ts): one asked as a message closes would land on
// top of a question, a failure or a delete.
import { ActionSheetIOS, Alert, Platform } from 'react-native';

import { noteTrouble } from '@/lib/rate';

import { onePerLabel } from './menu-items';

/** Asks before something that can't be undone. Resolves true if the user agrees. */
export function confirm(title: string, message: string, ok: string): Promise<boolean> {
  noteTrouble();
  return new Promise(resolve =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: ok, style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

export function notify(title: string, message: string) {
  noteTrouble();
  Alert.alert(title, message);
}

/** `replaces`: a screen's own item that takes the place of the general one with the same words. */
export type MenuItem = { label: string; run: () => void; danger?: boolean; replaces?: boolean };

/** The phone's own action sheet (long press on a song, the "…" button). Cancel is added. */
export function menu(title: string, all: MenuItem[]) {
  noteTrouble();
  const items = onePerLabel(all);
  if (Platform.OS === 'ios') {
    const danger = items.findIndex(i => i.danger);
    ActionSheetIOS.showActionSheetWithOptions(
      { title, options: [...items.map(i => i.label), 'Cancel'], cancelButtonIndex: items.length, destructiveButtonIndex: danger >= 0 ? danger : undefined },
      i => { if (i < items.length) items[i].run(); },
    );
  } else {
    Alert.alert(title, undefined, [...items.map(i => ({ text: i.label, onPress: i.run, style: i.danger ? 'destructive' as const : 'default' as const })), { text: 'Cancel', style: 'cancel' }], { cancelable: true });
  }
}

/** One line of text from the user (a playlist name). Resolves null on Cancel. iOS only has a text prompt; elsewhere the default is used. */
export function ask(title: string, message: string, ok: string, value = ''): Promise<string | null> {
  noteTrouble();
  return new Promise(resolve => {
    if (Platform.OS !== 'ios') { resolve(value || title); return; }
    Alert.prompt(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      { text: ok, onPress: (v?: string) => resolve(v ?? '') },
    ], 'plain-text', value);
  });
}
