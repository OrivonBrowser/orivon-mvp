import { describe, expect, it } from 'vitest'
import { createHostConsoleLimit, HOST_CONSOLE_LINES_PER_MINUTE, HOST_CONSOLE_MESSAGE_LIMIT } from '../host-console.js'

function limited (): { say: (message: string) => void, written: string[], clock: { at: number } } {
  const written: string[] = []
  const clock = { at: 0 }
  return { say: createHostConsoleLimit((text) => { written.push(text) }, () => clock.at), written, clock }
}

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
})
