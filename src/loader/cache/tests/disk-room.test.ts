import { mkdtempSync, rmSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { LEFT_ON_DISK, diskRoom, roomOf } from '../disk-room.js'

const GIB = 1024 * 1024 * 1024

it('leaves a gibibyte on the disk, and half of what there is on one nearly full', () => {
  expect(roomOf(100 * GIB)).toBe(100 * GIB - LEFT_ON_DISK)
  expect(roomOf(2 * GIB)).toBe(GIB)
  expect(roomOf(GIB)).toBe(GIB / 2)
  expect(roomOf(0)).toBe(0)
})

it('reads the disk of a folder that is not there yet', async () => {
  const at = mkdtempSync(join(tmpdir(), 'orivon-room-'))
  try {
    const { bavail, bsize } = await statfs(at)
    const room = await diskRoom(join(at, 'profile', 'apps'))
    // Other programs write meanwhile: near what the system says, never past it by more than they freed.
    expect(Math.abs(room - roomOf(bavail * bsize))).toBeLessThan(GIB)
    expect(room).toBeGreaterThan(0)
  } finally {
    rmSync(at, { recursive: true, force: true })
  }
})
