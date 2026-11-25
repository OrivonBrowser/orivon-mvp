import { describe, expect, it } from 'vitest'
import { createHostConsoleLimit, HOST_CONSOLE_LINES_PER_MINUTE, HOST_CONSOLE_MESSAGE_LIMIT, isBrowsersOwnMessage, relayedLevel } from '../host-console.js'
import type { HostConsoleLevel } from '../host-console.js'

function limited (): { say: (message: string, level?: HostConsoleLevel) => void, written: string[], levels: HostConsoleLevel[], clock: { at: number } } {
  const written: string[] = []
  const levels: HostConsoleLevel[] = []
  const clock = { at: 0 }
  return { say: createHostConsoleLimit((text, level) => { written.push(text); levels.push(level) }, () => clock.at), written, levels, clock }
}

/** What Electron prints from its own script at the start of every document, and what Chromium says of the sandbox the host document is given. */
const ELECTRON_WARNING = '%cElectron Security Warning (Insecure Content-Security-Policy) font-weight: bold; This renderer process has either no Content Security Policy set or a policy with "unsafe-eval" enabled.'
const SANDBOX_WARNING = 'An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.'
const DROP_LINE = '[names] ... 12 more lines dropped this minute'

describe('what a hosted page may write to main\'s log', () => {
  it('writes the first lines of a minute as they come', () => {
    const { say, written } = limited()
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE; line += 1) say(`line ${String(line)}`)
    expect(written).toHaveLength(HOST_CONSOLE_LINES_PER_MINUTE)
    expect(written[0]).toBe('line 0')
  })

  it('leaves out the rest of the minute, and says so once', () => {
    const { say, written } = limited()
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE * 50; line += 1) say(`line ${String(line)}`)
    expect(written).toHaveLength(HOST_CONSOLE_LINES_PER_MINUTE + 1)
    expect(written.at(-1)).toMatch(/left out until the minute ends/)
  })

  it('writes again when the minute is over', () => {
    const { say, written, clock } = limited()
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE + 5; line += 1) say('spam')
    clock.at = 60_000
    say('after the minute')
    expect(written.at(-1)).toBe('after the minute')
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE; line += 1) say('spam')
    expect(written.filter((text) => text.includes('left out'))).toHaveLength(2)
  })

  it('starts a new minute when the clock moves back', () => {
    const { say, written, clock } = limited()
    clock.at = 600_000
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE + 5; line += 1) say('spam')
    clock.at = 1_000
    say('after the step back')
    expect(written.at(-1)).toBe('after the step back')
  })

  it('cuts a message to a line of reasonable length', () => {
    const { say, written } = limited()
    say('x'.repeat(HOST_CONSOLE_MESSAGE_LIMIT * 100))
    expect(written[0]?.length).toBeLessThan(HOST_CONSOLE_MESSAGE_LIMIT + 10)
    expect(written[0]?.endsWith('...')).toBe(true)
  })

  it('writes a short message as it is', () => {
    const { say, written } = limited()
    say('the page failed')
    expect(written).toEqual(['the page failed'])
  })

  it('writes a line at the level its page said it at, so a warning stays a warning', () => {
    const { say, levels } = limited()
    say('a warning', 'warn')
    say('an error', 'error')
    say('no level given')
    expect(levels).toEqual(['warn', 'error', 'error'])
  })

  it('says it left lines out as a warning, once, in the words it was given', () => {
    const written: Array<[string, HostConsoleLevel]> = []
    const say = createHostConsoleLimit((text, level) => { written.push([text, level]) }, () => 0, { leftOut: 'more lines of this integration are left out' })
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE + 10; line += 1) say('spam', 'error')
    expect(written.at(-1)).toEqual(['more lines of this integration are left out', 'warn'])
    expect(written.filter(([text]) => text.includes('left out'))).toHaveLength(1)
  })

  it('cuts a line at the length it is given', () => {
    const written: string[] = []
    const say = createHostConsoleLimit((text) => { written.push(text) }, () => 0, { messageLimit: 20 })
    say('x'.repeat(100))
    expect(written).toEqual([`${'x'.repeat(20)}...`])
  })
})

