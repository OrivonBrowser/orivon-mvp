import { describe, expect, it } from 'vitest'
import { BARE_PARAM_LIMITS, isBareControlMethod, isBareHandleParams, isBareKillParams, parseBareRunParams } from '../bare-params.js'
import { isControlMethod } from '../ipc-validation.js'

// `orivon.bare`'s payloads at the trust boundary: every refusal, and what an honest preload sends.

function refused (payload: unknown): string {
  const parsed = parseBareRunParams(payload)
  if (parsed.ok) throw new Error('expected a refusal')
  return parsed.problem
}

describe('bare.run payload', () => {
  it('takes an entry alone, with no arguments', () => {
    expect(parseBareRunParams({ entry: 'workers/main.js' })).toEqual({ ok: true, params: { entry: 'workers/main.js', args: [] } })
  })

  it('takes an entry and a list of strings', () => {
    expect(parseBareRunParams({ entry: 'main.js', args: ['--no-updates', '/home/me'] })).toEqual({ ok: true, params: { entry: 'main.js', args: ['--no-updates', '/home/me'] } })
  })

  it('refuses a payload that is not an object', () => {
    for (const payload of [undefined, null, 'main.js', 7, ['main.js']]) {
      expect(parseBareRunParams(payload).ok).toBe(false)
    }
  })

  it('refuses a member the call does not take', () => {
    expect(refused({ entry: 'main.js', options: {} })).toMatch(/member it does not take/)
  })

  it('refuses an entry that is not a string, empty, over 1024 characters, or holding a NUL', () => {
    expect(refused({ entry: 7 })).toMatch(/entry must be a string/)
    expect(refused({ entry: '' })).toMatch(/entry must be a string/)
    expect(refused({ entry: 'x'.repeat(BARE_PARAM_LIMITS.entryChars + 1) })).toMatch(/entry must be a string/)
    expect(refused({ entry: 'main\0.js' })).toMatch(/NUL/)
    expect(parseBareRunParams({ entry: 'x'.repeat(BARE_PARAM_LIMITS.entryChars) }).ok).toBe(true)
  })

  it('refuses arguments that are not a list, or are more than 256', () => {
    expect(refused({ entry: 'main.js', args: 'one' })).toMatch(/list of at most 256/)
    expect(refused({ entry: 'main.js', args: { length: 1 } })).toMatch(/list of at most 256/)
    expect(refused({ entry: 'main.js', args: Array.from({ length: BARE_PARAM_LIMITS.args + 1 }, () => 'a') })).toMatch(/list of at most 256/)
    expect(parseBareRunParams({ entry: 'main.js', args: Array.from({ length: BARE_PARAM_LIMITS.args }, () => 'a') }).ok).toBe(true)
  })

  it('refuses an argument that is not a string, holds a NUL, or is over 32 KiB', () => {
    expect(refused({ entry: 'main.js', args: ['a', 2] })).toMatch(/every argument must be a string/)
    expect(refused({ entry: 'main.js', args: [null] })).toMatch(/every argument must be a string/)
    expect(refused({ entry: 'main.js', args: ['a\0b'] })).toMatch(/NUL/)
    expect(refused({ entry: 'main.js', args: ['x'.repeat(BARE_PARAM_LIMITS.argBytes + 1)] })).toMatch(/32768 bytes/)
    expect(parseBareRunParams({ entry: 'main.js', args: ['x'.repeat(BARE_PARAM_LIMITS.argBytes)] }).ok).toBe(true)
  })

  it('counts an argument in UTF-8 bytes, not characters', () => {
    // 'e' with an acute accent is two bytes: half the cap in characters is the whole cap in bytes.
    expect(parseBareRunParams({ entry: 'main.js', args: ['é'.repeat(BARE_PARAM_LIMITS.argBytes / 2)] }).ok).toBe(true)
    expect(refused({ entry: 'main.js', args: ['é'.repeat(BARE_PARAM_LIMITS.argBytes / 2 + 1)] })).toMatch(/bytes/)
  })

  it('never puts the value it refused in the problem', () => {
    expect(refused({ entry: 'main.js', args: ['SECRET-ARGUMENT\0'] })).not.toContain('SECRET')
  })
})

describe('the handle payloads', () => {
  it('bare.close, bare.awaitExit need an id string', () => {
    expect(isBareHandleParams({ id: 'h1' })).toBe(true)
    for (const payload of [undefined, null, {}, { id: 7 }, 'h1']) expect(isBareHandleParams(payload)).toBe(false)
  })

  it('bare.kill takes the four signals and no others', () => {
    for (const signal of ['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGHUP', undefined]) expect(isBareKillParams({ id: 'h1', signal })).toBe(true)
    for (const signal of ['SIGUSR1', 'sigterm', 9, null, '']) expect(isBareKillParams({ id: 'h1', signal })).toBe(false)
    expect(isBareKillParams({ signal: 'SIGTERM' })).toBe(false)
  })
})

describe('the method names', () => {
  it('are control methods, and nothing like them is', () => {
    for (const method of ['bare.run', 'bare.paths', 'bare.close', 'bare.kill', 'bare.awaitExit']) {
      expect(isBareControlMethod(method)).toBe(true)
      expect(isControlMethod(method)).toBe(true)
    }
    for (const method of ['bare.spawn', 'bare.', 'Bare.run', 'bare.exit', 'net.run']) expect(isBareControlMethod(method)).toBe(false)
  })
})
