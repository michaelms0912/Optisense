import assert from 'node:assert/strict'
import test from 'node:test'
import { Analyzer, Outlines } from '../src/vision'
import type { Color } from '../src/types'

const colors = {
  red: [247, 34, 37, 255],
  yellow: [244, 226, 56, 255],
  purple: [184, 79, 245, 255],
}

function image(light = 100) {
  const pixels = new Uint8ClampedArray(640 * 360 * 4)
  pixels.fill(light)
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255
  return pixels
}

function draw(pixels: Uint8ClampedArray, color: Color, x: number, pieces: number[][]) {
  let top = 175
  for (const [width, height] of pieces) {
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++)
        if (Math.min(i, j, width - i - 1, height - j - 1) === 0)
          pixels.set(colors[color], 4 * ((top + j) * 640 + 320 + x + i - width / 2))
    top += height
  }
}

const player = [
  [8, 10],
  [20, 44],
]

for (const color of ['red', 'purple', 'yellow'] as const) {
  test(color + ' stacked hollow panels with a narrow top cannot become a flick', () => {
    for (const shift of [0, 1]) {
      const detector = new Outlines()
      const pixels = image()
      draw(pixels, color, shift, [
        [8, 10],
        [20, 22],
        [18, 22],
      ])
      assert.deepEqual(detector.detect(0, pixels, 640, 360, color), [])
    }
  })

  test(color + ' a flickering teammate badge breaks the track without hiding another player', () => {
    for (const light of [42, 100]) {
      for (const enemy of [false, true]) {
        const analyzer = new Analyzer(color)
        for (const [i, dx] of [80, 80, 60, 40, 20, 0, 0, 0].entries()) {
          const pixels = image(light)
          const ally = enemy ? dx - 130 : dx
          draw(pixels, color, ally, player)
          if (enemy) draw(pixels, color, dx, player)
          if (i % 2 === 0) {
            const badge = light < 50 ? [54, 144, 126, 255] : [75, 187, 171, 255]
            for (let j = 167; j < 171; j++)
              for (let x = -4; x < 4; x++) pixels.set(badge, 4 * (j * 640 + 320 + ally + x))
          }
          assert.equal(analyzer.push(i / 30, pixels, 640, 360), Number(enemy) + (i % 2))
        }
        assert.equal(analyzer.finish().length, Number(enemy))
      }
    }
  })
}

test('a distant yellow body can touch a floor stripe without admitting a post or a sign', () => {
  for (const kind of ['player', 'post', 'sign']) {
    const pixels = image(139)
    function paint(x: number, y: number, width: number, height: number, edge = 1) {
      for (let j = 0; j < height; j++)
        for (let i = 0; i < width; i++) {
          const rim = Math.min(i, j, width - i - 1, height - j - 1) < edge
          pixels.set(rim ? colors.yellow : [38, 41, 52, 255], 4 * (640 * (y + j) + x + i))
        }
    }
    if (kind === 'player') {
      paint(318, 176, 4, 4)
      paint(316, 180, 8, 8)
      paint(316, 188, 3, 8)
      paint(321, 188, 3, 8)
    } else if (kind === 'post') {
      paint(316, 176, 8, 8)
      paint(318, 184, 4, 12)
    } else paint(316, 176, 8, 20)
    paint(260, 196, 120, 8, 5)
    const found = new Outlines().detect(0, pixels, 640, 360, 'yellow')
    assert.equal(found.length, Number(kind === 'player'), kind)
    if (found.length) assert.ok(Math.hypot(found[0].x, found[0].y + 2) <= 1)
  }
})

test('support for replay gaps requires local color at both head and torso on each frame', () => {
  for (const color of ['red', 'purple', 'yellow'] as const) {
    const detector = new Outlines()
    const pixels = image()
    draw(pixels, color, 0, player)
    const [head] = detector.detect(0, pixels, 640, 360, color)
    assert.ok(head)
    assert.equal(detector.visibleAt(head, 640, 360, color), true)
    const flash = image()
    draw(flash, color, 0, [player[0]])
    detector.detect(0.02, flash, 640, 360, color)
    assert.equal(detector.visibleAt(head, 640, 360, color), false)
    detector.detect(0.04, image(), 640, 360, color)
    assert.equal(detector.visibleAt(head, 640, 360, color), false)
  }
})
