import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConnectionFlag } from '../connection-flag.js'

let dir: string
let path: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-claude-flag-'))
  path = join(dir, 'claude-code-connection.json')
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('the flag of the connection', () => {
  it('keeps the time of the connection and nothing else, with no choice made for a new connection', () => {
    const flag = createConnectionFlag(path, false)
    expect(flag.read()).toBeUndefined()
    expect(flag.choice()).toEqual({})
    flag.write(1234)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, connectedAt: 1234 })
    expect(createConnectionFlag(path, false).read()).toBe(1234)
  })

  it('keeps the model and the effort chosen beside the time, and replaces them whole', () => {
    const flag = createConnectionFlag(path, false)
    flag.write(1234)
    flag.setChoice({ model: 'opus', effort: 'high' })
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, connectedAt: 1234, model: 'opus', effort: 'high' })
    expect(createConnectionFlag(path, false).choice()).toEqual({ model: 'opus', effort: 'high' })
    flag.setChoice({ effort: 'low' })
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, connectedAt: 1234, effort: 'low' })
    flag.write(5678)
    expect(flag.choice(), 'a new connection has no choice').toEqual({})
  })

  it('keeps no choice when there is no connection, and forgets it with the connection', () => {
    const flag = createConnectionFlag(path, false)
    flag.setChoice({ model: 'opus' })
    expect(existsSync(path)).toBe(false)
    flag.write(1)
    flag.setChoice({ model: 'opus' })
    flag.clear()
    expect(existsSync(path)).toBe(false)
    expect(flag.read()).toBeUndefined()
    expect(flag.choice()).toEqual({})
  })

  it('reads only a model of a bounded length and a known level from a file, and nothing from a file that is not the flag', () => {
    writeFileSync(path, JSON.stringify({ version: 1, connectedAt: 9, model: 'm'.repeat(80), effort: 'turbo', note: 'x' }))
    const flag = createConnectionFlag(path, false)
    expect(flag.read()).toBe(9)
    expect(flag.choice()).toEqual({})
    writeFileSync(path, JSON.stringify({ version: 2, connectedAt: 9, model: 'opus' }))
    expect(flag.read()).toBeUndefined()
    expect(flag.choice()).toEqual({})
    writeFileSync(path, 'garbage')
    expect(flag.read()).toBeUndefined()
  })

  it('keeps everything in memory in a private session and writes no file', () => {
    const flag = createConnectionFlag(path, true)
    flag.write(7)
    flag.setChoice({ model: 'opus', effort: 'max' })
    expect(flag.read()).toBe(7)
    expect(flag.choice()).toEqual({ model: 'opus', effort: 'max' })
    expect(existsSync(path)).toBe(false)
    flag.clear()
    expect(flag.read()).toBeUndefined()
  })
})
