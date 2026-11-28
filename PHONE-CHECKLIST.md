# iPhone checks for Cratebox

Things only a real iPhone can show. Install the TestFlight build (Expo Go cannot run Cratebox: it needs background
audio and in-app purchase). Tell Claude what looked wrong or felt slow (a screenshot helps).
Have a few songs ready in the Files app: some MP3, one M4A with cover art, one FLAC, one WAV, and one file that is
not music (a PDF renamed to `.mp3`).

## Slice 1 (10 minutes): the first-time listener
- [ ] First run: the empty Library says how to add music. Tap +, pick the songs in Files. "Reading your music…" counts
      up, then every song is in Songs, Albums, Artists and Folders. The renamed PDF is listed as "can't play".
- [ ] Tap a song: it plays. Lock the phone: it keeps playing, and the Lock Screen shows the title, artist, cover,
      play/pause and skip. Skip from the Lock Screen and from headphones or AirPods.
- [ ] A phone call or a Siri request mid-song: the music pauses and comes back after.
- [ ] Unplug wired headphones or take out AirPods mid-song: the music pauses, never blasts from the speaker.
- [ ] Now playing: drag the progress bar, shuffle and repeat (VoiceOver says "selected" when on), open the queue,
      Play next and Add to queue from a song's ⋯ menu.
- [ ] Playlists: make one, add songs, reorder, remove one. Close the app fully and reopen: it is all still there,
      and the last song is ready where it stopped.

## Slice 2: the person with a big folder
- [ ] Copy a whole album folder in from a Mac or PC (Finder or iTunes file sharing): the Folders view shows it as
      it was made. Pull down or reopen: the new songs appear without a second import.
- [ ] Rename a song file in Files, reopen Cratebox: play count and playlists stay with it.
- [ ] Delete a song file in Files, reopen: it leaves the library and its playlists, nothing crashes; a playlist
      that only had that song says it is empty.
- [ ] With 2,000+ songs: scrolling Songs is smooth, typing in Search answers at once, the Playlists tab opens at once.

## Slice 3: the buyer (Pro)
- [ ] Without Pro: speed, sleep timer, smart playlists, themes and backups each lead to the Pro screen. The price
      comes from the App Store ("Getting the price…" first, Try again with no internet).
- [ ] Buy with the sandbox account: Pro unlocks at once. Delete and reinstall, then Restore purchase: Pro comes back.
- [ ] Sleep timer "after this song" stops at the song's end, with the screen locked.
- [ ] Smart playlist "Rated 4 stars or more": rate a song 4 stars, it appears in the list.
- [ ] Settings > Save a backup, then Restore from a backup: play counts, ratings and playlists come back; restoring
      the same backup twice adds nothing the second time.

## Now and then
- [ ] Dark mode and each theme: every screen is readable.
- [ ] Largest text size (Settings > Accessibility > Display & Text Size > Larger Text, slider to the end): song rows
      wrap instead of cutting titles off, Now playing's controls wrap onto two lines, nothing overlaps.
- [ ] VoiceOver on: every button says what it does; a song row's More is on the rotor; scan start and end are spoken.
- [ ] Airplane mode: everything plays (nothing needs the internet except buying Pro).
- [ ] iPhone SE size (or Display Zoom): the cover on Now playing and the album grid fit with nothing cut off.
- [ ] iOS 26 glass: tab bar and the Queue, Add songs and Settings headers look right in light and dark; the first
      row of each list is not hidden under the header.
- [ ] Double tap: tap "Make playlist" or Save twice fast. Exactly one is made.
- [ ] Settings > Privacy policy opens and reads correctly with no internet.
