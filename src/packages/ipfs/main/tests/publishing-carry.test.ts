import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Imported } from '../../../../integrations/host-offer-wire.js'
import type { HostOffer } from '../../../../main/integration-host/host-offer.js'
import { PUBLISHING_CARRY_PATH, PUBLISHING_CARRY_STATE, PUBLISHING_FILE } from '../../publishing-file.js'
import { PUBLISHING_CARRY_FAILED, PUBLISHING_NOT_KEPT, publishingCarryOffer } from '../publishing-carry.js'

let folder = ''
const folders: string[] = []
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'orivon-ipfs-publishing-'))
  folders.push(folder)
})
afterEach(() => {
  for (const each of folders.splice(0)) rmSync(each, { recursive: true, force: true })
})

const earlier = (): string => join(folder, PUBLISHING_FILE)
const writeEarlier = (held: boolean, rest: Record<string, unknown> = {}): void => { writeFileSync(earlier(), JSON.stringify({ ...rest, version: 1, held })) }
const stateOf = (): unknown => JSON.parse(readFileSync(join(folder, PUBLISHING_CARRY_STATE), 'utf8'))
const offerOf = () => {
  const said: string[] = []
  const refused: string[] = []
  const make = publishingCarryOffer({ folder, say: (line) => { said.push(line) }, refuse: (why) => { refused.push(why) } })
  return { make, said, refused }
}
const text = async (offer: HostOffer): Promise<string> => await new Response(await offer.read(PUBLISHING_CARRY_PATH)).text()
const confirm = (offer: HostOffer, size?: number): Imported => ({ ok: true, files: [{ path: PUBLISHING_CARRY_PATH, size: size ?? offer.offered.files[0]?.size ?? -1 }] })

