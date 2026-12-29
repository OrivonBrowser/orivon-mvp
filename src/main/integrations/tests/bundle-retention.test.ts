import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { rewritePinFormat } from '../../../loader/cache/pin-format.js'
import { mendShelved, shelve, unshelve } from '../bundle-retention.js'

const HASH = `sha256:${'ab'.repeat(32)}`
const NAME = 'ab'.repeat(32)
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

function origin (): string {
  const folder = mkdtempSync(join(tmpdir(), 'retention-'))
  folders.push(folder)
  return folder
}

function write (folder: string, files: Record<string, string>): void {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(folder, path, '..'), { recursive: true })
    writeFileSync(join(folder, path), body)
  }
}

describe('a tree kept beside the pinned one', () => {
  it('goes aside whole and comes back whole', async () => {
    const folder = origin()
    write(folder, { 'code/a.txt': 'old', 'pin.json': '{}' })

    expect(await shelve(folder, HASH)).toBe(true)
    expect(existsSync(join(folder, 'pin.json'))).toBe(false)
    expect(await unshelve(folder, HASH)).toBe(true)

    expect(readFileSync(join(folder, 'code', 'a.txt'), 'utf8')).toBe('old')
    expect(existsSync(join(folder, 'kept', NAME))).toBe(false)
  })

  it('is rewritten while it is kept, and comes back as the pinned tree with a pin of the current form', async () => {
    const root = origin()
    const folder = join(root, 'bundles', 'site')
    const earlier = JSON.stringify({ schema: 1, origin: 'https://site.example', bundleHash: HASH, assets: [{ path: '/.well-known/orivon.json', leaf: HASH }], version: '1.0.0', pinnedAt: 1, content: { cid: CID, via: 'ipfs', pointersVerified: true } })
    write(folder, { [`kept/${NAME}/code/a.txt`]: 'old', [`kept/${NAME}/pin.json`]: earlier })

    expect(await rewritePinFormat({ apps: join(root, 'apps'), bundles: join(root, 'bundles'), now: () => 1, log: () => {} })).toMatchObject({ state: 'done', rewritten: 1 })
    expect(await unshelve(folder, HASH)).toBe(true)

    expect(JSON.parse(readFileSync(join(folder, 'pin.json'), 'utf8'))).toMatchObject({ schema: 2, content: { identity: `cid:${CID}`, type: 'ipfs', via: 'content' } })
    expect(readFileSync(join(folder, 'code', 'a.txt'), 'utf8')).toBe('old')
    expect(existsSync(join(folder, 'kept', NAME))).toBe(false)
  })

  it('is mended when a shelve stopped before the pin moved: the parts come back into the folder', async () => {
    const folder = origin()
    write(folder, { 'pin.json': '{}', [`kept/${NAME}/code/a.txt`]: 'old' })

    await mendShelved(folder, HASH)

    expect(readFileSync(join(folder, 'code', 'a.txt'), 'utf8')).toBe('old')
    expect(existsSync(join(folder, 'kept', NAME))).toBe(false)
  })

  it('is left alone by a mend when it is kept whole', async () => {
    const folder = origin()
    write(folder, { [`kept/${NAME}/code/a.txt`]: 'old', [`kept/${NAME}/pin.json`]: '{}' })

    await mendShelved(folder, HASH)

    expect(existsSync(join(folder, 'kept', NAME, 'pin.json'))).toBe(true)
  })

  it('keeps the code in the folder when an unshelve finds the pin aside and the code already back', async () => {
    const folder = origin()
    write(folder, { 'code/a.txt': 'only copy', [`kept/${NAME}/pin.json`]: '{}' })

    expect(await unshelve(folder, HASH)).toBe(true)

    expect(readFileSync(join(folder, 'code', 'a.txt'), 'utf8')).toBe('only copy')
    expect(existsSync(join(folder, 'pin.json'))).toBe(true)
  })
})
