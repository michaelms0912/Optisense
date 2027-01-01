"""Prepare evaluation-only gameplay stills. Run from the repository root with Pillow.

    python3 tools/detector/holdout.py /tmp/optisense-holdout
    node --import tsx tools/detector/holdout.mjs /tmp/optisense-holdout [other/vision.ts]

FPS, Valorant v6, CC BY 4.0, https://universe.roboflow.com/fps/valorant-gygiq/dataset/6
holdout.txt fixes the sorted sample drawn by random.Random(531719).sample(pool, 120)
from the sorted 286 datasets/valid/images/*.jpg whose filename timestamps precede
the earliest datasets/test frame used by prepare.py by over 60 seconds.

For the second, time-separated evaluation pass --unseen to both commands
and use a separate cache. unseen.txt uses datasets/valid frames more than
600 seconds from datasets/test, holdout.txt and the additional training
window beginning at A1673360000000. Shuffle the sorted 1239 eligible paths
with random.Random(719531), keep the first 300 more than 3 seconds from
every prior selection, and sort. Never fit or select weights on this split.
"""

import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen

from PIL import Image

BASE = ('https://raw.githubusercontent.com/yashmartand717/valorant-highlight-agent/'
        'd2e9fd17950596aa2d12be96d49e29e59f449050/')
CACHE = Path(sys.argv[1])
UNSEEN = '--unseen' in sys.argv[2:]
FILES = Path(__file__).with_name('unseen.txt' if UNSEEN else 'holdout.txt').read_text().splitlines()


def fetch(source, path):
    if not path.exists():
        for attempt in range(3):
            try:
                with urlopen(BASE + source, timeout=30) as response:
                    data = response.read()
                break
            except OSError:
                if attempt == 2:
                    raise
                time.sleep(1)
        path.write_bytes(data)
    return path


def prepare(item):
    i, name = item
    image = fetch(name, CACHE / f'{i}.jpg')
    label = fetch(name.replace('/images/', '/labels/')[:-4] + '.txt', CACHE / f'{i}.txt')
    boxes = []
    # Match prepare.py's crop size and padding. Class 1 is an enemy.
    for line in label.read_text().splitlines():
        kind, x, y, w, h = map(float, line.split())
        boxes.append(dict(enemy=kind == 1, x=140 + x * 360, y=y * 360, w=w * 360, h=h * 360))
    frame = Image.new('RGBA', (640, 360))
    with Image.open(image) as img:
        frame.paste(img.resize((360, 360), Image.Resampling.BILINEAR).convert('RGBA'), (140, 0))
    image.with_suffix('.rgba').write_bytes(frame.tobytes())
    return boxes, sha256(image.read_bytes()).digest() + sha256(label.read_bytes()).digest()


CACHE.mkdir(parents=True, exist_ok=True)
with ThreadPoolExecutor(max_workers=4) as workers:
    rows = list(workers.map(prepare, enumerate(FILES)))
# Also reject stale caches in which a numeric image ID now names another frame.
digest = sha256(b''.join(pair for _, pair in rows)).hexdigest()
expected = ('e91f1439bdb5a953b14bb241f1af7c61eea2d54183a37605de38a2bc95145cd8' if UNSEEN else
            'a472e0db38f5b63d39395ab60b2b2c27358069f1ca928e32980138d9b868e291')
if digest != expected:
    raise ValueError('Unexpected holdout images or labels. Retry with an empty cache directory.')
(CACHE / 'labels.json').write_text(json.dumps([boxes for boxes, _ in rows]))
