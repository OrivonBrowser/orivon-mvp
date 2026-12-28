// A UR part as a QR code, drawn on a canvas. UR is case-agnostic, so a part is drawn in upper case: the QR alphanumeric mode, which
// holds more characters in a smaller code and which every QR signer reads. Error correction is level L (as the animated codes of
// Sparrow, SeedSigner and BBQr use), since a screen shows a clean code and the frames are what a camera has to catch.

import { qrcode } from './vendor/qr-draw.js'

/** The quiet zone, in modules, that every reader wants round a code. */
export const QUIET = 4
/** The share of the room a whole-pixel module size must keep for the modules to stay equal; under it the code is stretched to the room instead. */
export const SNAP = 0.92

const ALPHANUMERIC = /^[0-9A-Z $%*+\-./:]+$/

/**
 * The modules of a code for `text`.
 * @returns {{ size: number, mode: 'Alphanumeric' | 'Byte', isDark: (row: number, column: number) => boolean }}
 */
export function qrMatrix (text) {
  const upper = text.toUpperCase()
  const mode = ALPHANUMERIC.test(upper) ? 'Alphanumeric' : 'Byte'
  const code = qrcode(0, 'L')
  code.addData(mode === 'Alphanumeric' ? upper : text, mode)
  code.make()
  return { size: code.getModuleCount(), mode, isDark: (row, column) => code.isDark(row, column) }
}

/**
 * Device pixels a module takes when a code of `modules` modules (the quiet zone included) is drawn in `room` device pixels: a whole number
 * while that keeps at least `SNAP` of the room, so the modules are all alike, otherwise the exact share, so the code is as large as the
 * room lets it be. Never under one pixel: a code that cannot be that small is drawn larger than its room.
 */
export function moduleScale (modules, room) {
  const exact = room / modules
  const whole = Math.floor(exact)
  return whole >= 1 && whole * modules >= SNAP * room ? whole : Math.max(1, exact)
}

/**
 * Draws `matrix` black on white, quiet zone included, as large as `side` CSS pixels allow, and sizes the canvas to what was drawn. A
 * module's edges fall on whole device pixels, so nothing is blurred; with a fractional scale the modules differ by one pixel.
 * @param {HTMLCanvasElement} canvas
 * @param {number} pixelRatio device pixels to a CSS pixel
 * @param {number} side the most, in CSS pixels, the code may be across
 * @returns {number} the code's side in CSS pixels: `side` or a little under it, and over it only when one pixel a module is already more than the room holds
 */
export function drawQr (canvas, matrix, pixelRatio, side) {
  const modules = matrix.size + 2 * QUIET
  const scale = moduleScale(modules, Math.floor(side * pixelRatio))
  const edge = (module) => Math.round(module * scale)
  const pixels = edge(modules)
  canvas.width = pixels
  canvas.height = pixels
  const css = pixels / pixelRatio
  canvas.style.width = `${String(css)}px`
  canvas.style.height = `${String(css)}px`
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, pixels, pixels)
  context.fillStyle = '#000000'
  context.beginPath()
  for (let row = 0; row < matrix.size; row++) {
    const top = edge(row + QUIET)
    const height = edge(row + QUIET + 1) - top
    for (let column = 0; column < matrix.size; column++) {
      if (!matrix.isDark(row, column)) continue
      const left = edge(column + QUIET)
      context.rect(left, top, edge(column + QUIET + 1) - left, height)
    }
  }
  context.fill()
  return css
}