describe('the browser moving whether the node held something published into the node\'s page', () => {
  it('offers one small file of the word when the earlier file says the node held something, and changes nothing yet', async () => {
    writeEarlier(true)
    const offer = await offerOf().make() as HostOffer
    expect(offer.offered).toEqual({ files: [{ path: PUBLISHING_CARRY_PATH, size: new TextEncoder().encode(await text(offer)).length }], values: {} })
    expect(JSON.parse(await text(offer))).toEqual({ v: 1, held: true })
    expect(await offer.read('other.json')).toBeUndefined()
    expect(existsSync(earlier())).toBe(true)
    expect(existsSync(join(folder, PUBLISHING_CARRY_STATE))).toBe(false)
  })

  it('removes the earlier file only once the page says it holds the word at its size, and then offers nothing', async () => {
    writeEarlier(true, { later: 'member' })
    const { make, said } = offerOf()
    const offer = await make() as HostOffer
    await offer.imported(confirm(offer))
    expect(existsSync(earlier())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
    expect(said).toHaveLength(1)
    expect(await make()).toBeUndefined()
  })

  it('leaves the file, and says so for the report, when the page kept nothing, kept another file or kept it at another size', async () => {
    writeEarlier(true)
    const { make, refused } = offerOf()
    const offer = await make() as HostOffer
    for (const word of [{ ok: false } as Imported, { ok: true, files: [] } as Imported, { ok: true, files: [{ path: 'other.json', size: offer.offered.files[0]?.size ?? 0 }] } as Imported, confirm(offer, 1)]) {
      await offer.imported(word)
    }
    expect(refused).toEqual([PUBLISHING_NOT_KEPT, PUBLISHING_NOT_KEPT, PUBLISHING_NOT_KEPT, PUBLISHING_NOT_KEPT])
    expect(existsSync(earlier())).toBe(true)
    expect(existsSync(join(folder, PUBLISHING_CARRY_STATE))).toBe(false)
    // The next start offers it again.
    expect(await make()).toMatchObject({ offered: { files: [{ path: PUBLISHING_CARRY_PATH }] } })
  })

  it('finishes a move the browser quit in the middle of: the page held the word, the file was still there', async () => {
    writeEarlier(true)
    writeFileSync(join(folder, PUBLISHING_CARRY_STATE), JSON.stringify({ state: 'imported' }))
    expect(await offerOf().make()).toBeUndefined()
    expect(existsSync(earlier())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('offers nothing once the move is done, and when the state cannot be read leaves everything where it is', async () => {
    writeEarlier(true)
    writeFileSync(join(folder, PUBLISHING_CARRY_STATE), JSON.stringify({ state: 'done' }))
    expect(await offerOf().make()).toBeUndefined()
    writeFileSync(join(folder, PUBLISHING_CARRY_STATE), 'not json')
    expect(await offerOf().make()).toBeUndefined()
    expect(existsSync(earlier())).toBe(true)
  })

  it('carries nothing, and removes the file, when the node held nothing', async () => {
    writeEarlier(false)
    expect(await offerOf().make()).toBeUndefined()
    expect(existsSync(earlier())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('offers nothing when no earlier file is there', async () => {
    expect(await offerOf().make()).toBeUndefined()
    expect(existsSync(join(folder, PUBLISHING_CARRY_STATE))).toBe(false)
  })

  it('reads a file with a byte order mark, and leaves one it cannot read, one of another version, one past its size and a link exactly as they are', async () => {
    writeFileSync(earlier(), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"version":1,"held":true}')]))
    expect(await offerOf().make()).toMatchObject({ offered: { files: [{ path: PUBLISHING_CARRY_PATH }] } })
    for (const bytes of ['not json', '[]', '{"version":2,"held":true}', '{"version":1,"held":"yes"}', `{"version":1,"held":true,"pad":"${'x'.repeat(5000)}"}`]) {
      writeFileSync(earlier(), bytes)
      expect(await offerOf().make(), bytes.slice(0, 30)).toBeUndefined()
      expect(readFileSync(earlier(), 'utf8')).toBe(bytes)
    }
    rmSync(earlier())
    writeFileSync(join(folder, 'elsewhere.json'), '{"version":1,"held":true}')
    symlinkSync(join(folder, 'elsewhere.json'), earlier())
    expect(await offerOf().make()).toBeUndefined()
    expect(existsSync(join(folder, 'elsewhere.json'))).toBe(true)
  })
})

// A folder that takes no change stands for a file another program holds (an indexer or antivirus on Windows): the removal throws, and the move must neither keep the node down nor fail the carries lent with it.
const cannotChange = process.platform === 'win32' || process.getuid?.() === 0

describe('a move the browser cannot make', () => {
  it.skipIf(cannotChange)('answers no offer, notes it, and leaves the earlier file, when the removal of a word that says nothing was held throws', async () => {
    writeEarlier(false)
    chmodSync(folder, 0o500)
    try {
      const { make, said, refused } = offerOf()
      expect(await make()).toBeUndefined()
      expect(refused).toEqual([PUBLISHING_CARRY_FAILED])
      expect(said).toHaveLength(1)
    } finally {
      chmodSync(folder, 0o700)
    }
    expect(existsSync(earlier())).toBe(true)
    // The next start finds the folder free and ends the move.
    expect(await offerOf().make()).toBeUndefined()
    expect(existsSync(earlier())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it.skipIf(cannotChange)('answers no offer, notes it, and finishes at the next start, when the removal of a file the page already holds the word of throws', async () => {
    writeEarlier(true)
    writeFileSync(join(folder, PUBLISHING_CARRY_STATE), JSON.stringify({ state: 'imported' }))
    chmodSync(folder, 0o500)
    try {
      const { make, refused } = offerOf()
      expect(await make()).toBeUndefined()
      expect(refused).toEqual([PUBLISHING_CARRY_FAILED])
    } finally {
      chmodSync(folder, 0o700)
    }
    expect(existsSync(earlier())).toBe(true)
    expect(await offerOf().make()).toBeUndefined()
    expect(existsSync(earlier())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('never rejects with the page\'s word, and notes it, when the state cannot be written once the page holds the word; the earlier file stays and the next start offers it again', async () => {
    writeEarlier(true)
    const { make, refused } = offerOf()
    const offer = await make() as HostOffer
    mkdirSync(join(folder, PUBLISHING_CARRY_STATE))
    await expect(offer.imported(confirm(offer))).resolves.toBeUndefined()
    expect(refused).toEqual([PUBLISHING_CARRY_FAILED])
    expect(existsSync(earlier())).toBe(true)
  })
})
