#!/bin/bash
# Robot run of the real Cratebox on a simulated iPhone (App Pipeline/PLAYBOOK-qa.md).
#   e2e/run.sh <path to the built .app> [output folder]
# Needs: Xcode, Maestro on PATH, python3 with Pillow.
set -uo pipefail
RUN_STARTED="$(date '+%Y-%m-%d %H:%M:%S')"  # the app log is read from here, however long the run takes
APP="$1"
OUT="${2:-e2e-out}"
HERE="$(cd "$(dirname "$0")" && pwd)"
BUNDLE=app.cratebox
# Nothing from an earlier run may be measured as if it were this one's.
rm -rf "$OUT"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
touch "$OUT/.started"
export MAESTRO_CLI_NO_ANALYTICS=1
export MAESTRO_DISABLE_UPDATE_CHECK=true
export MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
export MAESTRO_DRIVER_STARTUP_TIMEOUT=240000

# The newest iOS the Mac has, on a large ordinary iPhone.
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
d = json.load(sys.stdin)["devices"]
best = None
for runtime, devs in d.items():
    m = re.search(r"iOS-(\d+)-(\d+)", runtime)
    if not m:
        continue
    ver = (int(m.group(1)), int(m.group(2)))
    for x in devs:
        n = x["name"]
        if not n.startswith("iPhone"):
            continue
        rank = (ver, "Pro Max" in n, "Pro" in n, n)
        if best is None or rank > best[0]:
            best = (rank, x["udid"], n, runtime)
if not best:
    sys.exit("no iPhone simulator on this Mac")
print(best[1])
print(best[2], best[3], file=sys.stderr)
')
test -n "$UDID" || exit 1
echo "Simulator: $UDID"
# The robot's keyboard types exactly what it is told (APP-CHECKLIST 43au). Set before the phone starts.
xcrun simctl shutdown "$UDID" 2>/dev/null || true
# A second try after the simulator itself died starts from a wiped phone, so flow 01 again meets a first run.
if [ "${E2E_ERASE:-0}" = 1 ]; then
  xcrun simctl erase "$UDID" || exit $?
  echo "Simulator wiped for the second try"
fi
PREFS="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library/Preferences/com.apple.Preferences"
for K in KeyboardAutocorrection KeyboardCheckSpelling KeyboardPrediction KeyboardShowPredictionBar KeyboardInlinePredictions; do
  defaults write "$PREFS" "$K" -bool NO