describe('the summary of the lines the page left out', () => {
  it('arrives although the allowance of its minute is spent, once', () => {
    const { say, written, levels } = limited()
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE; line += 1) say(`line ${String(line)}`, 'warn')
    say(DROP_LINE, 'warn')
    say(DROP_LINE, 'warn')
    expect(written.filter((text) => text === DROP_LINE)).toHaveLength(1)
    // The twenty, the summary, and the browser's one line that it left lines out (for the second summary).
    expect(written).toHaveLength(HOST_CONSOLE_LINES_PER_MINUTE + 2)
    expect(written[HOST_CONSOLE_LINES_PER_MINUTE]).toBe(DROP_LINE)
    expect(levels[HOST_CONSOLE_LINES_PER_MINUTE]).toBe('warn')
  })

  it('is written with the others while there is room, and a minute that ends gives the next summary its place', () => {
    const { say, written, clock } = limited()
    say(DROP_LINE, 'warn')
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE + 3; line += 1) say('spam', 'warn')
    say(DROP_LINE, 'warn')
    clock.at = 60_000
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE; line += 1) say('spam', 'warn')
    say(DROP_LINE, 'warn')
    expect(written.filter((text) => text === DROP_LINE)).toHaveLength(3)
  })

  it.each([
    ['text of a page that only resembles it', '... many more lines dropped this minute'],
    ['a longer id than the runtime writes', `[${'x'.repeat(65)}] ... 3 more lines dropped this minute`],
    ['words after it', '... 3 more lines dropped this minute, sorry'],
    ['a line that carries it inside others', 'noise ... 3 more lines dropped this minute']
  ])('is not made by %s', (_name, text) => {
    const { say, written } = limited()
    for (let line = 0; line < HOST_CONSOLE_LINES_PER_MINUTE; line += 1) say('spam', 'warn')
    say(text, 'warn')
    expect(written.filter((line) => line === text)).toHaveLength(0)
  })
})

describe('which lines of a host are a page\'s own', () => {
  it('knows the warnings the browser prints at the start of every host, by what they say and where they come from', () => {
    expect(isBrowsersOwnMessage({ message: ELECTRON_WARNING, sourceId: 'node:electron/js2c/sandbox_bundle' })).toBe(true)
    expect(isBrowsersOwnMessage({ message: 'Electron Security Warning (Disabled webSecurity) This renderer process has', sourceId: 'node:electron/js2c/sandbox_bundle' })).toBe(true)
    expect(isBrowsersOwnMessage({ message: SANDBOX_WARNING, sourceId: 'https://site-0a1b2c3d.unpacked.invalid/' })).toBe(true)
  })

  it('does not take for the browser\'s a line a page writes in the same words from a script of its own', () => {
    expect(isBrowsersOwnMessage({ message: ELECTRON_WARNING, sourceId: 'https://site-0a1b2c3d.unpacked.invalid/names.js' })).toBe(false)
    expect(isBrowsersOwnMessage({ message: `${SANDBOX_WARNING} And more.`, sourceId: '' })).toBe(false)
    expect(isBrowsersOwnMessage({ message: 'my Electron Security Warning (not really)', sourceId: 'node:electron/js2c/sandbox_bundle' })).toBe(false)
  })

  it('relays a warning as a warning and an error as an error, and nothing else', () => {
    const own = 'https://site-0a1b2c3d.unpacked.invalid/names.js'
    expect(relayedLevel({ level: 'warning', message: 'bad.og: the table is broken on purpose', sourceId: own })).toBe('warn')
    expect(relayedLevel({ level: 'error', message: 'Uncaught Error: boom', sourceId: own })).toBe('error')
    expect(relayedLevel({ level: 'info', message: 'hello', sourceId: own })).toBeNull()
    expect(relayedLevel({ level: 'debug', message: 'hello', sourceId: own })).toBeNull()
  })

  it('relays none of the browser\'s own warnings, whatever their level', () => {
    expect(relayedLevel({ level: 'warning', message: ELECTRON_WARNING, sourceId: 'node:electron/js2c/sandbox_bundle' })).toBeNull()
    expect(relayedLevel({ level: 'warning', message: SANDBOX_WARNING, sourceId: 'https://site-0a1b2c3d.unpacked.invalid/' })).toBeNull()
    expect(relayedLevel({ level: 'error', message: ELECTRON_WARNING, sourceId: 'node:electron/js2c/sandbox_bundle' })).toBeNull()
  })

  it('keeps all twenty lines of a page for the page: the browser\'s warnings, which come first, use none of them', () => {
    const { say, written, levels } = limited()
    const heard = [
      { level: 'warning', message: ELECTRON_WARNING, sourceId: 'node:electron/js2c/sandbox_bundle' },
      { level: 'warning', message: SANDBOX_WARNING, sourceId: 'https://site-0a1b2c3d.unpacked.invalid/' },
      ...Array.from({ length: HOST_CONSOLE_LINES_PER_MINUTE + 5 }, (_, line) => ({ level: 'warning', message: `[names] line ${String(line)}`, sourceId: 'https://site-0a1b2c3d.unpacked.invalid/names.js' }))
    ]
    for (const each of heard) {
      const level = relayedLevel(each)
      if (level !== null) say(each.message, level)
    }
    expect(written.slice(0, HOST_CONSOLE_LINES_PER_MINUTE)).toEqual(Array.from({ length: HOST_CONSOLE_LINES_PER_MINUTE }, (_, line) => `[names] line ${String(line)}`))
    expect(levels.slice(0, HOST_CONSOLE_LINES_PER_MINUTE).every((level) => level === 'warn')).toBe(true)
    expect(written.some((text) => text.includes('Security Warning') || text.includes('iframe'))).toBe(false)
  })
})
