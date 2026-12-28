import { afterEach, describe, expect, it, vi } from 'vitest'
import { onTheFlySinks } from '../on-the-fly-sinks.js'
import { ORIGIN } from './support.js'

const PRINCIPAL = `integration:${ORIGIN}#price`

/** What the console took of `act`, warnings and errors. */
function said (act: () => void): string {
  const lines: string[] = []
  const write = (...line: unknown[]): void => { lines.push(line.map(String).join(' ')) }
  vi.spyOn(console, 'warn').mockImplementation(write)
  vi.spyOn(console, 'error').mockImplementation(write)
  act()
  return lines.join('\n')
}

afterEach(() => { vi.restoreAllMocks() })

describe('the sinks of the sites\' own integrations in a private session', () => {
  it('write a line that quotes the origin, in a principal or on its own, with no origin', () => {
    const line = said(() => { onTheFlySinks(true).warn(`[on-the-fly] ${PRINCIPAL} did not start: ${ORIGIN}'s manifest changed (${ORIGIN}/index.html)`) })
    expect(line).not.toContain('site.example')
    expect(line).toMatch(/\[on-the-fly\] integration [0-9a-f]{8} did not start: https:\/\/.*'s manifest changed/)
  })

  it('write a failure whose error quotes the origin, in its message and in its stack, with no origin', () => {
    const error = new Error(`${ORIGIN}'s manifest changed`)
    error.stack = `Error: ${ORIGIN}'s manifest changed\n    at fetch (${ORIGIN}/files/app.js:1:1)`
    const line = said(() => { onTheFlySinks(true).failed(`[integrations] ${PRINCIPAL} could not be ended:`, error) })
    expect(line).not.toContain('site.example')
    expect(line).toContain('manifest changed')
    expect(line).toMatch(/\[integrations\] integration [0-9a-f]{8} could not be ended:/)
  })

  it('write a failure that is not an error, with no origin', () => {
    const line = said(() => { onTheFlySinks(true).failed('[integrations] failed:', `${ORIGIN} refused`) })
    expect(line).not.toContain('site.example')
    expect(line).toContain('refused')
  })
})

describe('the sinks of the sites\' own integrations in any other session', () => {
  it('write the line as it is, the principal and the address in it', () => {
    const line = said(() => { onTheFlySinks(false).warn(`[on-the-fly] ${PRINCIPAL} did not start: ${ORIGIN}'s manifest changed`) })
    expect(line).toBe(`[on-the-fly] ${PRINCIPAL} did not start: ${ORIGIN}'s manifest changed`)
  })

  it('write a failure with its error, untouched', () => {
    const error = new Error(`${ORIGIN} refused`)
    const line = said(() => { onTheFlySinks(false).failed('[integrations] failed:', error) })
    expect(line).toContain(ORIGIN)
  })
})