done
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b | tail -2
# Upgrade run (APP-CHECKLIST 43ez, 43gp; added by App Pipeline tools/add_upgrade_run.py): with E2E_OLD_APP set, the
# version live on the store runs the flows before E2E_SWITCH_BEFORE, then the app under test is installed over it with
# its data kept, as an App Store update does; after the first flow on the new build every row the old version saved
# must be unchanged (check_kept_rows.py), and the rest of the flows run on the carried-over data.
OLD_APP="${E2E_OLD_APP:-}"
SWITCH_BEFORE="${E2E_SWITCH_BEFORE:-04-pro-locked}"
KEPT_IGNORE="${E2E_KEPT_IGNORE:-}"
UPDATED=0; KEPT_CHECKED=0  # never taken from the caller's environment
plistof() { /usr/libexec/PlistBuddy -c "Print :$2" "$1/Info.plist" 2>/dev/null; }
# Copies every SQLite database of the app (with its journal, then folded in) into $1; fails when there is none.
app_dbs() {
  local DATA F X
  DATA="$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data 2>/dev/null)" || return 1
  rm -rf "$1"; mkdir -p "$1"
  while read -r F; do
    [ -n "$F" ] || continue
    cp "$F" "$1/" || return 1
    for X in -wal -shm; do [ -f "$F$X" ] && cp "$F$X" "$1/"; done
  done < <(find "$DATA" \( -name '*.db' -o -name '*.sqlite' \) -type f 2>/dev/null)
  for F in "$1"/*.db "$1"/*.sqlite; do [ -f "$F" ] && sqlite3 "$F" "pragma wal_checkpoint(TRUNCATE);" >/dev/null 2>&1; done
  find "$1" -maxdepth 1 -type f \( -name '*.db' -o -name '*.sqlite' \) | grep -q .
}
kept_rows() {
  xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
  sleep 2
  app_dbs "$OUT/db-after-update" || { echo "FAILED: the new build's database could not be copied"; return 1; }
  python3 "$HERE/check_kept_rows.py" "$OUT/db-before-update" "$OUT/db-after-update" --ignore "$KEPT_IGNORE"
}
if [ -n "$OLD_APP" ]; then
  test -d "$OLD_APP" || { echo "ROBOT RUN FAILED: no old app at $OLD_APP"; exit 1; }
  OLD_V="$(plistof "$OLD_APP" CFBundleShortVersionString)"; NEW_V="$(plistof "$APP" CFBundleShortVersionString)"
  for A in "$OLD_APP" "$APP"; do
    [ "$(plistof "$A" CFBundleIdentifier)" = "$BUNDLE" ] || { echo "ROBOT RUN FAILED: $A is not $BUNDLE"; exit 1; }
  done
  [ -n "$OLD_V" ] && [ -n "$NEW_V" ] && [ "$OLD_V" != "$NEW_V" ] ||
    { echo "ROBOT RUN FAILED: old app version '$OLD_V' and new '$NEW_V' must both be set and differ"; exit 1; }
  # The workflow names the live build's commit: the old app must have been built from exactly that.
  if [ -n "${E2E_OLD_COMMIT:-}" ] && [ "$(head -1 "$(dirname "$OLD_APP")/BUILT-FROM.txt" 2>/dev/null)" != "commit $E2E_OLD_COMMIT" ]; then
    echo "ROBOT RUN FAILED: the old app was not built from the live commit $E2E_OLD_COMMIT"; exit 1
  fi
  echo "UPGRADE RUN: old app $OLD_V ($(head -1 "$(dirname "$OLD_APP")/BUILT-FROM.txt" 2>/dev/null)) runs the flows before $SWITCH_BEFORE, then $NEW_V is installed over it"
  python3 "$HERE/check_kept_rows.py" --selftest || { echo "ROBOT RUN FAILED: check_kept_rows.py misjudged its samples"; exit 1; }
fi
xcrun simctl install "$UDID" "${OLD_APP:-$APP}" || exit 1
if [ -n "$OLD_APP" ]; then
  [ "$(plistof "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" app)" CFBundleShortVersionString)" = "$OLD_V" ] ||
    { echo "ROBOT RUN FAILED: the old version is not the one installed"; exit 1; }
fi
NAME="$(basename "$APP" .app)"
# What the app and the phone were doing when a flow failed, kept before any retry (APP-CHECKLIST 43gv): a blank screen
# tree can also be the app frozen while iOS shows its saved picture, so the main thread is printed into the log.
stood() {
  xcrun simctl io "$UDID" screenshot "$OUT/$F-at-failure.png" >/dev/null 2>&1 || true
  local PID; PID="$(pgrep -f "\.app/$NAME\$" | head -1)"
  if [ -n "$PID" ]; then
    echo "The app was running (pid $PID); where its threads stood: $F-where-the-app-stood.txt"
    sample "$PID" 3 -file "$OUT/$F-where-the-app-stood.txt" >/dev/null 2>&1 || true
    awk '/Call graph:/{on=1} on' "$OUT/$F-where-the-app-stood.txt" 2>/dev/null | head -45 || true
  else
    echo "The app was not running when the flow failed (processes with its name: $(pgrep -fl "$NAME" | head -3))."
  fi
  xcrun simctl spawn "$UDID" log show --last 3m --style compact \
    --predicate "process == \"$NAME\" OR (process == \"SpringBoard\" AND eventMessage CONTAINS[c] \"$BUNDLE\")" \
    > "$OUT/$F-system-log.txt" 2>/dev/null || true
  echo "System log, last lines ($F-system-log.txt):"; tail -25 "$OUT/$F-system-log.txt" | cut -c1-220
}

container() { xcrun simctl get_app_container "$UDID" "$BUNDLE" data 2>/dev/null; }
# The music folder (Documents, what the Files app shows as "Cratebox").
docs() { local D; D="$(container)" || return 1; echo "$D/Documents"; }
# The app's own database, read directly: the screen showing a song is not proof that anything was stored.
db() {
  local DATA
  DATA="$(container)" || return 1
  find "$DATA" -name cratebox.db -type f 2>/dev/null | head -1
}
# check_rows <what> <expected output> <sql>
check_rows() {
  local FILE GOT=""
  for _ in $(seq 1 10); do
    FILE="$(db)"
    if [ -n "$FILE" ]; then
      GOT="$(sqlite3 -readonly "$FILE" "$3" 2>&1 | tr '\n' ';')"
      if [ "$GOT" = "$2" ]; then echo "Database: $1 (ok: $GOT)"; return 0; fi
    fi
    sleep 2
  done
  echo "FAILED: the app's database $1: got '${GOT:-no database file}', needed '$2'."
  return 1
}
# What a Cancel, a Pro screen or a restart must never change: every song's identity, file and tags, and every
# playlist with its songs in order (APP-CHECKLIST 43ao). Play counts are left out on purpose: a song that played
# may count a play, which is the app working, not a change made by the tap under test.
KEEP_Q1="select id, file, title, artist, album, track_no, duration, rating, playable from track order by id"
KEEP_Q2="select id, name, items from playlist order by id"
snapshot() { python3 "$HERE/check_same.py" dump "$(db)" "$OUT/$1.json" --query "$KEEP_Q1" --query "$KEEP_Q2"; }
same_as() { python3 "$HERE/check_same.py" same "$(db)" "$OUT/$1.json" --query "$KEEP_Q1" --query "$KEEP_Q2"; }
# What the Files app shows as "On My iPhone": the shared folder of its own storage provider. It is there once Files has run.
on_my_iphone() {
  local P G T
  for T in 1 2; do
    for P in "$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Containers/Shared/AppGroup"/*/.com.apple.mobile_container_manager.metadata.plist; do
      G="$(/usr/libexec/PlistBuddy -c 'Print :MCMMetadataIdentifier' "$P" 2>/dev/null)"
      if [ "$G" = group.com.apple.FileProvider.LocalStorage ]; then
        mkdir -p "$(dirname "$P")/File Provider Storage" && echo "$(dirname "$P")/File Provider Storage"; return
      fi
    done
    [ $T = 1 ] && { xcrun simctl launch "$UDID" com.apple.DocumentsApp >/dev/null 2>&1; sleep 10; xcrun simctl terminate "$UDID" com.apple.DocumentsApp >/dev/null 2>&1; }
  done
  return 1
}
PLAYLIST_SQL="select p.name, json_array_length(p.items), (select title from track where id = json_extract(p.items, '\$[0]')) from playlist p"
# The song at the player's place in the queue, and how often it was listened to.
PLAYER_SQL="select title, plays from track where id = (select json_extract(value, '\$.order[' || json_extract(value, '\$.at') || ']') from setting where key = 'queue')"
# has_file <path inside the music folder> yes|no
has_file() {
  local D; D="$(docs)" || { echo "FAILED: no music folder"; return 1; }
  if [ -f "$D/$1" ]; then [ "$2" = yes ] && { echo "File: $1 is there (ok)"; return 0; }
  else [ "$2" = no ] && { echo "File: $1 is gone (ok)"; return 0; }; fi
  echo "FAILED: the file $1 should $([ "$2" = yes ] && echo be there || echo be gone)."; return 1
}

