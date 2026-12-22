// Settings: the colour theme, the library (rebuild, import), the library backup, Pro and privacy.
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { View } from 'react-native';

import { attempt } from '@/components/attempt';
import { confirm, notify } from '@/components/confirm';
import { runImport, useFilesWait, withFiles } from '@/components/music';
import { Body, Chip, Chips, Group, H2, Muted, Row, Screen } from '@/components/ui';
import { planRestore, saveBackupFile } from '@/lib/backup-file';
import { scan, useScanProgress } from '@/lib/importer';
import { usePro } from '@/lib/pro';
import { NEEDS_PRO } from '@/lib/pro-common';
import { pickText } from '@/lib/share';
import { getData, libraryDamaged, needsPaid, replaceLibrary, setFlash, setSetting, useData } from '@/lib/store';
import { shownTheme, THEME_NAMES } from '@/theme';
import { errorWords } from '@/lib/error-words';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function Settings() {
  const d = useData();
  const { pro } = usePro();
  const progress = useScanProgress();
  const waiting = useFilesWait();

  const pickTheme = (t: (typeof THEME_NAMES)[number][0]) => {
    if (needsPaid('theme', t)) { router.push('/pro'); return; } // read at the tap, through the one gate (43cd)
    attempt(() => setSetting('theme', t), "Couldn't change the theme");
  };

  const saveBackup = async () => {
    try {
      let r = await saveBackupFile();
      if (r === 'damaged') {
        const go = await confirm('Part of your library is damaged', `This backup will leave out ${plural(libraryDamaged(), 'unreadable item', 'unreadable items')}, so keep your older backup.`, 'Save anyway');
        if (!go) return;
        r = await saveBackupFile(new Date(), true);
      }
      if (r === 'pro') { notify('Cratebox Pro', NEEDS_PRO.backup); router.push('/pro'); }
      else if (r === 'unreadable') notify("Couldn't save the backup", libraryDamaged()
        ? `Cratebox couldn't read ${plural(libraryDamaged(), 'saved item', 'saved items')}, so there was nothing to back up.`
        : 'Your saved library could not be read just now, so a backup would come out empty. Nothing was saved. Close Cratebox fully and open it again, then save the backup.');
    } catch (e) { notify("Couldn't save the backup", errorWords(e)); }
  };

  // Restoring is free, so a backup made with Pro still comes back after a reinstall before Pro is restored.
  const restore = () => withFiles('backup', async cancelled => {
    try {
      const text = await pickText();
      if (cancelled() || text === null) return;
      const r = planRestore(text);
      if (!attempt(() => replaceLibrary(r.next), "Couldn't restore")) return;
      const parts = [
        `${plural(r.found, 'song', 'songs')} got back ${r.found === 1 ? 'its' : 'their'} plays and ratings.`,
        r.playlistsAdded ? `${plural(r.playlistsAdded, 'playlist', 'playlists')} added.` : '',
        r.smartAdded ? `${plural(r.smartAdded, 'smart playlist', 'smart playlists')} added.` : '',
        r.notFound ? `${plural(r.notFound, "song in the backup isn't", "songs in the backup aren't")} in your library yet; copy the music files over, then restore again.` : '',
        r.adjusted ? `${plural(r.adjusted, 'song', 'songs')} had a play count, rating or date in the backup that couldn't be right; ${r.adjusted === 1 ? 'that number was' : 'those numbers were'} left out or kept in range.` : '',
      ];
      notify('Restored', parts.filter(Boolean).join(' '));
    } catch (e) { if (!cancelled()) notify("Couldn't restore", errorWords(e)); }
  });

  const rebuild = async () => {
    try {
      const outcome = await scan(true);
      if (outcome === 'ok') setFlash(`Library checked: ${plural(getData().tracks.length, 'song', 'songs')}.`);
      else if (outcome === 'unreadable') notify("Couldn't check the library", 'Your saved library could not be read, so nothing was changed. Close Cratebox fully and open it again.');
      else notify("Couldn't check the library", "Cratebox couldn't look through its music folder. Try again in a moment.");
    }
    catch (e) { notify("Couldn't check the library", errorWords(e)); }
  };

  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <Group>
        <Row label="Cratebox Pro" value={pro ? 'On ›' : '›'} onPress={() => router.push('/pro')} />
      </Group>

      <H2>Theme</H2>
      <Chips>
        {THEME_NAMES.map(([key, label]) => (
          <Chip key={key} label={key === 'paper' || pro ? label : `${label} · Pro`} on={shownTheme(d.settings.theme, pro) === key} onPress={() => pickTheme(key)}
            hint={key !== 'paper' && !pro ? 'Part of Cratebox Pro' : undefined} />
        ))}
      </Chips>

      <H2>Library</H2>
      <Group>
        <Row label={waiting ? 'Waiting for Files… Tap to cancel' : 'Import from Files'} onPress={() => { void runImport(); }} hint="Copies songs into Cratebox's folder" />
        <Row label={progress.busy ? `Checking… ${progress.done} of ${progress.total}` : 'Check the music folder again'} value={plural(d.tracks.length, 'song', 'songs')}
          onPress={() => { if (!progress.busy) void rebuild(); }} hint="Reads every song's details again, for songs you changed on a computer" />
      </Group>
      <Muted>Songs are kept in Cratebox&apos;s folder in the Files app (On My iPhone, Cratebox). Drag music in there from a computer, AirDrop or any app, and it appears here.</Muted>

      <H2>Library backup</H2>
      <Group>
        <Row label="Save a library backup" value={pro ? '' : 'Pro'} onPress={() => { void saveBackup(); }} />
        <Row label={waiting ? 'Waiting for Files… Tap to cancel' : 'Restore from a backup'} onPress={() => { void restore(); }} />
      </Group>
      <Muted>A backup is a small file with your playlists, smart playlists, play counts and ratings. The music files are not in it; they are yours in the Files app. Restoring adds to what is here and never deletes anything.</Muted>

      <Group>
        <Row label="Privacy policy" onPress={() => router.push('/privacy')} />
      </Group>
      <View style={{ gap: 6 }}>
        <Body>Cratebox has no account, no adverts and no tracking, and needs no internet. Your music and library are kept on this phone and in its own backup.</Body>
        <Muted>Version {Constants.expoConfig?.version ?? '1.0'}</Muted>
      </View>
    </Screen>
  );
}
