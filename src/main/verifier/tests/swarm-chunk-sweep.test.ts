// A person who deletes a site must not keep its chunks or the floors of its feeds on disk: every Swarm chunk file an earlier build kept in the profile goes, whichever salt named it, and so does
// that build's file of feed floors, which is not carried into the reader (one global map would move one site's floor into every other site's reads). No other file goes.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { swarmChunkFile } from '../../../protocols/verifier-host/swarm-chunk-files.js'
import { removeSwarmChunkFiles } from '../swarm-chunk-sweep.js'

const SALT = 'ab'.repeat(32)
const OTHER = 'cd'.repeat(32)

let dir: string

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-swarm-sweep-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const touch = (name: string): void => { writeFileSync(join(dir, name), 'x') }

describe('deleting the Swarm chunk files an earlier build kept', () => {
  it('deletes every database and journal file of kept chunks, whichever salt named it, and nothing else', async () => {
    const old = swarmChunkFile(OTHER)
    for (const name of [old, `${old}-wal`, `${old}-shm`, `${old}-journal`, swarmChunkFile(SALT), 'checkpoint.json', 'ipfs-node-partition-salt.json']) touch(name)
    await removeSwarmChunkFiles(dir)
    expect(readdirSync(dir).sort()).toEqual(['checkpoint.json', 'ipfs-node-partition-salt.json'])
  })

  it('deletes the file of feed floors an earlier build kept, with the files its write leaves beside it, and not the floors of anything else', async () => {
    for (const name of ['swarm-feed-indexes.json', 'swarm-feed-indexes.json.tmp', 'swarm-feed-indexes.json.4242.tmp', swarmChunkFile(SALT), 'ipns-sequences.json', 'name-schemes.json', 'swarm-feed-indexes.json.bak', 'not-swarm-feed-indexes.json']) touch(name)
    await removeSwarmChunkFiles(dir)
    expect(readdirSync(dir).sort()).toEqual(['ipns-sequences.json', 'name-schemes.json', 'not-swarm-feed-indexes.json', 'swarm-feed-indexes.json.bak'])
  })

  it('deletes the list of the feeds an earlier build followed, with its temporary file, which no deletion of a site reached', async () => {
    for (const name of ['swarm-feed-indexes.json', 'swarm-feed-indexes.json.tmp', 'swarm-feed-indexes.json.77.tmp', 'swarm-feed-indexes.json.bak', 'checkpoint.json']) touch(name)
    await removeSwarmChunkFiles(dir)
    expect(readdirSync(dir).sort()).toEqual(['checkpoint.json', 'swarm-feed-indexes.json.bak'])
  })

  it('finds nothing to do in a directory that does not exist, or one that holds none', async () => {
    await expect(removeSwarmChunkFiles(join(dir, 'missing'))).resolves.toBeUndefined()
    touch('checkpoint.json')
    await expect(removeSwarmChunkFiles(dir)).resolves.toBeUndefined()
    expect(readdirSync(dir)).toEqual(['checkpoint.json'])
  })

  it('tries every file before it reports one it could not delete, which the next start tries again', async () => {
    const stuck = swarmChunkFile(OTHER)
    mkdirSync(join(dir, stuck))
    writeFileSync(join(dir, stuck, 'inside'), 'x')
    touch(`${stuck}-wal`)
    touch(swarmChunkFile(SALT))
    await expect(removeSwarmChunkFiles(dir)).rejects.toBeDefined()
    expect(existsSync(join(dir, `${stuck}-wal`))).toBe(false)
    expect(existsSync(join(dir, swarmChunkFile(SALT)))).toBe(false)
    rmSync(join(dir, stuck), { recursive: true })
    touch(stuck)
    await removeSwarmChunkFiles(dir)
    expect(readdirSync(dir)).toEqual([])
  })
})