# The checkers judge hand-made samples first, including ones that must fail (APP-CHECKLIST 43ad).
python3 "$HERE/check_same.py" --selftest || { echo "ROBOT RUN FAILED: check_same.py misjudged its samples"; exit 1; }
python3 "$HERE/scan_log.py" --selftest || { echo "ROBOT RUN FAILED: scan_log.py misjudged its samples"; exit 1; }

# The flows, in order (APP-CHECKLIST 43ag): every one must exist and run, and a flow file not in this list fails
# the run, so a deleted or added flow can never vanish or slip in silently.
FLOWS="01-first-run 02-library-and-play 03-playlist 04-pro-locked 05-relaunch 06a-delete-cancel 06-delete 07-import-picker 08-rating 09-first-visit"
SONGS_SQL="select title, artist, album, playable, cast(round(duration) as int) from track order by title"
FAILED=0
# Every kind of file the app plays must be free to choose in the Files window. iOS itself is asked, with the lists read from the
# code. First, only shown: what the list of 1.1.1 came to.
code_list() { sed -n "s/^export const $2 = \[\(.*\)\].*;\$/\1/p" "$HERE/../src/lib/$1" | tr -d "' "; }
PROBE="$(mktemp -d)/picker_types"
PICKS="$(code_list importer.native.ts PICK_TYPES)"; PLAYS="$(code_list formats.ts PLAYABLE)"
if [ -z "$PICKS" ] || [ -z "$PLAYS" ]; then echo "FAILED: the lists for the check of the Files window could not be read from the code"; FAILED=1
elif xcrun --sdk iphonesimulator swiftc -target "$(uname -m)-apple-ios17.0-simulator" "$HERE/picker_types.swift" -o "$PROBE" 2> "$OUT/picker-types-build.txt"; then
  # A check that lets everything through proves nothing (43ad): asked for FLAC only, an MP3 has to come out as greyed out.
  if xcrun simctl spawn "$UDID" "$PROBE" "audio/flac" "mp3" > "$OUT/picker-types-sample.txt" 2>&1; then echo "FAILED: the check of the Files window passes a song that is greyed out"; FAILED=1; fi
  echo "==== the Files window, as 1.1.1 asked for it (shown only) ===="
  xcrun simctl spawn "$UDID" "$PROBE" "public.audio,public.mp3,public.mpeg-4-audio,com.apple.m4a-audio,org.xiph.flac,com.microsoft.waveform-audio,public.aiff-audio" "$PLAYS" 2>&1
  echo "==== the Files window, as the app asks for it now ===="
  xcrun simctl spawn "$UDID" "$PROBE" "$PICKS" "$PLAYS" "$(code_list formats.ts UNPLAYABLE),$(code_list formats.ts PROTECTED)" \
    "$(python3 -c "import json, sys; print(','.join(json.load(open(sys.argv[1]))['expo']['ios']['infoPlist']['CFBundleDocumentTypes'][0]['LSItemContentTypes']))" "$HERE/../app.json")" 2>&1 ||
    { echo "FAILED: the Files window greys out songs the app can play"; FAILED=1; }
