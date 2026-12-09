import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { PinningActs } from '../pinning-service.js'
import type { PinningSetup } from '../pinning-setup.js'
import { createPinningProvided } from '../provided.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
const CONTEXT = { signal: new AbortController().signal } as IntegrationCallContext

function provided (): { functions: ReturnType<typeof createPinningProvided>, kept: unknown[][], released: unknown[][] } {
  const kept: unknown[][] = []
  const released: unknown[][] = []
  const acts: PinningActs = {
    name: async () => undefined,
    keep: async (...args) => { kept.push(args.slice(0, 2)); return 'asked' },
    release: async (...args) => { released.push(args.slice(0, 1)); return 'released' },
    states: async (cids) => new Map(cids.map((cid, index) => [cid, index === 0 ? { state: 'failed' as const, reason: 'no funds' } : { state: 'pinned' as const }]))
  }
  const setup: PinningSetup = {
    view: async () => ({ set: false, persistent: true }),
    connect: async (input) => ({ ok: false, outcome: 'bad-token', field: 'token', reason: `not ${input.url}` }),
    forget: async () => ({ ok: true, outcome: 'forgotten', view: { set: false, persistent: true } })
  }
  return { functions: createPinningProvided({ acts, setup, refusal: (reason) => Object.assign(new Error(reason), { code: 'invalid' }) }), kept, released }
}

const call = async (functions: ReturnType<typeof provided>['functions'], fn: string, ...args: unknown[]): Promise<unknown> => await (functions[fn] as (...all: unknown[]) => Promise<unknown>)(CONTEXT, ...args)

describe('the functions the page answers', () => {
  it('answers no name while no service is set, and one reading for each folder asked, in the order asked', async () => {
    const { functions } = provided()
    expect(await call(functions, 'name')).toBeNull()
    expect(await call(functions, 'states', [CID, OTHER])).toEqual([{ cid: CID, state: 'failed', reason: 'no funds' }, { cid: OTHER, state: 'pinned' }])
  })

  it('hands the acts the content id and the places to fetch it from, and the folders to let go of', async () => {
    const { functions, kept, released } = provided()
    expect(await call(functions, 'keep', CID, ['/ip4/93.184.216.34/tcp/4821', 7])).toBe('asked')
    expect(await call(functions, 'release', [CID, OTHER])).toBe('released')
    expect(kept).toEqual([[CID, ['/ip4/93.184.216.34/tcp/4821']]])
    expect(released).toEqual([[[CID, OTHER]]])
  })

  it('refuses what is no content id, and asks the service nothing for it', async () => {
    const { functions, kept, released } = provided()
    await expect(call(functions, 'keep', 'not a content id', [])).rejects.toMatchObject({ code: 'invalid' })
    await expect(call(functions, 'release', [CID, 'x'])).rejects.toMatchObject({ code: 'invalid' })
    await expect(call(functions, 'states', 'bafy')).rejects.toMatchObject({ code: 'invalid' })
    expect([kept, released]).toEqual([[], []])
  })

  it('sets the connection up from the three texts, and tells how that ended without the token', async () => {
    const { functions } = provided()
    const answer = await call(functions, 'connect', { url: 'https://pins.example', gateway: '', token: 'tk_live_8f3a91c2d7e04b65a1f0' })
    expect(answer).toEqual({ ok: false, outcome: 'bad-token', field: 'token', reason: 'not https://pins.example' })
    expect(JSON.stringify(answer)).not.toContain('tk_live')
    expect(await call(functions, 'view')).toEqual({ set: false, persistent: true })
    expect(await call(functions, 'forget')).toMatchObject({ ok: true, outcome: 'forgotten' })
  })
})
