"""Generate the homepage practice drill with Pillow and FFmpeg (libx264)."""

import argparse
import random
import subprocess

from PIL import Image, ImageDraw, ImageFilter

W, H, FPS, PERIOD = 960, 540, 30, 35
X, Y = 760, 360  # robot head center on a wider backdrop
SKY, STRIP, CYAN = '#b1d2da', '#d8f8ff', '#4abac9'


def scene():
    wall = Image.new('RGB', (2 * X, 2 * Y), '#263343')
    d = ImageDraw.Draw(wall)
    rect, poly, line = d.rectangle, d.polygon, d.line
    rect((0, 100, 1520, 211), SKY)
    for x in range(-90, 1520, 108):
        poly([(x, 96), (x + 18, 96), (x + 65, 216), (x + 53, 216)], '#415b6b')
    for y in (122, 185, 207):
        rect((0, y, 1520, y + 8), '#192637')
    rect((0, 215, 1520, 242), '#3a5162')
    rect((0, 218, 1520, 221), '#678793')

    # Recessed back wall with shuttered bays and armored supports.
    for x in range(X - 880, X + 881, 220):
        rect((x - 100, 240, x + 100, 421), '#1c2c38')
        rect((x - 90, 249, x + 90, 421), '#3e5260')
        rect((x - 73, 270, x + 73, 419), '#1c2935')
        poly([(x-65, 418), (x-65, 299), (x-44, 278), (x+44, 278),
              (x+65, 299), (x+65, 418)], '#506470')
        for y in range(303, 418, 15):
            line((x-65, y, x+65, y), '#364a58', 2)
        rect((x - 58, 239, x + 58, 263), '#172333')
        rect((x - 43, 247, x + 43, 251), STRIP)
        for side in (-1, 1):
            u = x + 82 * side
            line((u, 298, u, 375), CYAN, 4)
            line((u, 302, u, 342), STRIP, 2)
            u = x + 110 * side
            poly([(u-20, 205), (u+20, 205), (u+13, 301), (u+24, 421),
                  (u-24, 421), (u-13, 301)], '#172432')
            line((u, 215, u, 395), '#344b5c', 16)
            line((u, 240, u, 283), '#829aa3', 3)
            rect((u-25, 392, u+25, 421), '#233343')
    for side in (-1, 1):
        # Beams converging into the center of the room.
        for i in range(3):
            p = [(X + side * (225 + i*85), 212), (X + side * (505 + i*180), 0)]
            line(p, '#142433', 41)
            line(p, '#405667', 25)
            line(p, '#172636', 10)
            line(p, STRIP if i == 0 else '#68949e', 4)

    rect((0, 422, 1520, 720), '#455967')
    for i in range(-13, 14):
        line((X + 63*i, 422, X + 363*i, 720), '#243845', 2)
    for y in (430, 447, 472, 507, 557, 630):
        line((0, y, 1520, y), '#243845', 3)
        line((0, y+2, 1520, y+2), '#66808d')
    for side in (-1, 1):
        for dx, color in [(78, CYAN), (85, '#213343'), (193, '#b5c9cb')]:
            line((X + dx*side, 422, X + 5*dx*side, 720), color, 4)
        for i in range(5):
            u = X + (110 + 17*i) * side
            line((u, 448+i*10, u+17*side, 448+i*10), SKY, 4)
        # Squat metal barriers along the edges of the lane.
        for i in range(2):
            u = X + (350+177*i)*side
            rect((u-88, 367, u+88, 485), '#1e2f3d')
            rect((u-83, 372, u+83, 396), '#5a727f')
            rect((u-79, 402, u+79, 476), '#405462')
            rect((u-49, 413, u+49, 464), '#2a3b48')
            line((u-22, 383, u+22, 383), CYAN, 4)
            for n in (-69, 69):
                line((u+n, 402, u+n, 477), '#192937', 8)
    return wall.filter(ImageFilter.GaussianBlur(.6))


