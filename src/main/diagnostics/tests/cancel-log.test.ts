import { describe, expect, it } from 'vitest'
import { CANCEL_LINES_PER_MINUTE, createCancelLog, failureWord } from '../cancel-log.js'

function rig () {
  let clock = 0
  const timers: Array<{ callback: () => void, at: number }> = []
  const lines: string[] = []
  const write = createCancelLog('[gate] a request could not be judged, so it was cancelled', {
    log: (line) => { lines.push(line) },
    clock: { now: () => clock, setTimer: (callback, ms) => { timers.push({ callback, at: clock + ms }) } }
  })
  return {
    write, lines,
    tick: (ms: number): void => {
      clock += ms
      for (const timer of timers.filter((entry) => entry.at <= clock)) timer.callback()
    }
  }
}

describe('failureWord', () => {
  it('is the name of an error of the engine, which carries nothing of the request', () => {
    expect(failureWord(new TypeError('Invalid URL: https://secret.example/private/path'))).toBe('TypeError')
    expect(failureWord(new RangeError('x'))).toBe('RangeError')
  })

  it('is a fixed word for a name of any other shape and for what is no error', () => {
    const named = new Error('https://secret.example/')
    named.name = 'https://secret.example/'
    expect(failureWord(named)).toBe('Error')
    expect(failureWord('/home/person/file')).toBe('not an error')
    expect(failureWord(undefined)).toBe('not an error')
  })
})

describe('createCancelLog', () => {
  it('writes the first lines of a minute with a closed word and never the message of the error', () => {
    const { write, lines } = rig()
    write(new TypeError('Invalid URL: https://secret.example/private/path'))
    expect(lines).toEqual(['[gate] a request could not be judged, so it was cancelled (TypeError)'])
    expect(lines.join('\n')).not.toContain('secret.example')
  })

  it('counts the requests past the bound and says how many once the minute ends, so a loop of failures leaves the log readable', () => {
    const { write, lines, tick } = rig()
    for (let index = 0; index < 500; index += 1) write(new Error('boom'))
    expect(lines).toHaveLength(CANCEL_LINES_PER_MINUTE)
    tick(60_000)
    expect(lines).toHaveLength(CANCEL_LINES_PER_MINUTE + 1)
    expect(lines.at(-1)).toBe(`[gate] a request could not be judged, so it was cancelled (${String(500 - CANCEL_LINES_PER_MINUTE)} more requests in the last minute)`)
  })
})
