// The privacy policy, inside the app, so it can be read without a connection.
import { Body, H2, Muted, Screen } from '@/components/ui';

export default function Privacy() {
  return (
    <Screen edges={['left', 'right', 'bottom']}>
      <H2>Cratebox collects no data</H2>
      <Body>Cratebox has no account, no sign-in, no adverts and no analytics, and needs no internet connection. The people who make it never see your music or your library.</Body>

      <H2>Where your music is kept</H2>
      <Body>Your songs are files in Cratebox&apos;s own folder, which you can see in the Files app. Play counts, ratings, playlists and settings are saved in Cratebox&apos;s own storage on this phone. If your phone makes its own backup (for example iCloud Backup), that backup includes them, under your Apple account&apos;s privacy terms.</Body>

      <H2>When anything leaves the phone</H2>
      <Body>Cratebox itself sends your library nowhere. It leaves the phone in two ways only: in the phone&apos;s own backups (such as iCloud Backup), if you have them turned on, and in a library backup you choose to save, which goes wherever you pick in the share sheet.</Body>
      <Body>A library backup holds no music. It lists each song that has a play count, a last-played time, a rating or a skip, is left out of shuffle, or is in a playlist: its file name and place in Cratebox&apos;s folder, title, artist, album and length, play count, when it was last played, rating, when it was added, how often it was skipped and when last, and whether it is left out of shuffle. Then your playlists (names and songs) and smart playlists (name, rules, all or any, limit and sort order), with the time the file was made. Settings are not in it.</Body>

      <H2>Files Cratebox makes</H2>
      <Body>Cover art read from your songs is kept as small picture files in Cratebox&apos;s own storage, and removed when the song is gone. A library backup is first written to a temporary file for the share sheet; Cratebox deletes it when sharing ends, or at the next start if the app was closed first.</Body>

      <H2>Buying Pro</H2>
      <Body>Cratebox Pro is bought through Apple. Apple handles the payment; Cratebox only learns whether this Apple account owns Pro, and remembers that in the phone&apos;s keychain so Pro works offline. To know that, it asks Apple&apos;s App Store whether this Apple account owns Pro when the app opens and each time you come back to it, and asks for the price to show; nothing about your music or library goes with those requests. They are the only network requests Cratebox makes.</Body>

      <H2>Permissions</H2>
      <Body>Cratebox asks for no permissions. Importing and restoring use the phone&apos;s own file picker, which shows Cratebox only the files you choose. The lock screen controls show the song that is playing.</Body>

      <H2>Deleting your data</H2>
      <Body>Deleting a song from its menu deletes the file. Deleting the app removes your music, library and settings from this phone, except a small note in the phone&apos;s keychain saying whether this phone has Pro, which can stay until the phone is reset. Files you shared elsewhere, and your phone&apos;s own backups, are not touched.</Body>

      <Muted>Last updated 23 November 2026.</Muted>
    </Screen>
  );
}
