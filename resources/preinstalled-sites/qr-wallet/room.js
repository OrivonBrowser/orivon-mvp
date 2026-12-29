// The room the signing panel has, and the part of it the code or the camera's picture may take. The browser sizes the panel from its
// sheet, so the panel is wide and short, nearly square, or tall and narrow, and a small window gives it little. The code (step 1) is a
// square and the picture (step 2) is 4 to 3; each is as large as the panel's visible room allows once the step's words and buttons
// have theirs: beside it when the panel is wider than the words need, under it otherwise. Pure, so that Node runs it; the page's own
// numbers are handed in by `browserRoom`.

/** The page's padding (panel.html: `body { padding: 8px 12px }`) and the gaps of its stage (`.stage { gap: 12px 24px }`), in CSS pixels. */
export const PAD_X = 12
export const PAD_Y = 8
export const GAP_X = 24
export const GAP_Y = 12
/** The narrowest column the step's words and buttons read well in when they sit beside the box. */
export const WORDS_MIN = 260
/** Beside the box is the place for the words unless putting them under it gives a box this many times larger. */
export const BESIDE_BIAS = 1.1

/**
 * What each box is: its shape (width over height), the width under which the panel says it has too little room (the code only: a camera
 * reads the device's screen whatever size its picture is drawn at), the least and the most it is drawn at. The code's floor is a working
 * figure, provisional until a Keystone reads one on a real screen: Keystone's own animated QR component draws 180 pixels across.
 */
export const CODE = Object.freeze({ name: 'code', aspect: 1, floor: 200, min: 120, max: 520 })
export const PICTURE = Object.freeze({ name: 'picture', aspect: 4 / 3, floor: 0, min: 160, max: 400 })

/**
 * Where the words go, and how large the box is.
 * @param {{ width: number, height: number }} viewport the panel's visible size
 * @param {{ aspect: number, floor: number, min: number, max: number }} kind `CODE` or `PICTURE`
 * @param {number} wordsHeight how tall the step's words and buttons are when they are laid out under the box, at the panel's full width
 * @returns {{ layout: 'beside' | 'under', width: number, height: number, room: number, limit: 'height' | 'width', short: boolean }}
 *   `room` is the width the panel allows, which may be under `kind.min`; `width` and `height` are what to draw (`room`, held between
 *   `kind.min` and `kind.max`); `limit` is the side of the panel that is short; `short` is true under `kind.floor`
 */
export function fitBox (viewport, kind, wordsHeight) {
  const roomW = viewport.width - 2 * PAD_X
  const roomH = viewport.height - 2 * PAD_Y
  const beside = { byWidth: roomW - GAP_X - WORDS_MIN, byHeight: roomH * kind.aspect }
  const under = { byWidth: roomW, byHeight: (roomH - wordsHeight - GAP_Y) * kind.aspect }
  const reach = (way) => Math.min(way.byWidth, way.byHeight)
  const layout = reach(under) > reach(beside) * BESIDE_BIAS ? 'under' : 'beside'
  const way = layout === 'under' ? under : beside
  const room = Math.floor(reach(way))
  const width = Math.min(kind.max, Math.max(kind.min, room))
  return { layout, width, height: Math.round(width / kind.aspect), room, limit: way.byHeight <= way.byWidth ? 'height' : 'width', short: room < kind.floor }
}

/**
 * What the page gives the view: its visible size, its pixel ratio, how tall a node is, whether the page now scrolls, and a call when the panel is
 * resized. The width
 * is the body's, which is the viewport's less the scrollbar's room (panel.html keeps that room whether or not the page scrolls, so it
 * holds still and a layout never changes the room it was worked out from); the root's own `clientWidth` counts the room kept and would
 * overstate it.
 * @param {Window} [win]
 */
export function browserRoom (win = window) {
  const { documentElement, body } = win.document
  return {
    viewport: () => ({ width: body.clientWidth, height: documentElement.clientHeight }),
    pixelRatio: () => win.devicePixelRatio || 1,
    heightOf: (node) => node.getBoundingClientRect().height,
    overflows: () => documentElement.scrollHeight > documentElement.clientHeight,
    onResize: (work) => {
      let waiting = false
      win.addEventListener('resize', () => {
        if (waiting) return
        waiting = true
        win.requestAnimationFrame(() => {
          waiting = false
          work()
        })
      })
    }
  }
}
