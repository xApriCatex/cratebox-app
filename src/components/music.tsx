// The pieces every music screen shares: cover art, a song row, a song list, the song menu and the mini player.
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { memo, type ReactElement, useCallback, useState, useSyncExternalStore } from 'react';
import { FlatList, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { attempt } from '@/components/attempt';
import { ask, confirm, menu, type MenuItem, notify } from '@/components/confirm';
import { blankCover, coverSeed } from '@/lib/blank-cover';
import { importWords } from '@/lib/import-words';
import { coverUri, deleteSongFile, fileVersion, importFromFiles, type ImportResult, listedCount, scan, unplayableOf } from '@/lib/importer';
import { albums, artistOf, fmtTime, folderOf, formatOf, type Track, UNKNOWN_ALBUM } from '@/lib/library';
import * as P from '@/lib/player';
import { noteTrouble } from '@/lib/rate';
import { createPlaylist, getData, setFlash, setNoShuffle, setRating, useData } from '@/lib/store';
import { F, NUM, S, themed, useC } from '@/theme';
import { errorWords } from '@/lib/error-words';

// ---- icons: SF Symbols on the iPhone, plain glyphs in the browser preview ----
const GLYPH: Record<string, string> = {
  'play.fill': '▶', 'pause.fill': '❚❚', 'forward.fill': '▶▶', 'backward.fill': '◀◀', 'shuffle': '⤮', 'repeat': '↻', 'repeat.1': '↻1',
  'ellipsis': '…', 'music.note': '♪', 'list.bullet': '≡', 'moon.zzz': '☾', 'xmark': '×', 'line.3.horizontal': '≡', 'chevron.down': '▾',
  'chevron.right': '›', 'ellipsis.circle': '⋯', 'folder': '▭', 'gauge.with.needle': '◔', 'gearshape': '⚙', 'gearshape.2': '⚙', 'line.3.horizontal.decrease.circle': '▽',
  'plus': '+', 'music.note.list': '♫', 'checkmark.circle.fill': '✓', 'circle': '○', 'magnifyingglass': '⌕', 'star': '☆',
  'star.fill': '★', 'square.stack': '▤', 'square.stack.fill': '▤', 'clock': '◷', 'chart.bar': '▥', 'arrow.counterclockwise': '↺',
};
/** Drawn for a symbol with no glyph; the store-shot script fails on it, so a missing glyph never reaches a screenshot. */
export const NO_GLYPH = '◦';
/** Every symbol this file draws has a browser glyph (test: icons.test.ts). */
export const GLYPH_NAMES = Object.keys(GLYPH);
export function Icon({ name, size = 22, color }: { name: SFSymbol; size?: number; color?: string }) {
  const c = useC();
  const tint = color ?? c.text;
  const glyph = <Text style={{ fontSize: size * 0.8, lineHeight: size, color: tint, textAlign: 'center', minWidth: size }}>{GLYPH[name] ?? NO_GLYPH}</Text>;
  if (Platform.OS !== 'ios') return glyph;
  return <SymbolView name={name} size={size} tintColor={tint} fallback={glyph} />;
}

/** `on`: a switch-like button (shuffle, repeat); its state is told to VoiceOver and the web, not only shown by colour. */
export function IconButton({ name, label, onPress, size = 24, color, on }: { name: SFSymbol; label: string; onPress: () => void; size?: number; color?: string; on?: boolean }) {
  const st = useSt();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} aria-selected={on}
      hitSlop={8} style={({ pressed }) => [st.iconBtn, pressed && { opacity: 0.6 }]}>
      <Icon name={name} size={size} color={color} />
    </Pressable>
  );
}

// ---- cover art ----
export function Art({ art, seed, size, radius = 6 }: { art: string | null; seed: string; size: number; radius?: number }) {
  const uri = coverUri(art);
  // A cover whose file is missing or damaged: the drawn one instead. Left alone, iOS keeps showing the last good cover.
  const [bad, setBad] = useState<string | null>(null);
  const shown = uri && uri !== bad ? uri : null;
  return <Image source={shown ? { uri: shown } : blankCover(seed)} recyclingKey={shown ?? seed} onError={() => { if (shown) setBad(shown); }}
    style={{ width: size, height: size, borderRadius: radius }} contentFit="cover" accessible={false} accessibilityIgnoresInvertColors transition={shown ? 120 : 0} />;
}