def put_bot(image):
    # One original training robot in a relaxed stance, with a continuous
    # bright perimeter and a dark faceplate for inspecting the replay ring.
    d = ImageDraw.Draw(image)
    d.ellipse((X-51, Y+104, X+51, Y+116), '#223341')
    points = [(0,-12),(8,-11),(11,-6),(11,4),(6,10),(6,14),(20,16),
              (25,26),(23,37),(27,52),(23,59),(18,59),(15,51),(13,42),
              (12,56),(17,74),(16,89),(19,101),(24,105),(24,110),(8,110),
              (6,91),(5,84),(0,66)]
    outline = points + [(-x,y) for x,y in reversed(points[:-1])]
    d.polygon([(X+x,Y+y) for x,y in outline], '#192536', '#ff3643', 4)
    for side in (-1,1):
        def plate(shape, color):
            d.polygon([(X+x*side,Y+y) for x,y in shape], color)
        plate([(0,-9),(6,-8),(7,-3),(0,-5)], '#dae5ea')
        plate([(0,-1),(7,-2),(6,2),(0,4)], '#62f0ff')
        plate([(0,18),(16,19),(18,26),(5,39),(0,34)], '#bacdd5')
        plate([(5,39),(17,27),(15,34)], '#657c94')
        plate([(16,20),(21,25),(21,30),(16,29)], '#7796ab')
        plate([(18,39),(21,39),(23,49),(19,51)], '#9db3c6')
        plate([(0,47),(9,45),(9,51),(0,54)], '#70869b')
        plate([(2,56),(9,56),(13,73),(9,76)], '#b4c9d2')
        plate([(10,81),(13,81),(15,101),(11,100)], '#819db6')
    d.polygon([(X,Y+21),(X+6,Y+26),(X,Y+32),(X-6,Y+26)], '#174054')
    d.ellipse((X-2,Y+24,X+2,Y+28), '#68e6ff')


def smooth(t):
    t = max(0, min(1, t))
    return t*t*(3-2*t)


def frames():
    empty = scene()
    bot = empty.copy()
    put_bot(bot)
    rng = random.Random(445)
    # Ground truth per twelve flicks is one under, four over and seven accurate.
    # The final block swaps one accurate for an additional overshoot.
    outcomes = list('OAAOAUAOAAOA') * 3
    outcomes[-1] = 'O'
    for i, result in enumerate(outcomes):
        side = 1 if i % 2 == 0 else -1
        dx, dy = side*min(180,rng.randint(90, 215)), rng.randint(-32, 33)
        if result == 'A':
            ex, ey = rng.randint(-4, 4), rng.randint(-4, 4)
        else:
            ex = side * rng.randint(15, 32) * (-1 if result == 'O' else 1)
            ey = rng.randint(-9, 9)
        wind = rng.randint(-9, 9)
        start, span = rng.randint(7, 10), rng.randint(5, 7)
        for frame in range(PERIOD):
            t = smooth((frame-start)/span)
            adjust = smooth((frame-start-span-3)/3) if i%3 else 0
            x = dx*(1-t) + ex*t*(1-adjust)
            y = dy*(1-t) + ey*t*(1-adjust) + 4*t*(1-t)*wind
            # Move the virtual camera in whole chroma cells.
            left, top = X-W//2-round(x/2)*2, Y-H//2-round(y/2)*2
            image = bot if 2 <= frame <= 26 else empty
            view = image.crop((left, top, left+W, top+H))
            d = ImageDraw.Draw(view)
            for a,b in ((-11,-4),(4,11)):
                for color,width in (('#132232',4),('#ffffff',2)):
                    d.line((480+a,270,480+b,270),color,width)
                    d.line((480,270+a,480,270+b),color,width)
            yield view.tobytes()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output')
    args = parser.parse_args()
    with subprocess.Popen([
        'ffmpeg', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
        '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-', '-an', '-c:v', 'libx264',
        '-threads', '3', '-crf', '28', '-preset', 'medium', '-g', '210', '-sc_threshold', '0',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', args.output,
    ], stdin=subprocess.PIPE) as encoder:
        for frame in frames():
            encoder.stdin.write(frame)
    if encoder.returncode:
        raise SystemExit(encoder.returncode)
