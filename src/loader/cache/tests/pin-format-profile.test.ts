import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { manifestJson } from '../../tests/test-helpers.js'
import { rewritePinFormat } from '../pin-format.js'
import { appRootDirectoryName } from '../storage.js'
import { PIN_FORMAT_MARKER } from '../pin-format.js'

// The cost of the rewrite on a profile of 200 installed apps (each with a pin of 40 files and a content address, one in five also with a pending consent), and 20 bundle trees with 20 kept ones:
// small JSON files and no hashing, so seconds at most; the time is printed so a change that makes it grow is seen.

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const SWARM = `bah5acgza${'a'.repeat(52)}`
const hash = (digit: string): string => `sha256:${digit.repeat(64)}`
const assets = [{ path: '/.well-known/orivon.json', leaf: hash('b') }, ...Array.from({ length: 39 }, (_, index) => ({ path: `/assets/file-${String(index)}.js`, leaf: hash('c') }))]
const pinOf = (origin: string, via: string, cid: string): object => ({ schema: 1, origin, bundleHash: hash('a'), assets, version: '1.0.0', pinnedAt: 1_700_000_000_000, content: { cid, via, pointersVerified: true, block: 20_000_000 } })

it('rewrites a profile of 200 apps in well under the time a start can spare, and the files read as the current form', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orivon-pin-format-profile-'))
  const apps = join(root, 'apps')
  const bundles = join(root, 'integrations', 'bundles')
  const files: string[] = []
  const put = async (path: string, value: object): Promise<void> => {
    await mkdir(join(path, '..'), { recursive: true })
    await writeFile(path, JSON.stringify(value))
    files.push(path)
  }
  for (let index = 0; index < 200; index += 1) {
    const origin = `https://app-${String(index)}.example`
    await put(join(apps, appRootDirectoryName(origin), 'pin.json'), pinOf(origin, index % 4 === 0 ? 'swarm' : 'ipfs', index % 4 === 0 ? SWARM : CID))
    if (index % 5 === 0) await put(join(apps, appRootDirectoryName(origin), 'pending.json'), { origin, manifestBytes: Buffer.from(manifestJson()).toString('base64'), consentedAt: 1 })
  }
  for (let index = 0; index < 20; index += 1) {
    const origin = `https://site-${String(index)}.example`
    await put(join(bundles, appRootDirectoryName(origin), 'pin.json'), pinOf(origin, 'ipfs', CID))
    await put(join(bundles, appRootDirectoryName(origin), 'kept', 'd'.repeat(64), 'pin.json'), pinOf(origin, 'ipfs', CID))
  }
  const started = performance.now()
  const reading = await rewritePinFormat({ apps, bundles, now: () => 1, log: () => {} })
  const took = Math.round(performance.now() - started)
  console.info(`[pin-format] ${String(files.length)} files rewritten in ${String(took)} ms`)
  expect(reading).toMatchObject({ state: 'done', rewritten: files.length })
  expect(took, 'seconds at most').toBeLessThan(30_000)
  for (const path of files) expect(JSON.parse(await readFile(path, 'utf8')), path).toMatchObject({ schema: 2 })
  expect(JSON.parse(await readFile(join(apps, PIN_FORMAT_MARKER), 'utf8'))).toMatchObject({ state: 'done', files: files.length })
}, 60_000)
