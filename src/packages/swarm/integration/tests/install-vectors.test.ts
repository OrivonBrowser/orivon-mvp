// The install's own test of a node (`checkProvides`) calls each function of the codes it provides with the arguments of the standard's vectors, for a caller that serves no site and so carries no site id.
// This reads the Swarm node page's real answers for the codes it provides, built as the page builds them, so a change to a feed call that would answer such a vector with anything but the standard's
// outcome (the page refuses the install and every update of its packet then) shows here.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { checkProvides } from '../../../../main/integrations/conformance-at-install.js'
import type { ConformanceDeps } from '../../../../main/integrations/conformance-at-install.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { createStandardRegistry } from '../../../../standards/registry.js'
import { createFeedFlow } from '../../publisher/feed-flow.js'
import { createFeedKeys } from '../../publisher/feed-keys.js'
import { createPageVault } from '../../publisher/page-vault.js'
import { SwarmPublishStats } from '../../publisher/stats.js'
import { fakeNode } from '../../publisher/tests/kit.js'
import { useErrorMakers } from '../../publisher/words.js'
import type { SecretsApi } from '../../node/secret.js'
import { SWARM_NODE_DECLARATION, SWARM_NODE_NAME } from '../declaration.js'
import { createOldCodes } from '../old-codes.js'
import { createMemoryStore } from '../page-store.js'
import { createPin } from '../pin.js'
import { createFeedGet, createGet } from '../read.js'
import { createPublishing } from '../publishing.js'
import type { PublishingDeps } from '../publishing.js'

const refusal = (reason: string): Error => Object.assign(new Error(reason), { code: 'invalid' })
const limit = (reason: string): Error => Object.assign(new Error(reason), { code: 'limit' })
const unavailable = (words: string): Error => Object.assign(new Error(words), { code: 'unavailable' })
useErrorMakers({ refusal, unavailable })

const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
const keyring: SecretsApi = { available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }
/** What the host hands a call of the install's test: a depth, a deadline and a signal, and no id of a site. */
const bare = (): IntegrationCallContext => ({ depth: 1, deadlineAt: Date.now() + 30_000, signal: new AbortController().signal } as unknown as IntegrationCallContext)

type Answers = Record<string, (context: IntegrationCallContext, ...args: unknown[]) => Promise<unknown>>

/** The functions the page provides for each code, as the page's host provides them. `settled` is left open: the vault has not loaded when the install's test arrives first. */
function answersOf (settled: () => Promise<void>): Record<string, Answers> {
  const node = fakeNode()
  const vault = createPageVault({ store: createMemoryStore(), secrets: keyring })
  const flow = createFeedFlow({ node, nodeReady: async () => undefined, feeds: createFeedKeys(vault), stats: new SwarmPublishStats(() => {}, () => 'builtin'), now: Date.now }, () => {})
  const publishing = createPublishing({ staging: {} as PublishingDeps['staging'], flow: {} as PublishingDeps['flow'], node, ensure: async () => {}, touch: () => {}, now: Date.now, feeds: flow, settled })
  const readers = { ensure: async () => undefined, touch: () => {}, reader: {} as Parameters<typeof createGet>[0]['reader'], refusal, limit, unavailable }
  const get = createGet(readers)
  const feedGet = createFeedGet(readers)
  const old = createOldCodes(publishing)
  return {
    SWARM_0_2: { get, ...old } as unknown as Answers,
    SWARM_0_3: { get, feedGet, ...old } as unknown as Answers,
    SWARM_0_4: { get, feedGet, ...publishing, ...createPin({ refusal, unavailable }) } as unknown as Answers
  }
}

function depsFor (answers: Record<string, Answers>): ConformanceDeps {
  return {
    files: { origin: 'https://swarm.orivon.invalid', read: async () => undefined },
    registry: createStandardRegistry(OFFICIAL_MODULES).asView(),
    invokeFor: (_integration, code) => async (fn, args) => {
      const member = answers[code]?.[fn]
      if (member === undefined) throw Object.assign(new Error(`no answer for ${fn}`), { code: 'unavailable' })
      return await member(bare(), ...args)
    }
  }
}

describe('the Swarm node page, tested at install and update through the vectors of the codes it provides', () => {
  const declaration = { ...SWARM_NODE_DECLARATION, codes: ['SWARM_0_2', 'SWARM_0_3', 'SWARM_0_4'] } as typeof SWARM_NODE_DECLARATION

  it('passes every vector of SWARM_0_2, SWARM_0_3 and SWARM_0_4 for a caller that carries no site id', async () => {
    const checked = await checkProvides(declaration, SWARM_NODE_NAME, depsFor(answersOf(async () => {})))
    expect(checked).toHaveProperty('report')
    const report = (checked as { report: { failed: unknown[], passed: number, ran: number } }).report
    expect(report.failed).toEqual([])
    expect(report.ran).toBeGreaterThan(0)
    expect(report.passed).toBe(report.ran)
  })

  it('answers the shape of a wrong feed argument before the feeds can be read: the vault still loading does not turn it into another answer', async () => {
    const checked = await checkProvides(declaration, SWARM_NODE_NAME, depsFor(answersOf(async () => { throw unavailable('The feeds are still being moved in.') })))
    expect(checked).toHaveProperty('report')
    expect((checked as { report: { failed: unknown[] } }).report.failed).toEqual([])
  })
})
