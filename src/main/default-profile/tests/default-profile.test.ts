import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_BOOKMARKS, defaultBookmarks, defaultProfileDir, defaultProfileOn } from '../default-profile.js'
import { decideDefaultProfile, startsFromDefaultProfile } from '../profile-start.js'
import { sanitizeBrowserUrl } from '../../browsing/local-file-input.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'

const REAL_ICONS = join(import.meta.dirname, '../../../../resources/default-profile')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64')

let dir: string
// The default bookmarks name `ipfs://` addresses, which the bookmark store accepts while the IPFS package's claim is in the address table.
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'default-profile-')); claimIpfsAndSwarm() })
afterEach(async () => { releaseSchemes(); await rm(dir, { recursive: true, force: true }) })

describe('defaultProfileOn', () => {
  it('is on unless the switch says off', () => {
    expect(defaultProfileOn({})).toBe(true)
    expect(defaultProfileOn({ ORIVON_DEFAULT_PROFILE: 'on' })).toBe(true)
    expect(defaultProfileOn({ ORIVON_DEFAULT_PROFILE: 'off' })).toBe(false)
    expect(defaultProfileOn({ ORIVON_DEFAULT_PROFILE: 'anything else' })).toBe(true)
  })
})

describe('defaultProfileDir', () => {
  it('reads the resources folder of a package, and the repository folder from source', () => {
    expect(defaultProfileDir({ packaged: true, resourcesPath: '/opt/Orivon/resources', moduleDir: '/x/out/main' })).toBe(join('/opt/Orivon/resources', 'default-profile'))
    expect(defaultProfileDir({ packaged: false, resourcesPath: '/opt/Orivon/resources', moduleDir: join('/repo', 'out', 'main') })).toBe(join('/repo', 'resources', 'default-profile'))
  })
})

describe('the default bookmarks', () => {
  it('are the five the owner named, in order, each with an icon file', () => {
    expect(DEFAULT_BOOKMARKS.map((entry) => [entry.title, entry.url])).toEqual([
      ['Uniswap', 'https://app.uniswap.org'],
      ['James Carnley', 'ipfs://jamescarnley.eth/'],
      ['ENS Interviews', 'ipfs://ensinterviews.eth/'],
      ['Web3 Compass', 'https://web3compass.net'],
      ['Vitalik Buterin', 'ipfs://vitalik.eth']
    ])
  })

  it('are all addresses the bookmark store accepts, and the real icons load as data: URLs', async () => {
    for (const entry of DEFAULT_BOOKMARKS) expect(sanitizeBrowserUrl(entry.url), entry.url).not.toBeNull()
    const tree = await defaultBookmarks(REAL_ICONS)
    expect(tree).toHaveLength(5)
    for (const node of tree) expect(node.favicon).toMatch(/^data:image\/png;base64,/)
  })

  it('give a bookmark with no icon file a null icon rather than failing', async () => {
    await mkdir(join(dir, 'bookmark-icons'))
    await writeFile(join(dir, 'bookmark-icons', 'uniswap.png'), PNG)
    const tree = await defaultBookmarks(dir)
    expect(tree[0]).toMatchObject({ kind: 'url', title: 'Uniswap', url: 'https://app.uniswap.org', favicon: `data:image/png;base64,${PNG.toString('base64')}` })
    expect(tree.slice(1).every((node) => node.favicon === null)).toBe(true)
  })
})

describe('decideDefaultProfile', () => {
  it('is false before any decision, then holds what the start decided', () => {
    expect(startsFromDefaultProfile()).toBe(false)
    decideDefaultProfile(dir, {})
    expect(startsFromDefaultProfile()).toBe(true)
  })

  it('keeps the answer once the start has written files of the profile', async () => {
    decideDefaultProfile(dir, {})
    await writeFile(join(dir, 'history.db'), '')
    expect(startsFromDefaultProfile()).toBe(true)
  })

  it('is false for a profile that already has files, and when the switch is off', async () => {
    await writeFile(join(dir, 'bookmarks.json'), '')
    decideDefaultProfile(dir, {})
    expect(startsFromDefaultProfile()).toBe(false)
    const blank = await mkdtemp(join(tmpdir(), 'default-profile-blank-'))
    try {
      decideDefaultProfile(blank, { ORIVON_DEFAULT_PROFILE: 'off' })
      expect(startsFromDefaultProfile()).toBe(false)
    } finally {
      await rm(blank, { recursive: true, force: true })
    }
  })
})