// ---- the song menu ----
/** Long press on a song, or its "…" button. `extra` adds the screen's own items (Remove from this playlist). */
export function songMenu(t: Track, extra: MenuItem[] = []) {
  const items: MenuItem[] = [
    // A queue that couldn't be saved has already said why; no "done" message over it.
    { label: 'Play next', run: () => { let ok = false; if (attempt(() => { ok = P.playNext(t.id); }, "Couldn't change the queue") && ok) setFlash(`Playing next: ${t.title}`); } },
    { label: 'Add to queue', run: () => { let ok = false; if (attempt(() => { ok = P.addToQueue(t.id); }, "Couldn't change the queue") && ok) setFlash(`Added to the queue: ${t.title}`); } },
    { label: 'Add to a playlist…', run: () => router.push({ pathname: '/add-to-playlist', params: { ids: t.id } }) },
  ];
  if (t.album) {
    const key = albums(getData().tracks).find(a => a.tracks.some(x => x.id === t.id))?.key;
    if (key) items.push({ label: 'Go to album', run: () => router.push({ pathname: '/album/[key]', params: { key } }) });
  }
  items.push({ label: 'Go to artist', run: () => router.push({ pathname: '/artist/[name]', params: { name: artistOf(t) } }) });
  items.push({ label: t.rating ? `Rating: ${'★'.repeat(t.rating)}` : 'Rate…', run: () => rateMenu(t) });
  // The song you never want shuffled in (an intro track, a sound effect, a long live set) stays playable on purpose.
  items.push({ label: t.noShuffle ? 'Play in shuffle again' : "Don't play in shuffle", run: () => {
    if (attempt(() => setNoShuffle(t.id, !t.noShuffle))) setFlash(t.noShuffle ? `${t.title} plays in shuffle again` : `${t.title} stays out of shuffle unless a list has nothing else`);
  } });
  items.push({ label: 'Song info', run: () => songInfo(t) });
  items.push(...extra);
  items.push({ label: 'Delete from iPhone…', danger: true, run: () => void deleteSong(t) });
  menu(t.title, items);
}

const when = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never');

/** Everything Cratebox knows about how you've treated a song, and where it lives. */
export function songInfo(t: Track) {
  const d = getData();
  const lists = d.playlists.filter(p => p.items.includes(t.id)).map(p => p.name).sort((a, b) => a.localeCompare(b));
  const plays = `${t.plays} ${t.plays === 1 ? 'time' : 'times'}`;
  const skips = t.skips ? `${t.skips} ${t.skips === 1 ? 'time' : 'times'}, last on ${when(t.lastSkipped)}` : 'Never';
  notify(t.title, [
    `Played: ${plays}${t.lastPlayed ? `, last on ${when(t.lastPlayed)}` : ''}`,
    `Skipped: ${skips}`,
    `Rating: ${t.rating ? '★'.repeat(t.rating) : 'Not rated'}`,
    `Added: ${when(t.addedAt)}`,
    `Length: ${t.duration ? fmtTime(t.duration) : 'Unknown'} · ${formatOf(t).toUpperCase() || 'Unknown type'}`,
    `Folder: ${folderOf(t) || 'Top level'}`,
    `In shuffle: ${t.noShuffle ? 'No' : 'Yes'}`,
    `On playlists: ${lists.length ? lists.join(', ') : 'None'}`,
  ].join('\n'));
}

function rateMenu(t: Track) {
  menu(`Rate ${t.title}`, [5, 4, 3, 2, 1, 0].map(n => ({
    label: n ? '★'.repeat(n) + '☆'.repeat(5 - n) : 'No rating', run: () => { attempt(() => setRating(t.id, n)); },
  })));
}

async function deleteSong(t: Track) {
  // The file is pinned down while the question is on screen, so only that exact file can be deleted.
  const version = fileVersion(t);
  const ok = await confirm(`Delete "${t.title}"?`, 'The file is removed from Cratebox on this iPhone and from every playlist. This cannot be undone.', 'Delete');
  if (!ok) return;
  try {
    // The file is gone either way; only a finished scan has taken it out of the library and playlists too.
    const outcome = await deleteSongFile(t, await version);
    if (outcome === 'retry') {
      if (await confirm('Nothing was deleted', "Cratebox couldn't check the library safely. Check the music folder before choosing the song again.", 'Try again')) void scan();
      return;
    }
    if (outcome === 'changed') {
      notify('Nothing was deleted', `The file of "${t.title}" changed or moved since you chose Delete, so it may be a different song now. Check the song in your library, then delete it again if you still want to.`);
      void scan();
      return;
    }
    setFlash(outcome === 'ok' ? `Deleted ${t.title}` : `Deleted the file of ${t.title}. The library will catch up at the next check.`);
  } catch (e) { setFlash(`Couldn't delete ${t.title}: ${errorWords(e)}`); }
}

