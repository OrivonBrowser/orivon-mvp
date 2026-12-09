import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tourFixture } from '@orivon/shim/wasi-p2/tests/support/component-fixture.js'
import { PinMismatch, readPinned } from '../pinned-file.js'
import { install } from './pinned-component.test-helpers.js'

let directory: string

beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'local-node-pinned-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

describe('readPinned', () => {
  it('returns the bytes of a pinned file, hashed as read', async () => {
    const pins = await install(directory, 'tour')
    const glue = await readPinned(directory, pins, 'tour.js')
    expect(glue.toString()).toBe(tourFixture().glue)
  })

  it.each(['../x.wasm', 'dir/x.wasm', '/etc/x.wasm', 'x.wasm\0', '', '..', 'unpinned.wasm'])('refuses the name %j, which this build does not pin', async (file) => {
    const pins = await install(directory, 'tour')
    await expect(readPinned(directory, pins, file)).rejects.toBeInstanceOf(PinMismatch)
  })

  it('refuses a file whose bytes are not the pinned ones, whatever their size', async () => {
    const pins = await install(directory, 'tour')
    const glue = Buffer.from(tourFixture().glue)
    await writeFile(join(directory, 'tour.js'), Buffer.concat([glue.subarray(0, glue.length - 1), Buffer.from('!')]))
    await expect(readPinned(directory, pins, 'tour.js')).rejects.toThrow(/tour\.js is not the file this build pins/)
    await writeFile(join(directory, 'tour.js'), Buffer.concat([glue, Buffer.from(' ')]))
    await expect(readPinned(directory, pins, 'tour.js')).rejects.toBeInstanceOf(PinMismatch)
  })
})
