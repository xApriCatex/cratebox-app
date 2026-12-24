"""Second line against blank screens: checks the robot run's screenshots (App Pipeline/PLAYBOOK-qa.md).

    python3 check_shots.py <folder with the .png screenshots>

Cratebox's screens are text, rows and cards (the test songs carry no cover art), so what is measured is ink: the
share of pixels that differ clearly from the screen's own background colour. A screen that drew nothing (white,
black or the splash colour) has almost none. Prints every value; fails when an expected screenshot is missing or a
screen is below the floor.
"""
import sys
from collections import Counter
from pathlib import Path

from PIL import Image

# A real screen of text measured well above this; a blank or splash-only screen is below 0.005.
FLOOR = 0.02
EXPECTED = ['01-empty-crate', '02-library-songs', '03-library-albums', '04-album', '05-library-folders',
            '06-now-playing', '07-pro-from-sleep', '08-song-menu', '09-playlists', '10-playlist', '11-settings',
            '12-pro', '13-pro-after-buy', '14-pro-after-restore', '15-library-after-restart',
            '16-playlists-after-restart', '17-delete-question', '18-delete-cancelled', '19-after-delete',
            '20-files-picker', '21-library-after-import', '22-rating-moment', '23-library-after-listening',
            '24-first-visit-song', '25-first-visit-playing']


def ink(path):
    im = Image.open(path).convert('RGB')
    im.thumbnail((300, 650))
    px = list(im.getdata())
    bg = Counter(px).most_common(1)[0][0]
    far = sum(1 for p in px if abs(p[0] - bg[0]) + abs(p[1] - bg[1]) + abs(p[2] - bg[2]) > 60)
    return far / len(px)


def main():
    folder = Path(sys.argv[1])
    found = {p.stem: p for p in folder.rglob('*.png')}
    bad = []
    for name in EXPECTED:
        if name not in found:
            print(f'{name:26} MISSING')
            bad.append(f'{name}: no screenshot')
            continue
        share = ink(found[name])
        verdict = 'ok' if share >= FLOOR else f'BELOW {FLOOR:.2f}'
        print(f'{name:26} {share:.3f} {verdict}')
        if share < FLOOR:
            bad.append(f'{name}: ink {share:.3f}, needs {FLOOR:.2f} (blank screen?)')
    if bad:
        print('FAILED: ' + '; '.join(bad))
        sys.exit(1)
    print('Every expected screen was drawn.')


if __name__ == '__main__':
    main()