// All entry points share the same cancellable wait. An abandoned picker can
// still answer, but its result and errors belong only to the original tap.
let filesWait: { kind: 'music' | 'backup'; since: number } | null = null;
const DOUBLE_TAP_MS = 1500; // the second half of a double tap is not "stop waiting" (43ce)
const filesListeners = new Set<() => void>();
function subscribeFiles(fn: () => void) {
  filesListeners.add(fn);
  return () => { filesListeners.delete(fn); };
}
export const useFilesWait = () => useSyncExternalStore(subscribeFiles, () => filesWait?.kind, () => undefined);
function showWait(next: typeof filesWait) {
  // Bringing music in is its own errand: a rating waits for the next song. Also as it ends (or is given up), before any
  // screen hears of it: a song can have counted while Files was open.
  if (filesWait?.kind === 'music' || next?.kind === 'music') noteTrouble();
  filesWait = next;
  filesListeners.forEach(fn => fn());
}
export async function withFiles(kind: 'music' | 'backup', work: (cancelled: () => boolean) => Promise<void>) {
  if (filesWait) { if (Date.now() - filesWait.since > DOUBLE_TAP_MS) showWait(null); return; }
  const token = { kind, since: Date.now() };
  showWait(token);
  try { await work(() => filesWait !== token); }
  finally { if (filesWait === token) showWait(null); }
}

/** The Files picker was closed with nothing chosen: often there was nothing to choose, so the empty Library then says how
 *  to get music onto the phone. */
let nothingPicked = false;
export const useNothingPicked = () => useSyncExternalStore(subscribeFiles, () => nothingPicked, () => false);
function setNothingPicked(next: boolean) {
  nothingPicked = next;
  filesListeners.forEach(fn => fn());
}

/** Says what came in. All of it, and it plays: one line in the bar. Anything else: a message that waits to be read. */
export async function tellImport(r: ImportResult): Promise<void> {
  const { title, detail } = importWords(r);
  // Copied but not yet in the library (it couldn't be read or saved just now): never reported as added. Each file
  // counts only once the library really lists it, however the scan ended, and after the retry too.
  if (r.listed < r.added) {
    const n = `${r.added} ${r.added === 1 ? 'song' : 'songs'}`;
    const retry = await confirm(`Copied ${n}, not listed yet`, `The ${r.added === 1 ? 'file is' : 'files are'} safely in Cratebox's folder, but the library couldn't take ${r.added === 1 ? 'it' : r.listed ? `${r.added - r.listed} of them` : 'them'} in just now.${detail ? `\n\n${detail}` : ''}`, 'Try again');
    if (!retry) return;
    await scan();
    const listed = listedCount(r.files);
    if (!listed) { setFlash("Still couldn't update the library. Cratebox tries again each time you open it."); return; }
    // The other files' reasons were in the question above; what won't play is known only now.
    const now = importWords({ added: listed, skipped: [], cantPlay: unplayableOf(r.files) });
    const rest = 'Cratebox tries the rest again each time you open it.';
    if (listed < r.added) {
      if (now.detail) notify(`Added ${listed} of ${r.added}`, `${now.detail}\n\n${rest}`);
      else setFlash(`Added ${listed} of ${r.added}. ${rest}`);
    } else if (now.detail) notify(now.title, now.detail);
    else setFlash(`${now.title}.`);
  } else if (detail) notify(title, detail);
  else setFlash(`${title}.`);
}

/** The Import button: the Files picker, then what came in. */
export const runImport = () => withFiles('music', async cancelled => {
  try {
    const r = await importFromFiles(cancelled);
    if (cancelled()) return;
    if (!r.picked) setNothingPicked(true);
    if (r.added) setNothingPicked(false);
    if (r.added || r.skipped.length) await tellImport(r);
  } catch (e) { if (!cancelled()) notify("Couldn't import", errorWords(e)); }
});

export const KEEPS_PLAYING = 'Cratebox keeps playing when you lock the phone or switch apps.';
/** From the very first play until sound is heard, how to stop listening for it. A song that never starts is no first play:
 *  the line then waits for the next one that does. */
