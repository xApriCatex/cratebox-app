"""Makes the robot's music: short real WAV files with title, artist and album written inside them (RIFF INFO tags),
so the run checks Cratebox reads tags from the file, not only names. Nothing is downloaded.

    python3 make_songs.py <folder>      writes the songs into <folder> (the app's Documents), as a person copying
                                        music in from a computer would
    python3 make_songs.py <folder> "Picker Song"     writes that one song there instead (a folder in Files, for the picker)
"""
import math
import struct
import sys
import wave
from pathlib import Path

# (path inside the music folder, title, artist, album, tone in Hz)
SONGS = [
    ('Tidewater/01 Harbor Lights.wav', 'Harbor Lights', 'Ostrel Quay', 'Tidewater', 330),
    ('Tidewater/02 Saltmarsh Waltz.wav', 'Saltmarsh Waltz', 'Ostrel Quay', 'Tidewater', 392),
    ('Copper Kettle.wav', 'Copper Kettle', 'Brindle Fen', 'Lantern Rows', 440),
]
# Songs that reach Cratebox another way: chosen in Files, or opened from another app.
SINGLE = {
    'Picker Song': ('Picker Song.wav', 'Picker Song', 'Brindle Fen', 'Lantern Rows', 494),
    'Opened Song': ('Opened Song.wav', 'Opened Song', 'Brindle Fen', 'Lantern Rows', 523),
}
SECONDS = 40
RATE = 8000


def info_chunk(title, artist, album):
    def sub(tag, text):
        b = text.encode('utf8') + b'\0'
        if len(b) % 2:
            b += b'\0'
        return tag + struct.pack('<I', len(b)) + b
    body = b'INFO' + sub(b'INAM', title) + sub(b'IART', artist) + sub(b'IPRD', album)
    return b'LIST' + struct.pack('<I', len(body)) + body


def write(path, title, artist, album, hz):
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(b''.join(struct.pack('<h', int(6000 * math.sin(2 * math.pi * hz * i / RATE)))
                               for i in range(SECONDS * RATE)))
    data = path.read_bytes() + info_chunk(title, artist, album)
    # The RIFF size counts everything after the first 8 bytes, the tags included.
    path.write_bytes(data[:4] + struct.pack('<I', len(data) - 8) + data[8:])


def main():
    root = Path(sys.argv[1])
    for rel, title, artist, album, hz in [SINGLE[n] for n in sys.argv[2:]] or SONGS:
        write(root / rel, title, artist, album, hz)
        print('Song made:', rel)


if __name__ == '__main__':
    main()
