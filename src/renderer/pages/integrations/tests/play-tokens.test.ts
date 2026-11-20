import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The colours of the index and of Settings' sidebar are tokens in shared/play-tokens.css, in both themes. Every pair of text and background the stylesheets put together is
// held to 4.5:1 (3:1 for a glyph), so a token changed later cannot make a word unreadable in one theme and go unnoticed.
const PLAY = readFileSync(new URL('../play.css', import.meta.url), 'utf8')
const SIDEBAR = readFileSync(new URL('../../settings/sidebar.css', import.meta.url), 'utf8')
const TOKENS = readFileSync(new URL('../../shared/play-tokens.css', import.meta.url), 'utf8')
const SHELL = readFileSync(new URL('../../shared/tokens.css', import.meta.url), 'utf8')

/** The custom properties a block declares. */
const declared = (block: string): Record<string, string> =>
  Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((each) => [each[1] as string, (each[2] as string).trim()]))

/** The body of the first block that opens with `opener`, braces balanced. */
function blockOf (css: string, opener: string): string {
  const start = css.indexOf(opener)
  if (start === -1) throw new Error(`no ${opener}`)
  let depth = 0
  for (let at = css.indexOf('{', start); at < css.length; at += 1) {
    if (css[at] === '{') depth += 1
    if (css[at] === '}') depth -= 1
    if (depth === 0) return css.slice(css.indexOf('{', start) + 1, at)
  }
  throw new Error(`${opener} is not closed`)
}

const SCOPE = '.integrations-body, .sidebar {'
const light = { ...declared(blockOf(SHELL, ':root {')), ...declared(blockOf(TOKENS, SCOPE)) }
const darkOf = (css: string, selector: string): Record<string, string> => declared(blockOf(blockOf(css, '@media (prefers-color-scheme: dark)'), selector))
const dark = { ...light, ...darkOf(SHELL, ':root {'), ...darkOf(TOKENS, SCOPE) }

const rgb = (hex: string): [number, number, number] => {
  const text = hex.replace('#', '')
  return [0, 2, 4].map((at) => parseInt(text.slice(at, at + 2), 16)) as [number, number, number]
}
const luminance = (color: [number, number, number]): number => {
  const [r, g, b] = color.map((value) => { const channel = value / 255; return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4 }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: [number, number, number], b: [number, number, number]): number => {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
const over = (top: [number, number, number], alpha: number, under: [number, number, number]): [number, number, number] =>
  top.map((value, at) => Math.round(value * alpha + (under[at] as number) * (1 - alpha))) as [number, number, number]

describe.each([['light', light], ['dark', dark]] as const)('the colours of the index and of the sidebar in the %s theme', (_name, theme) => {
  const token = (name: string): [number, number, number] => {
    const value = theme[name]
    if (value === undefined || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name} is not a six-digit colour: ${String(value)}`)
    return rgb(value)
  }
  const surfaces = ['--pwo-panel', '--pwo-raised', '--pwo-well', '--pwo-side']
  const page = ['--wbg', '--wbg-2']

  it.each(surfaces)('reads text, dim text and the accent on %s', (surface) => {
    for (const ink of ['--pwo-text', '--pwo-dim', '--pwo-acc']) expect(ratio(token(ink), token(surface)), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5)
  })

  it.each(page)('reads text, dim text and the accent on the page behind it (%s)', (background) => {
    for (const ink of ['--pwo-text', '--pwo-dim', '--pwo-acc']) expect(ratio(token(ink), token(background)), `${ink} on ${background}`).toBeGreaterThanOrEqual(4.5)
  })

  it('reads the shell\'s warning words on the tile that carries them', () => {
    for (const surface of surfaces.slice(0, 2)) expect(ratio(token('--wwarn-text'), token(surface)), surface).toBeGreaterThanOrEqual(4.5)
  })

  it('reads the words of Open GUI on its fill, and the words of the chip pressed on the accent', () => {
    expect(ratio(token('--pwo-onplay'), token('--pwo-play'))).toBeGreaterThanOrEqual(4.5)
    expect(ratio(token('--pwo-onacc'), token('--pwo-acc'))).toBeGreaterThanOrEqual(4.5)
  })

  it('shows the accent glyph of a tile on its well, and the edge of a card against the page, at 3:1', () => {
    expect(ratio(token('--pwo-acc'), token('--pwo-well'))).toBeGreaterThanOrEqual(3)
    for (const background of page) expect(ratio(token('--pwo-acc'), token(background)), background).toBeGreaterThanOrEqual(3)
  })

  it('shows the amber dot of a section that needs attention on the sidebar and on the open section, at 3:1', () => {
    for (const surface of ['--pwo-side', '--pwo-raised']) expect(ratio(token('--pwo-amber'), token(surface)), surface).toBeGreaterThanOrEqual(3)
  })
})

describe('where the tokens are declared', () => {
  it('has one copy: the stylesheets that use them import the file and declare none of their own', () => {
    for (const sheet of [PLAY, SIDEBAR]) {
      expect(sheet).toContain("@import '../shared/play-tokens.css';")
      expect(sheet).not.toMatch(/--pwo-[\w-]+\s*:/)
    }
  })

  it('carries the face the sidebar\'s group headings and the index\'s titles read', () => {
    for (const weight of ['500', '600', '700']) expect(TOKENS).toContain(`barlow-semi-condensed-latin-${weight}-normal.woff2`)
    expect(SIDEBAR).toContain('font-family: var(--pwo-cond)')
  })
})

describe('the words on a card\'s cover, whatever the picture behind them', () => {
  it('read in the tag over a picture as light as white and as dark as black', () => {
    const tag = rgb('#e6eef7')
    for (const picture of [rgb('#ffffff'), rgb('#000000')]) expect(ratio(tag, over(rgb('#060c14'), 0.78, picture))).toBeGreaterThanOrEqual(4.5)
  })

  it('read in the name and the pairs over the scrim of a white picture', () => {
    const scrim = over(rgb('#070c13'), 0.84, rgb('#ffffff'))
    expect(ratio(rgb('#f4f8fc'), scrim)).toBeGreaterThanOrEqual(4.5)
    expect(ratio(rgb('#c6d4e4'), scrim)).toBeGreaterThanOrEqual(4.5)
  })

  it('states the alpha the test assumes', () => {
    expect(PLAY).toContain('rgba(6, 12, 20, 0.78)')
    expect(PLAY).toContain('rgba(7, 12, 19, 0.84) 40%')
  })
})