let untilHeard: (() => void) | null = null;
/** Plays from a list; `start` says how. The very first time, one line tells what can't be seen: the music goes on. */
function playFrom(start: () => void) {
  // A saved queue alone is no sign of an earlier play: the phone's player saves an empty one as the app first opens.
  const { settings, tracks } = getData();
  const first = (settings.queue?.at ?? -1) < 0 && !tracks.some(t => t.plays > 0 || t.lastPlayed !== null);
  if (!attempt(start, "Couldn't play") || !first || (getData().settings.queue?.at ?? -1) < 0) return;
  untilHeard ??= P.watchNow(now => {
    if (!now.playing || now.time <= 0) return;
    untilHeard?.();
    untilHeard = null;
    setFlash(KEEPS_PLAYING);
  });
}

/** Asks for a name and makes a playlist; `then` gets its id. */
export async function newPlaylist(then?: (id: string) => void) {
  const name = await ask('New playlist', 'Give it a name.', 'Create');
  if (name === null) return;
  let id = '';
  if (attempt(() => { id = createPlaylist(name).id; }, "Couldn't make the playlist")) then?.(id);
}

// ---- a song row ----
type RowProps = { t: Track; onPress: () => void; number?: number | null; art?: boolean; extra?: MenuItem[]; sub?: string };

export const SongRow = memo(function SongRow({ t, onPress, number, art = true, extra, sub }: RowProps) {
  const st = useSt();
  const c = useC();
  const playing = P.useNow().id === t.id;
  const line2 = sub ?? [t.artist ?? artistOf(t), t.album ?? UNKNOWN_ALBUM].join(' · ');
  // At very large text the words wrap instead of being cut off, and the length moves under them (rule 40c).
  const big = useWindowDimensions().fontScale >= 1.5;
  const lines = big ? undefined : 1;
  // The row and its More button sit side by side (43i): a button inside a button is never reached by VoiceOver, and
  // the browser refuses it. VoiceOver users also get More as an action on the row.
  return (
    <View style={st.rowOuter}>
      <Pressable onPress={t.playable ? onPress : () => { noteTrouble(); setFlash(`This iPhone can't play ${t.title} (the file type isn't supported).`); }}
        onLongPress={() => songMenu(t, extra)} delayLongPress={350}
        accessibilityRole="button" accessibilityLabel={`${t.title}, ${line2}${playing ? ', now playing' : ''}${t.playable ? '' : ', cannot play'}`}
        accessibilityHint="Plays the song. Touch and hold for more."
        accessibilityActions={[{ name: 'more', label: 'More' }]} onAccessibilityAction={() => songMenu(t, extra)}
        style={({ pressed }) => [st.row, st.rowSong, pressed && { backgroundColor: c.cardHigh }]}>
        {art ? <Art art={t.art} seed={coverSeed(t)} size={46} /> : <Text style={[st.num, playing && { color: c.accent }]}>{number ?? ''}</Text>}
        <View style={st.rowText}>
          <Text style={[st.title, playing && { color: c.accent }, !t.playable && { color: c.faint }]} numberOfLines={lines}>{t.title}</Text>
          <Text style={st.sub} numberOfLines={lines}>{line2}</Text>
          {big ? <Text style={st.time}>{fmtTime(t.duration)}</Text> : null}
        </View>
        {big ? null : <Text style={st.time}>{fmtTime(t.duration)}</Text>}
      </Pressable>
      <IconButton name="ellipsis" label={`More for ${t.title}`} onPress={() => songMenu(t, extra)} size={18} color={c.muted} />
    </View>
  );
});