else echo "FAILED: the check of the Files window could not be built"; head -5 "$OUT/picker-types-build.txt"; FAILED=1; fi
for X in "$HERE"/flows/*.yaml; do
  case " $FLOWS " in *" $(basename "$X" .yaml) "*) ;; *) echo "FAILED: flow $(basename "$X") is not in the list in run.sh"; FAILED=1 ;; esac
done
for F in $FLOWS; do
  # Upgrade run: the first flow on the new build has run; everything the old version saved must still be there.
  if [ "${UPDATED:-0}" = 1 ] && [ "${KEPT_CHECKED:-0}" = 0 ]; then
    kept_rows || { FAILED=1; break; }
    KEPT_CHECKED=1
  fi
  if [ -n "$OLD_APP" ] && [ "$F" = "$SWITCH_BEFORE" ]; then
    echo "==== update: $NEW_V installed over $OLD_V, data kept ===="
    xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
    sleep 2
    app_dbs "$OUT/db-before-update" || { echo "FAILED: the old version left no database"; FAILED=1; break; }
    xcrun simctl install "$UDID" "$APP" || { echo "FAILED: installing the new build over the old one"; FAILED=1; break; }
    NOW_V="$(plistof "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" app)" CFBundleShortVersionString)"
    [ "$NOW_V" = "$NEW_V" ] || { echo "FAILED: the installed version is '$NOW_V', not the new $NEW_V"; FAILED=1; break; }
    echo "Installed now: $NOW_V"
    UPDATED=1
  fi
  # Steps for what only the new version has: skipped while the upgrade run is still on the version from the App Store.
  NEW_BUILD=yes; [ -n "$OLD_APP" ] && [ "$UPDATED" = 0 ] && NEW_BUILD=no
  FLOW="$HERE/flows/$F.yaml"
  echo "==== $F ===="
  if [ ! -f "$FLOW" ]; then echo "FAILED: flow $F.yaml is missing"; FAILED=1; continue; fi
  # Every flow starts from the app closed. The phone closes it, not the robot: on this simulator the robot's own
  # "terminate" waited a minute on Cratebox after the app had already exited (seen in the system log), then the robot
  # itself fell over. Closing it here first leaves the robot's launch nothing to stop.
  if [ "$F" != 01-first-run ]; then
    xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
    for _ in 1 2 3 4 5; do pgrep -f "\.app/$NAME\$" >/dev/null || break; sleep 1; done
    pgrep -f "\.app/$NAME\$" >/dev/null && echo "Note: the app was still running 5 s after being closed."
  fi
  case "$F" in
    04-*) snapshot before-pro || FAILED=1 ;;
    05-*) snapshot before-restart || FAILED=1 ;;
    06a-*) snapshot before-delete-cancel || FAILED=1 ;;
    07-*|09-*)
      FILES="$(on_my_iphone)" && python3 "$HERE/make_songs.py" "$FILES" "Picker Song" ||
        { echo "FAILED: no On My iPhone folder in this simulator, so the picker has nothing to show"; FAILED=1; continue; } ;;
  esac
  for FTRY in 1 2; do
    maestro --device "$UDID" test "$FLOW" -e NEW_BUILD=$NEW_BUILD \
      --test-output-dir="$OUT/$F" --debug-output="$OUT/$F/debug" --flatten-debug-output \
      --format=JUNIT --output="$OUT/$F.xml" 2>&1 | tee "$OUT/$F.console"
    CODE=${PIPESTATUS[0]}  # the console is kept: a driver that never starts leaves its words only there
    # A blank screen tree before the flow had touched anything (the Mac's accessibility service stuck while the app
    # sat idle, run 50113498504) leaves the app as it was: the same flow once more on the same phone (43gv).
    if [ $CODE -ne 0 ] && [ $FTRY = 1 ] && python3 "$HERE/blank_view.py" "$OUT/$F" && python3 "$HERE/nothing_done.py" "$OUT/$F"; then
      stood
      echo "BLANK SCREEN TREE before $F had done anything: the Mac's fault, $F once more on the same phone."
      mkdir -p "$OUT/blank-tries"; rm -rf "$OUT/blank-tries/$F"
      mv "$OUT/$F" "$OUT/blank-tries/$F"; mv "$OUT/$F.console" "$OUT/blank-tries/$F.console"
      xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
      sleep 10
      continue
    fi
    break
  done
  if [ $CODE -ne 0 ]; then
    FAILED=1
    echo "FAILED: $F (exit $CODE)."
    # The simulated phone shutting itself down, or the robot's driver on it dying (connection refused), mid-flow is
    # the Mac's fault, not the app's (APP-CHECKLIST 43fl): exit 75 so the workflow may start once more from a
    # wiped phone. Every other failure stays a failure.
    if ! xcrun simctl list devices | grep "$UDID" | grep -q "(Booted)" ||
       { grep -rqs -e "DeviceUnreachableException" -e "Device became unreachable" -e "IOSDriverTimeoutException" -e "iOS driver not ready in time" "$OUT/$F" "$OUT/$F.console" || python3 "$HERE/blank_view.py" "$OUT/$F"; }; then
      stood
      echo "SIMULATOR DIED during $F: the phone or the robot's driver on it stopped answering, so this run proves nothing either way."
      exit 75
    fi
    xcrun simctl io "$UDID" screenshot "$OUT/$F-at-failure.png" >/dev/null 2>&1 || true
    python3 "$HERE/failure_report.py" "$OUT/$F" "$UDID" || true
    PID="$(pgrep -f "\.app/$NAME\$" | head -1)"
    if [ -n "$PID" ]; then
      sample "$PID" 3 -file "$OUT/$F-where-the-app-stood.txt" 2>&1 | tail -2 || true
    else
      echo "The app was not running when the flow failed (processes with its name: $(pgrep -fl "$NAME" | head -3))."
    fi
    # 01 and 02 bring in the songs every later flow plays, lists and deletes: without them nothing else can pass.
    case "$F" in
      01-*|02-*) break ;;
    esac
    continue
  fi
  # What the app really stored after each flow.
  case "$F" in
    01-*)
      check_rows "holds no songs on a first run" "0|0;" "select (select count(*) from track), (select count(*) from playlist)" || { FAILED=1; break; }
      if [ $NEW_BUILD = yes ] && ! find "$OUT/$F" -name '01b-nothing-picked.png' | grep -q .; then
        echo "FAILED: the steps for the new version in $F did not run"; FAILED=1
      fi
      # Three songs copied into Cratebox's folder, as a person copies music in from a computer.
      D="$(docs)" && [ -d "$D" ] || { echo "FAILED: no music folder in the app's data"; FAILED=1; break; }
      python3 "$HERE/make_songs.py" "$D" || { FAILED=1; break; } ;;
    02-*)
      # Title, artist and album come from the tags inside each file; each is playable and 40 seconds long.
      check_rows "lists the three songs with the tags inside their files" \
        "Copper Kettle|Brindle Fen|Lantern Rows|1|40;Harbor Lights|Ostrel Quay|Tidewater|1|40;Saltmarsh Waltz|Ostrel Quay|Tidewater|1|40;" \
        "$SONGS_SQL" || { FAILED=1; break; }
      check_rows "keeps each song's place in the music folder" \
        "Copper Kettle.wav;Tidewater/01 Harbor Lights.wav;Tidewater/02 Saltmarsh Waltz.wav;" \
        "select file from track order by file" || FAILED=1 ;;
    03-*)
      check_rows "holds the one playlist with exactly the one song put on it" "Night Drive|1|Saltmarsh Waltz;" "$PLAYLIST_SQL" || FAILED=1 ;;
    04-*)
      # Looking at Pro and tapping its locked parts changes no song and no playlist, and nothing turned Pro on.
      same_as before-pro || FAILED=1 ;;
    05-*)
      same_as before-restart || FAILED=1
      check_rows "still holds the playlist after a restart" "Night Drive|1|Saltmarsh Waltz;" "$PLAYLIST_SQL" || FAILED=1 ;;
    06a-*)
      same_as before-delete-cancel || FAILED=1
      has_file "Copper Kettle.wav" yes || FAILED=1 ;;
    06-*)
      check_rows "lists only the two songs not deleted" "Harbor Lights|Ostrel Quay|Tidewater|1|40;Saltmarsh Waltz|Ostrel Quay|Tidewater|1|40;" \
        "$SONGS_SQL" || FAILED=1
      check_rows "kept the playlist and its song" "Night Drive|1|Saltmarsh Waltz;" "$PLAYLIST_SQL" || FAILED=1
      has_file "Copper Kettle.wav" no || FAILED=1
      has_file "Tidewater/01 Harbor Lights.wav" yes || FAILED=1
      has_file "Tidewater/02 Saltmarsh Waltz.wav" yes || FAILED=1 ;;
    07-*)
      check_rows "lists the song chosen in Files, with its tags" "Picker Song|Brindle Fen|Lantern Rows|1|40;" \
        "select title, artist, album, playable, cast(round(duration) as int) from track where title = 'Picker Song'" || FAILED=1
      has_file "Picker Song.wav" yes || FAILED=1
      if [ -f "$FILES/Picker Song.wav" ]; then echo "File: the original is still in Files (ok)"
      else echo "FAILED: the original in Files is gone"; FAILED=1; fi ;;
    08-*)
      check_rows "counted two songs or more as listened to" "1;" "select sum(plays) >= 2 from track" || FAILED=1
      check_rows "noted exactly one ask for a rating" "1;" "select value from setting where key = 'rateAsked'" || FAILED=1 ;;
    09-*)
      check_rows "holds only the song chosen in Files, with its tags" "Picker Song|Brindle Fen|Lantern Rows|1|40;" "$SONGS_SQL" || FAILED=1
      # Counted after half the song: 20 seconds in which the player's own clock really moved.
      check_rows "has that same song in the player, listened to once" "Picker Song|1;" "$PLAYER_SQL" || FAILED=1
      has_file "Picker Song.wav" yes || FAILED=1
      if [ -f "$FILES/Picker Song.wav" ]; then echo "File: the original is still in Files (ok)"
      else echo "FAILED: the original in Files is gone"; FAILED=1; fi ;;
  esac
done
# A song opened in Cratebox from Files, where it lies. Whether iOS lets the app read such a file is not known: this only
# prints what happened (and keeps a picture), it never fails the run.
if FILES="$(on_my_iphone)" && python3 "$HERE/make_songs.py" "$FILES" "Opened Song" &&
   xcrun simctl openurl "$UDID" "file://${FILES// /%20}/Opened%20Song.wav" 2>&1; then
  sleep 12
  xcrun simctl io "$UDID" screenshot "$OUT/30-opened-from-files.png" >/dev/null 2>&1 || true
  echo "PROBE, a song opened from Files: $(sqlite3 -readonly "$(db)" "select case count(*) when 0 then 'NOT in the library, see 30-opened-from-files.png' else 'in the library' end from track where title = 'Opened Song'" 2>&1)"
else echo "PROBE, a song opened from Files: could not be tried on this simulator"; fi

# APP-CHECKLIST 43ai/43an: the app's own log never holds what the user typed (the playlist name). A log that could
# not be collected, or is empty, proves nothing: it fails.
# Upgrade run: the switch flow was the last one, or the check never ran.
if [ -n "$OLD_APP" ] && [ "${FAILED:-0}" = 0 ]; then
  if [ "${UPDATED:-0}" = 1 ] && [ "${KEPT_CHECKED:-0}" = 0 ]; then kept_rows && KEPT_CHECKED=1 || FAILED=1; fi
  [ "${KEPT_CHECKED:-0}" = 1 ] || { echo "FAILED: the upgrade step never ran or was never checked"; FAILED=1; }
fi
if ! xcrun simctl spawn "$UDID" log show --start "$RUN_STARTED" --style compact \
  --predicate "processImagePath CONTAINS \"$NAME\"" > "$OUT/app.log" 2> "$OUT/app-log-errors.txt"; then
  echo "FAILED: collecting the app's log failed: $(head -c 300 "$OUT/app-log-errors.txt")"; FAILED=1
fi
grep -n -i -E "fatal|exception|crash" "$OUT/app.log" | tail -40 || true
if [ ! -s "$OUT/app.log" ]; then echo "FAILED: the app log could not be read"; FAILED=1
else python3 "$HERE/scan_log.py" "$OUT/app.log" "Night Drive" || FAILED=1; fi
# Crash reports written since this run began (they can land a few seconds late).
sleep 5
CRASHES="$(find "$HOME/Library/Logs/DiagnosticReports" -type f -newer "$OUT/.started" -iname "*$NAME*" 2>/dev/null)"
if [ -n "$CRASHES" ]; then
  echo "The app CRASHED during the run:"; echo "$CRASHES"
  FAILED=1
  echo "$CRASHES" | while read -r C; do cp "$C" "$OUT"/ 2>/dev/null || true; done
fi

echo "==== screenshots ===="
python3 "$HERE/check_shots.py" "$OUT" || FAILED=1
xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true
if [ $FAILED -ne 0 ]; then echo "ROBOT RUN FAILED"; exit 1; fi
echo "ROBOT RUN PASSED"
