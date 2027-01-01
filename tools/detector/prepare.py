"""Build local training inputs. Only run manually, never from the application."""

import csv
import json
import random
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

from PIL import Image

ROOT = Path(__file__).parent
CACHE = Path(sys.argv[1])
GUIDE = 'bibekgiri4208/Valorant-Agent-Guide-App/f7b7ae84a824f0a5ea8ad9e56353a666a1461c8e/assets/abilities'
HUSH = 'B-Eddie/valorstrike/82ed61633bb1be4af1a455a7f6c1d7085fa48c92/assets/preview'
PLAYERS = 'yashmartand717/valorant-highlight-agent'
COMMIT = 'd2e9fd17950596aa2d12be96d49e29e59f449050'


def fetch(url, path):
    if not path.exists():
        path.parent.mkdir(exist_ok=True, parents=True)
        with urlopen(url, timeout=60) as response:
            data = response.read()
        path.write_bytes(data)
    return path


def ability(row):
    key = row['clip']
    base = HUSH if key.startswith('hush/') else GUIDE
    name = key + '.mp4'
    path = fetch(f'https://raw.githubusercontent.com/{base}/{name}', CACHE / name)
    output = CACHE / (key + '.rgba')
    subprocess.run([
        'ffmpeg', '-v', 'error', '-threads', '1', '-ss', row['seconds'], '-i', str(path),
        '-vf', 'scale=640:360:flags=bilinear', '-frames:v', '1', '-threads', '1',
        '-pix_fmt', 'rgba', '-f', 'rawvideo', '-y', str(output),
    ], check=True)
    if output.stat().st_size != 640 * 360 * 4:
        raise ValueError('Could not extract ' + key)


def player(item):
    index, source = item
    base = f'https://raw.githubusercontent.com/{PLAYERS}/{COMMIT}/'
    image = fetch(base + source, CACHE / 'fps' / f'{index}.jpg')
    label = fetch(base + source.replace('images/', 'labels/')[:-4] + '.txt', image.with_suffix('.txt'))
    boxes = []
    for line in label.read_text().splitlines():
        kind, x, y, w, h = map(float, line.split())
        boxes.append(dict(enemy=kind == 1, x=140 + x * 360, y=y * 360, w=w * 360, h=h * 360))
    frame = Image.new('RGBA', (640, 360))
    with Image.open(image) as img:
        frame.paste(img.resize((360, 360), Image.Resampling.BILINEAR).convert('RGBA'), (140, 0))
    image.with_suffix('.rgba').write_bytes(frame.tobytes())
    return boxes


# python3 tools/detector/prepare.py CACHE --compact
# node --import tsx tools/detector/compact.mjs CACHE/compact
# Additional calibration data from FPS, Valorant v6 (CC BY 4.0)
# https://universe.roboflow.com/fps/valorant-gygiq/dataset/6
# Keep these late training frames separate from all three evaluation sets.
if '--compact' in sys.argv:
    CACHE = CACHE / 'compact'
    url = f'https://api.github.com/repos/{PLAYERS}/git/trees/{COMMIT}?recursive=1'
    with urlopen(url, timeout=60) as response:
        tree = json.load(response)['tree']
    paths = sorted(r['path'] for r in tree if r['path'].startswith('datasets/train/images/A')
                   and r['path'].endswith('.jpg') and int(Path(r['path']).name[1:14]) > 1673360000000)
    if len(paths) != 2506:
        raise ValueError('Incomplete set of calibration frames')
    random.Random(54171).shuffle(paths)
    with ThreadPoolExecutor(max_workers=4) as workers:
        frames = list(workers.map(player, enumerate(paths[:300])))
    (CACHE / 'compact.json').write_text(json.dumps(frames))
    sys.exit(0)


with ThreadPoolExecutor(max_workers=4) as workers:
    with (ROOT / 'abilities.tsv').open() as file:
        samples = list(csv.DictReader(file, delimiter='\t'))
        if '--available' in sys.argv:
            samples = [r for r in samples if not r['clip'].startswith('hush/')]
            print('Checking 116 demos. Four Hush videos are unavailable at the pinned source.')
        list(workers.map(ability, samples))
    files = CACHE / 'fps-files.txt'
    if not files.exists():
        url = f'https://api.github.com/repos/{PLAYERS}/git/trees/{COMMIT}?recursive=1'
        with urlopen(url, timeout=60) as response:
            tree = json.load(response)['tree']
        paths = [r['path'] for r in tree if r['path'].startswith('datasets/test/images/')
                 and r['path'].endswith('.jpg')]
        random.Random(17).shuffle(paths)
        files.write_text('\n'.join(paths))
    paths = files.read_text().splitlines()
    if len(paths) != 475:
        raise ValueError('Incomplete set of player frames')
    (CACHE / 'players.json').write_text(json.dumps(list(workers.map(player, enumerate(paths)))))

    def extra(row):
        key = row['clip']
        path = CACHE / (key + '.mp4')
        output = CACHE / (key + '-' + row['seconds'] + '.rgba')
        # Use the same 2 fps sampling timeline as the calibration scan.
        n = int(2 * float(row['seconds']))
        subprocess.run([
            'ffmpeg', '-v', 'error', '-threads', '1', '-i', str(path),
            '-vf', f'fps=2,select=eq(n\\,{n}),scale=640:360:flags=bilinear', '-frames:v', '1',
            '-threads', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', '-y', str(output),
        ], check=True)

    with (ROOT / 'clutter.tsv').open() as file:
        rows = { (r['clip'], r['seconds']): r for r in csv.DictReader(file, delimiter='\t') }
        list(workers.map(extra, rows.values()))

# Independent yellow-outline stills. These are never loaded by features.mjs.
base = 'alyson-monteiro/aim-analizer/1c2ea60890b4b61c7128369e38f1a471f1d627e5/roboflow/train/images'
with (ROOT / 'yellow.tsv').open() as file:
    for row in csv.DictReader(file, delimiter='\t'):
        name = row['file']
        image = fetch(f'https://raw.githubusercontent.com/{base}/{name}', CACHE / 'yellow' / name)
        with Image.open(image) as img:
            data = img.resize((640, 360), Image.Resampling.BILINEAR).convert('RGBA')
        image.with_suffix('.rgba').write_bytes(data.tobytes())
