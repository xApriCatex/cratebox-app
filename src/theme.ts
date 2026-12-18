import { Platform, useColorScheme } from 'react-native';

import { usePro } from '@/lib/pro';
import { useData } from '@/lib/store';

// Record crate: the free "paper" look is a record sleeve's card stock with label-red; it follows the phone's light or
// dark setting. Pro adds three always-dark looks named after where records live: night, moss and ember.
export const LIGHT = {
  bg: '#f1e8d8',
  card: '#faf4e9',
  cardHigh: '#e6dbc8',
  line: '#d6c9b2',
  text: '#1d1b19',
  muted: '#5a534b',
  faint: '#625b53', // 4.5:1 or better on every background (43da, contrast.test.ts)
  accent: '#9b2f25', // label red
  accentText: '#fbf6ee',
  link: '#9b2f25',
  danger: '#a3402f',
  scheme: 'light' as 'light' | 'dark',
};

export type Palette = typeof LIGHT;

export const DARK: Palette = {
  bg: '#151413', card: '#1e1c1a', cardHigh: '#2a2724', line: '#36322e', text: '#eee9e1', muted: '#a9a39a', faint: '#948e85',
  accent: '#d9705f', accentText: '#1a0f0c', link: '#e58b7b', danger: '#e39d8f', scheme: 'dark',
};

/** Pro looks. Each accent passes 4.5:1 on its own background and its text passes on the accent. */
export const THEMES: Record<'night' | 'moss' | 'ember', Palette> = {
  night: { bg: '#0f1218', card: '#171b23', cardHigh: '#222733', line: '#2c3240', text: '#e8ebf1', muted: '#a0a7b4', faint: '#888f9c',
    accent: '#e2b25c', accentText: '#1a1408', link: '#e8c27d', danger: '#ee9f92', scheme: 'dark' },
  moss: { bg: '#121611', card: '#1a2019', cardHigh: '#252c23', line: '#30392d', text: '#e7ece2', muted: '#a3ad9c', faint: '#8a9583',
    accent: '#a9c98a', accentText: '#141a0f', link: '#bdd8a2', danger: '#eba293', scheme: 'dark' },
  ember: { bg: '#1a120e', card: '#231914', cardHigh: '#2f221b', line: '#3c2c23', text: '#f1e7df', muted: '#b9a597', faint: '#9c8979',
    accent: '#f08a4b', accentText: '#1d0e05', link: '#f5a271', danger: '#f1a091', scheme: 'dark' },
};

export const THEME_NAMES: [keyof typeof THEMES | 'paper', string][] = [['paper', 'Paper'], ['night', 'Night'], ['moss', 'Moss'], ['ember', 'Ember']];

/** The browser preview can be forced to one look for screenshots (tools set cratebox.scheme). */
function forced(): 'light' | 'dark' | null {
  if (Platform.OS !== 'web') return null;
  try { const v = localStorage.getItem('cratebox.scheme'); return v === 'light' || v === 'dark' ? v : null; } catch { return null; }
}

/** The look on screen: a Pro look only while Pro is owned, otherwise paper (a refund takes a paid look away too). */
export const shownTheme = <T extends string>(theme: T, pro: boolean): T | 'paper' => (theme !== 'paper' && pro ? theme : 'paper');

export function useC(): Palette {
  const s = useColorScheme();
  const theme = useData().settings.theme;
  const { pro } = usePro();
  const shown = shownTheme(theme, pro);
  if (shown !== 'paper') return THEMES[shown];
  return (forced() ?? s) === 'dark' ? DARK : LIGHT;
}

/** Styles that follow the palette: const useSt = themed(c => StyleSheet.create({...})); then const st = useSt(); */
export function themed<T>(make: (c: Palette) => T): () => T {
  const cache = new Map<Palette, T>();
  return () => {
    const c = useC();
    if (!cache.has(c)) cache.set(c, make(c));
    return cache.get(c)!;
  };
}

export const F = {
  serif: Platform.select({ ios: 'ui-serif', web: 'Georgia, "Times New Roman", serif', default: 'serif' }),
  sans: Platform.select({ ios: 'system-ui', web: '-apple-system, "Segoe UI", Roboto, Arial, sans-serif', default: 'normal' }),
};

/** Fixed-width digits so times line up. */
export const NUM = { fontVariant: ['tabular-nums' as const] };

export const S = { xs: 4, s: 8, m: 16, l: 24, xl: 32 };
