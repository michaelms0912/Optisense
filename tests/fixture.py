"""Make a short synthetic gameplay clip with Python 3 and FFmpeg (libx264)."""

import argparse
import subprocess


# Draw at analysis resolution. Each trial lasts 1.3 s at 60 fps.
W, H = 640, 360
RED, SUIT, SIGHT = bytes.fromhex("ff2435"), bytes.fromhex("394462"), b"\xff" * 3


def rect(frame, x, y, w, h, color):
    for row in range(y, y + h):
        start = 3 * (row * W + x)
        frame[start : start + w * 3] = color * w


def frames():
    wall = bytearray(bytes.fromhex("677285") * W * H)
    for x in range(0, W, 64):
        rect(wall, x, 0, 1, 254, bytes.fromhex("535f74"))
    rect(wall, 0, 254, W, H - 254, bytes.fromhex("434e63"))
    cx, cy = W // 2, H // 2
    # Target position relative to center. A sign change means an overflick.
    for start, end in [(84, -14), (-84, -14), (84, 0), (-84, 14), (84, 14), (-84, 0)]:
        for i in range(78):
            frame = wall.copy()
            if i < 52:
                t = min(1, max(0, (i - 18) / 10))
                x = cx + round(start + (end - start) * t * t * (3 - 2 * t))
                # Head, torso and legs, outlined with a 2 px border.
                for dx, dy, w, h in [(-5, -5, 10, 11), (-9, 6, 18, 21),
                                     (-8, 27, 7, 22), (1, 27, 7, 22)]:
                    rect(frame, x + dx, cy + dy, w, h, RED)
                    rect(frame, x + dx + 2, cy + dy + 2, w - 4, h - 4, SUIT)
            for d in (-7, 3):
                rect(frame, cx + d, cy, 5, 1, SIGHT)
                rect(frame, cx, cy + d, 1, 5, SIGHT)
            yield frame


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", help="Output MP4 file, replaced if present")
    args = parser.parse_args()
    command = [
        "ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
        "-s", f"{W}x{H}", "-r", "60", "-i", "-", "-vf", "scale=1280:720:flags=neighbor",
        "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", args.output,
    ]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        for pixels in frames():
            encoder.stdin.write(pixels)
    if encoder.returncode:
        raise SystemExit(encoder.returncode)