/** A whole screen of songs. Tapping one plays the list from there. Long lists stay fast (only what's on screen is drawn). */
export function SongList({ tracks, header, empty, numbered, art = true, extraFor, sub }: {
  tracks: readonly Track[]; header?: ReactElement; empty?: ReactElement; numbered?: boolean; art?: boolean;
  extraFor?: (t: Track, i: number) => MenuItem[]; sub?: (t: Track) => string;
}) {
  const st = useSt();
  const ids = tracks.map(t => t.id);
  const idsKey = ids.join('|');
  const play = useCallback((i: number) => playFrom(() => P.playList(ids, i)), [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <SafeAreaView style={st.screen} edges={['left', 'right']}>
      <FlatList
        data={tracks as Track[]}
        keyExtractor={(t, i) => `${t.id}:${i}`}
        renderItem={({ item, index }) => (
          <SongRow t={item} onPress={() => play(index)} number={numbered ? item.trackNo ?? index + 1 : null} art={art}
            extra={extraFor?.(item, index)} sub={sub?.(item)} />
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={st.list}
        initialNumToRender={20}
        windowSize={11}
      />
    </SafeAreaView>
  );
}

/** Play and Shuffle side by side at the top of an album, artist or playlist. */
export function PlayShuffle({ tracks }: { tracks: readonly Track[] }) {
  const st = useSt();
  const ids = tracks.map(t => t.id);
  const none = !tracks.some(t => t.playable);
  return (
    <View style={st.playShuffle}>
      <Pressable disabled={none} onPress={() => playFrom(() => P.playList(ids, 0))} accessibilityRole="button" accessibilityLabel="Play"
        style={({ pressed }) => [st.bigBtn, (pressed || none) && { opacity: none ? 0.45 : 0.75 }]}>
        <Icon name="play.fill" size={18} color={useC().accent} /><Text style={st.bigBtnText}>Play</Text>
      </Pressable>
      <Pressable disabled={none} onPress={() => playFrom(() => P.shuffleAll(ids))} accessibilityRole="button" accessibilityLabel="Shuffle"
        style={({ pressed }) => [st.bigBtn, (pressed || none) && { opacity: none ? 0.45 : 0.75 }]}>
        <Icon name="shuffle" size={18} color={useC().accent} /><Text style={st.bigBtnText}>Shuffle</Text>
      </Pressable>
    </View>
  );
}

// ---- the mini player ----
/** What's playing, above the tabs. `inline` is the slim version iOS 26 shows when the tab bar shrinks on scroll. */
export function MiniPlayer({ inline, floating }: { inline?: boolean; floating?: boolean }) {
  const st = useSt();
  const c = useC();
  const now = P.useNow();
  const { tracks } = useData(); // redraws when the song's tags or cover change, not only when the player does
  const t = now.id ? tracks.find(x => x.id === now.id) : undefined;
  if (!t) return null;
  const progress = now.duration > 0 ? Math.min(1, now.time / now.duration) : 0;
  return (
    // The song and the buttons sit side by side, never one inside the other: VoiceOver cannot reach a button inside a
    // button (Play and Next were silent), and the browser refuses a <button> inside a <button>.
    <View style={[st.mini, floating && st.miniFloating, inline && { paddingVertical: 2 }]}>
      <Pressable onPress={() => router.push('/now')} accessibilityRole="button" accessibilityLabel={`Now playing: ${t.title}, ${artistOf(t)}`}
        accessibilityHint="Opens the player" style={st.miniSong}>
        {inline ? null : <Art art={t.art} seed={coverSeed(t)} size={38} radius={5} />}
        <View style={st.rowText}>
          <Text style={st.miniTitle} numberOfLines={1}>{t.title}</Text>
          {inline ? null : <Text style={st.sub} numberOfLines={1}>{t.artist ?? artistOf(t)}</Text>}
        </View>
      </Pressable>
      <IconButton name={now.playing ? 'pause.fill' : 'play.fill'} label={now.playing ? 'Pause' : 'Play'} onPress={P.toggle} size={inline ? 18 : 22} />
      {inline ? null : <IconButton name="forward.fill" label="Next song" onPress={P.next} size={20} />}
      {floating ? <View style={[st.miniBar, { width: `${progress * 100}%`, backgroundColor: c.accent }]} /> : null}
    </View>
  );
}

export const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  list: { paddingBottom: 160, maxWidth: 640, width: '100%', alignSelf: 'center' },
  iconBtn: { minWidth: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: S.m, paddingRight: S.s, paddingVertical: 7 },
  rowOuter: { flexDirection: 'row', alignItems: 'center', paddingRight: S.s },
  rowSong: { flex: 1, minWidth: 0, paddingRight: 0 },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  num: { width: 28, textAlign: 'center', fontFamily: F.sans, fontSize: 15, lineHeight: 20, color: c.muted, ...NUM },
  title: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, color: c.text },
  sub: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, color: c.muted },
  time: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, color: c.faint, ...NUM },
  playShuffle: { flexDirection: 'row', gap: 12, paddingHorizontal: S.m, paddingVertical: S.s },
  bigBtn: { flex: 1, minHeight: 48, borderRadius: 12, backgroundColor: c.cardHigh, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  bigBtnText: { fontFamily: F.sans, fontSize: 17, lineHeight: 22, fontWeight: '600', color: c.accent },
  mini: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 12, paddingRight: 4, paddingVertical: 6, flex: 1 },
  miniFloating: { position: 'absolute', left: 8, right: 8, backgroundColor: c.card, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.line, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  miniSong: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'stretch' },
  miniTitle: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, fontWeight: '600', color: c.text },
  miniBar: { position: 'absolute', left: 0, bottom: 0, height: 2 },
}));
