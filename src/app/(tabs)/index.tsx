// Library: every song, album, artist and folder, plus the free automatic lists.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, FlatList, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Art, Icon, IconButton, PlayShuffle, runImport, SongList, useFilesWait, useNothingPicked } from '@/components/music';
import { Button, HEADING_MAX, Muted, Segmented, useBigText } from '@/components/ui';
import { useScanProgress } from '@/lib/importer';
import { albums, artists, fmtCount, folders, sortSongs } from '@/lib/library';
import { useNow } from '@/lib/player';
import { usePro } from '@/lib/pro';
import { askOnLibrary, libraryLeft, libraryShown, noteTrouble, writeDownAsks } from '@/lib/rate';
import { getData, getSavedData, setSetting, useData, useNotices } from '@/lib/store';
import { F, S, themed, useC } from '@/theme';

type View_ = 'songs' | 'albums' | 'artists' | 'folders';

function Header({ view, setView, tiles }: { view: View_; setView: (v: View_) => void; tiles: boolean }) {
  const st = useSt();
  const c = useC();
  const { tracks } = useData();
  const scan = useScanProgress();
  const waiting = useFilesWait();
  const big = useBigText();
  // VoiceOver ignores live regions, so the start and end of a scan, and any scan error, are spoken on iOS.
  const wasBusy = useRef(scan.busy);
  useEffect(() => {
    const was = wasBusy.current;
    wasBusy.current = scan.busy;
    if (Platform.OS !== 'ios' || was === scan.busy) return;
    if (scan.busy) AccessibilityInfo.announceForAccessibility('Reading your music.');
    else if (!scan.error) AccessibilityInfo.announceForAccessibility('Finished reading your music.');
  }, [scan.busy]); // eslint-disable-line react-hooks/exhaustive-deps -- once per change of state, not per file
  useEffect(() => {
    if (scan.error && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(scan.error);
  }, [scan.error]);
  return (
    <View style={st.header}>
      <View style={st.titleRow}>
        <Text style={st.title} accessibilityRole="header" maxFontSizeMultiplier={HEADING_MAX}>Library</Text>
        <IconButton name={waiting ? 'xmark' : 'plus'} label={waiting ? 'Stop waiting for Files' : 'Import music from Files'} onPress={() => void runImport()} color={c.accent} />
        <IconButton name="gearshape" label="Settings" onPress={() => router.push('/settings')} color={c.accent} />
      </View>
      {waiting && !scan.busy ? <Muted accessibilityLiveRegion="polite">Tap × to stop waiting for Files.</Muted> : null}
      {scan.busy ? <Muted accessibilityLiveRegion="polite">Reading your music… {scan.total ? `${scan.done} of ${scan.total}` : ''}</Muted> : null}
      {scan.error && !scan.inboxStalled ? <Muted style={{ color: c.danger }}>{scan.error}</Muted> : null}
      {tracks.length ? (
        <>
          {tiles ? <View style={st.shortcuts}>
            {([['recent', 'Recently added', 'clock'], ['most', 'Most played', 'chart.bar'], ['played', 'Recently played', 'arrow.counterclockwise'],
              ['forgotten', 'Forgotten favourites', 'star'], ['never', 'Never played', 'music.note']] as const).map(([k, label, icon]) => (
              <Pressable key={k} onPress={() => router.push({ pathname: '/list/[kind]', params: { kind: k } })} accessibilityRole="button" accessibilityLabel={label}
                style={({ pressed }) => [st.shortcut, big && { flexBasis: '45%' }, pressed && { opacity: 0.7 }]}>
                <Icon name={icon} size={18} color={c.accent} />
                {/* Three to a row cut "Recently" in half at large text: two to a row then, and all the words. */}
                <Text style={st.shortcutText} numberOfLines={big ? undefined : 2} maxFontSizeMultiplier={2}>{label}</Text>
              </Pressable>
            ))}
          </View> : null}
          <Segmented<View_> options={[['songs', 'Songs'], ['albums', 'Albums'], ['artists', 'Artists'], ['folders', 'Folders']]} value={view} onChange={setView} />
        </>
      ) : null}
    </View>
  );
}

/** One way to get music in: what it is about in bold, then what to do. */
function Way({ lead, children }: { lead: string; children: string }) {
  const st = useSt();
  return <Muted><Text style={st.lead}>{lead}</Text> {children}</Muted>;
}

const FROM_COMPUTER = 'Connect this iPhone, open Finder on a Mac or the Apple Devices app on Windows, choose Files, and drop your music folders onto Cratebox.';
const STREAMING = "Songs in Apple Music and other streaming apps can't be opened anywhere else. Cratebox needs the files themselves.";
const NOTHING_THERE = 'Nothing in Files to pick?';

function Empty() {
  const waiting = useFilesWait();
  const nothingPicked = useNothingPicked();
  const st = useSt();
  const scan = useScanProgress();
  useEffect(() => { if (nothingPicked && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(`${NOTHING_THERE} Ways to add music are below the Import button.`); }, [nothingPicked]);
  if (scan.busy) return null;
  // What stands above the button never changes, so it never moves under a finger; only the words below it do.
  return (
    <View style={st.empty}>
      <Text style={st.emptyTitle} accessibilityRole="header">Your crate is empty</Text>
      <Muted>Cratebox plays the music files you own: MP3, M4A (AAC and Apple Lossless), FLAC, WAV and AIFF.</Muted>
      <Button label={waiting ? 'Stop waiting for Files' : 'Import from Files'} onPress={() => void runImport()} big />
      {nothingPicked ? (
        <>
          <Text style={st.emptyAsk} accessibilityRole="header">{NOTHING_THERE}</Text>
          <Muted>Files shows what is saved on this iPhone or in iCloud Drive. To get music there:</Muted>
          <Way lead="Bought or downloaded.">Songs you download in Safari land in Files, in the Downloads folder. If an album comes as a .zip, tap it there to unpack it.</Way>
          <Way lead="On a computer.">{`Copy the songs to iCloud Drive. Or skip Files: ${FROM_COMPUTER[0].toLowerCase()}${FROM_COMPUTER.slice(1)}`}</Way>
          <Way lead="Streaming.">{STREAMING}</Way>
        </>
      ) : (
        <>
          <Muted>Pick as many songs as you like. Cratebox keeps its own copies; the originals stay where they are.</Muted>
          <Way lead="Music on a computer?">{FROM_COMPUTER}</Way>
          <Way lead="Streaming?">{STREAMING}</Way>
        </>
      )}
    </View>
  );
}

/** Apple's rating prompt (rate.ts), when the person is back on the Library, from another screen or another app, and all is well. */
function RatingMoment() {
  const { saveFailed, readFailed, problem } = useNotices();
  const { saveWarning } = usePro();
  const { busy, error, inboxStalled } = useScanProgress();
  const { failed } = useNow();
  const waiting = useFilesWait();
  const wrong = saveFailed || readFailed || !!problem || saveWarning || !!error || inboxStalled || failed;
  const calm = !wrong && !busy && !waiting;
  // Also as it is put right: a song played before that is no reason to ask now.
  useEffect(() => { if (!wrong) return; noteTrouble(); return noteTrouble; }, [wrong]);
  // Whether the person is looking at the Library, apart from whether all is calm there: coming back reads the music folder
  // again, which only puts the prompt off, while leaving drops it (rate.ts).
  useFocusEffect(useCallback(() => {
    if (AppState.currentState === 'active') libraryShown();
    const sub = AppState.addEventListener('change', s => { if (s === 'active') libraryShown(); else libraryLeft(); });
    return () => { libraryLeft(); sub.remove(); };
  }, []));
  useFocusEffect(useCallback(() => {
    if (!calm) return;
    writeDownAsks(getSavedData(), setSetting);
    let here = true;
    const ask = () => void askOnLibrary(getData, used => { try { setSetting('rateAsked', used); return true; } catch { return false; } }, () => here);
    ask();
    const sub = AppState.addEventListener('change', s => { if (s === 'active') ask(); });
    return () => { here = false; sub.remove(); };
  }, [calm]));
  return null;
}

export default function Library() {
  return <><RatingMoment /><Lists /></>;
}

const listenedTo = () => getData().tracks.some(t => t.plays > 0 || t.lastPlayed !== null);

function Lists() {
  const st = useSt();
  const c = useC();
  const { tracks } = useData();
  const [view, setView] = useState<View_>('songs');
  // The lists that sort by listening wait until there has been some: before that they are empty, and on a small phone they
  // push the person's first songs off the screen. Looked at only as the Library comes into view, so no row moves under a tap.
  const [tiles, setTiles] = useState(listenedTo);
  useFocusEffect(useCallback(() => setTiles(listenedTo()), []));
  // The album grid is sized from the list's measured width, never the window's (split view, Stage Manager).
  const win = useWindowDimensions();
  const [measured, setMeasured] = useState(0);
  const width = measured || win.width;
  const songs = useMemo(() => sortSongs(tracks), [tracks]);
  const albumList = useMemo(() => (view === 'albums' ? albums(tracks) : []), [tracks, view]);
  const artistList = useMemo(() => (view === 'artists' ? artists(tracks) : []), [tracks, view]);
  const folderList = useMemo(() => (view === 'folders' ? folders(tracks) : []), [tracks, view]);
  const header = <Header view={view} setView={setView} tiles={tiles} />;

  if (!tracks.length || view === 'songs') {
    return <SongList tracks={songs} header={<>{header}{songs.length ? <PlayShuffle tracks={songs} /> : null}</>} empty={<Empty />} />;
  }
  if (view === 'albums') {
    const cols = width >= 600 ? 3 : 2;
    const size = (Math.min(width, 640) - S.m * 2 - S.m * (cols - 1)) / cols;
    return (
      <SafeAreaView style={st.screen} edges={['left', 'right']}>
        <FlatList key={cols} onLayout={e => { const w = Math.round(e.nativeEvent.layout.width); if (w > 0) setMeasured(w); }} data={albumList} numColumns={cols} keyExtractor={a => a.key} ListHeaderComponent={header}
          contentInsetAdjustmentBehavior="automatic" contentContainerStyle={st.list} columnWrapperStyle={{ gap: S.m, paddingHorizontal: S.m }}
          renderItem={({ item: a }) => (
            <Pressable onPress={() => router.push({ pathname: '/album/[key]', params: { key: a.key } })} style={({ pressed }) => [{ width: size, gap: 4, marginBottom: S.m }, pressed && { opacity: 0.7 }]}
              accessibilityRole="button" accessibilityLabel={`${a.title}, ${a.artist}`}>
              <Art art={a.art} seed={a.title} size={size} radius={8} />
              <Text style={st.cardTitle} numberOfLines={1}>{a.title}</Text>
              <Text style={st.cardSub} numberOfLines={1}>{a.artist}</Text>
            </Pressable>
          )} />
      </SafeAreaView>
    );
  }
  const rows = view === 'artists'
    ? artistList.map(a => ({ key: a.name, title: a.name, sub: `${a.albums ? `${a.albums} ${a.albums === 1 ? 'album' : 'albums'}, ` : ''}${fmtCount(a.tracks.length, 0)}`, art: a.tracks.find(t => t.art)?.art ?? null,
      go: () => router.push({ pathname: '/artist/[name]', params: { name: a.name } }) }))
    : folderList.map(f => ({ key: f.path || '.', title: f.path.split('/').pop() || 'Loose songs',
      // The folder's own name first; where it sits goes in the small line, so deep paths stay readable.
      sub: [f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '', fmtCount(f.tracks.length, f.tracks.reduce((s, t) => s + (t.duration ?? 0), 0))].filter(Boolean).join(' · '), art: f.tracks.find(t => t.art)?.art ?? null,
      go: () => router.push({ pathname: '/folder', params: { path: f.path } }) }));
  return (
    <SafeAreaView style={st.screen} edges={['left', 'right']}>
      <FlatList data={rows} keyExtractor={r => r.key} ListHeaderComponent={header} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={st.list}
        renderItem={({ item: r }) => (
          <Pressable onPress={r.go} accessibilityRole="button" accessibilityLabel={`${r.title}, ${r.sub}`} style={({ pressed }) => [st.row, pressed && { backgroundColor: c.cardHigh }]}>
            <Art art={r.art} seed={r.title} size={46} radius={view === 'artists' ? 23 : 6} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={st.cardTitle} numberOfLines={1}>{r.title}</Text>
              <Text style={st.cardSub} numberOfLines={1}>{r.sub}</Text>
            </View>
            <Icon name="chevron.right" size={14} color={c.faint} />
          </Pressable>
        )} />
    </SafeAreaView>
  );
}

const useSt = themed(c => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  list: { paddingBottom: 160, maxWidth: 640, width: '100%', alignSelf: 'center' },
  header: { paddingHorizontal: S.m, paddingTop: S.s, paddingBottom: S.s, gap: S.m },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  title: { flex: 1, fontFamily: F.serif, fontSize: 32, lineHeight: 40, fontWeight: '600', color: c.text },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  shortcut: { flexGrow: 1, flexBasis: '30%', minHeight: 64, borderRadius: 12, backgroundColor: c.card, borderWidth: 1, borderColor: c.line, padding: 10, gap: 4, justifyContent: 'space-between' },
  shortcutText: { fontFamily: F.sans, fontSize: 14, lineHeight: 18, fontWeight: '600', color: c.text },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: S.m, paddingVertical: 7 },
  cardTitle: { fontFamily: F.sans, fontSize: 16, lineHeight: 21, fontWeight: '600', color: c.text },
  cardSub: { fontFamily: F.sans, fontSize: 14, lineHeight: 19, color: c.muted },
  empty: { padding: S.m, gap: S.m, marginTop: S.l },
  emptyAsk: { fontFamily: F.serif, fontSize: 20, lineHeight: 26, fontWeight: '600', color: c.text },
  lead: { fontWeight: '600', color: c.text },
  emptyTitle: { fontFamily: F.serif, fontSize: 24, lineHeight: 30, fontWeight: '600', color: c.text },
}));
