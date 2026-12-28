import { describe, expect, it } from 'vitest'
import { argumentTooLarge, MAX_ARGUMENT_SIZE } from '../argument-size.js'

describe('the size of a control call\'s arguments', () => {
  it('takes an ordinary call, and an embed script of the largest size the broker takes', () => {
    expect(argumentTooLarge('net.connect', { host: 'a.example', port: 1 })).toBe(false)
    expect(argumentTooLarge('web.setEmbedScript', { source: 'a'.repeat(4 * 1024 * 1024) })).toBe(false)
  })

  it('refuses a string, a buffer or a list past the limit', () => {
    expect(argumentTooLarge('fs.stat', { path: 'a'.repeat(MAX_ARGUMENT_SIZE + 1) })).toBe(true)
    expect(argumentTooLarge('id.sign', { data: new Uint8Array(new ArrayBuffer(101), 0, 1) }, 100)).toBe(true)
    expect(argumentTooLarge('net.connect', { list: new Array<number>(100).fill(0) }, 100)).toBe(true)
  })

  it('takes a file\'s content at any size, and still bounds the rest of that call', () => {
    expect(argumentTooLarge('fs.writeFile', { path: 'a', data: new Uint8Array(200) }, 100)).toBe(false)
    expect(argumentTooLarge('fs.writeFile', { path: 'a'.repeat(200), data: new Uint8Array(1) }, 100)).toBe(true)
  })

  it('ends on a value that holds itself', () => {
    const loop: Record<string, unknown> = {}
    loop['self'] = loop
    expect(argumentTooLarge('net.connect', loop)).toBe(false)
  })
})
