import { describe, expect, it } from 'vitest'
import { swarmChunkFile, swarmChunkFilesIn, swarmChunkId, swarmFeedFilesIn } from '../swarm-chunk-files.js'

const SALT = 'ab'.repeat(32)
const OTHER = 'cd'.repeat(32)

describe('the names of kept Swarm chunk files', () => {
  it('names a database by 16 hex characters that follow from its salt alone', () => {
    expect(swarmChunkId(SALT)).toMatch(/^[0-9a-f]{16}$/)
    expect(swarmChunkId(SALT)).toBe(swarmChunkId(SALT))
    expect(swarmChunkId(SALT)).not.toBe(swarmChunkId(OTHER))
    expect(swarmChunkFile(SALT)).toBe(`swarm-chunks-${swarmChunkId(SALT)}.db`)
  })

  it('picks out a database and each of its journal files, and nothing else', () => {
    const own = swarmChunkFile(SALT)
    const names = [own, `${own}-wal`, `${own}-shm`, `${own}-journal`, 'swarm-chunks-xyz.db', 'swarm-chunks-0123456789abcdef.db.bak', 'checkpoint.json', 'blocks.db']
    expect(swarmChunkFilesIn(names)).toEqual([own, `${own}-wal`, `${own}-shm`, `${own}-journal`])
  })

  it('picks out the list of followed feeds an earlier build kept, with the temporary files its write went through, and nothing like it', () => {
    const names = ['swarm-feed-indexes.json', 'swarm-feed-indexes.json.tmp', 'swarm-feed-indexes.json.4242.tmp', 'swarm-feed-indexes.json.bak', 'swarm-feed-indexes.jsonl', 'my-swarm-feed-indexes.json', 'feed-indexes.json']
    expect(swarmChunkFilesIn(names)).toEqual(['swarm-feed-indexes.json', 'swarm-feed-indexes.json.tmp', 'swarm-feed-indexes.json.4242.tmp'])
  })
})

describe('the names of the file of Swarm feed floors', () => {
  it('picks out the file and the temporary copies a write of it leaves, and nothing else', () => {
    const names = ['swarm-feed-indexes.json', 'swarm-feed-indexes.json.tmp', 'swarm-feed-indexes.json.123.tmp', 'swarm-feed-indexes.json.bak', 'swarm-feed-indexes.json.x.tmp', 'old-swarm-feed-indexes.json', 'ipns-sequences.json', swarmChunkFile(SALT)]
    expect(swarmFeedFilesIn(names)).toEqual(['swarm-feed-indexes.json', 'swarm-feed-indexes.json.tmp', 'swarm-feed-indexes.json.123.tmp'])
  })
})

