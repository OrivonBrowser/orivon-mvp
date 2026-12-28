import { describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { runConformance } from '../../../../standards/conformance.js'
import type { StandardModule } from '../../../../standards/module-format.js'
import { createFeedFlow } from '../../publisher/feed-flow.js'
import { createFeedKeys } from '../../publisher/feed-keys.js'
import { createPageVault } from '../../publisher/page-vault.js'
import { SwarmPublishStats } from '../../publisher/stats.js'
import { fakeNode } from '../../publisher/tests/kit.js'
import { OLD_UPLOAD_WORDS, useErrorMakers } from '../../publisher/words.js'
import type { SecretsApi } from '../../node/secret.js'
import { createOldCodes } from '../old-codes.js'
import { createMemoryStore } from '../page-store.js'
import { createPublishing } from '../publishing.js'
import type { PublishingDeps } from '../publishing.js'

useErrorMakers({ refusal: (reason) => Object.assign(new Error(reason), { code: 'invalid' }), unavailable: (words) => Object.assign(new Error(words), { code: 'unavailable' }), unsent: (words) => Object.assign(new Error(words), { code: 'unavailable', unsent: true }) })

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const REFERENCE = 'cd'.repeat(32)
const SITE = 'a1'.repeat(16)
const context = (): IntegrationCallContext => ({ depth: 1, deadlineAt: Date.now() + 30_000, signal: new AbortController().signal, siteId: SITE } as unknown as IntegrationCallContext)
/** What the install's own test calls with: a call that serves no site carries no id. */
const bare = (): IntegrationCallContext => ({ depth: 1, deadlineAt: Date.now() + 30_000, signal: new AbortController().signal } as unknown as IntegrationCallContext)
const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
const keyring: SecretsApi = { available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }

function codes (): { page: ReturnType<typeof createOldCodes>, node: ReturnType<typeof fakeNode> } {
  const node = fakeNode()
  const vault = createPageVault({ store: createMemoryStore(), secrets: keyring })
  const flow = createFeedFlow({ node, nodeReady: async () => undefined, feeds: createFeedKeys(vault), stats: new SwarmPublishStats(() => {}, () => 'builtin'), now: Date.now }, () => {})
  const publishing = createPublishing({ staging: {} as PublishingDeps['staging'], flow: {} as PublishingDeps['flow'], node, ensure: async () => {}, touch: () => {}, now: Date.now, feeds: flow, settled: async () => { await vault.ready() } })
  return { page: createOldCodes(publishing), node }
}

describe('the older Swarm codes, answered by the Swarm node\'s page', () => {
  it('says where the files go for the content id the older upload took, and refuses a value that is no content id', async () => {
    const { page, node } = codes()
    await expect(page.upload(context(), CID)).rejects.toMatchObject({ code: 'unavailable', message: OLD_UPLOAD_WORDS, unsent: true })
    await expect(page.upload(context(), 'not a content id')).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.upload(context(), 7)).rejects.toMatchObject({ code: 'invalid' })
    expect(node.uploads).toHaveLength(0)
  })

  it('makes and updates a feed under the id of the site, as the fourth code does', async () => {
    const { page, node } = codes()
    const made = await page.feedCreate(context(), 'site.main')
    expect(await page.feedUpdate(context(), 'site.main', REFERENCE)).toEqual({ owner: made.owner, index: 0 })
    expect(node.manifests).toHaveLength(1)
    expect(await page.batches(context())).toEqual([expect.objectContaining({ state: 'usable' })])
  })

  it('passes the vectors the SWARM_0_2 standard lists for its publish group, for a caller that carries no site id', async () => {
    const module = OFFICIAL_MODULES.find((found) => found.code === 'SWARM_0_2') as StandardModule
    const { page } = codes()
    const answers = page as unknown as Record<string, (context: IntegrationCallContext, ...args: unknown[]) => Promise<unknown>>
    const report = await runConformance(module, async (fn, args) => {
      const member = answers[fn]
      if (member === undefined) throw new Error(`no answer for ${fn}`)
      return await member(bare(), ...args)
    }, { groups: ['publish'] })
    expect(report.failed).toEqual([])
    expect(report.skipped).toBe(0)
    expect(report.passed).toBeGreaterThan(0)
  })
})
