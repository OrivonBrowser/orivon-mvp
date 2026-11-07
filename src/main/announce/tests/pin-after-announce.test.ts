import { describe, expect, it, vi } from 'vitest'
import type { PinReading } from '../../pinning/pinning-service.js'
import { keepAfterAnnounce, pinsOf, releaseAfterWithdraw } from '../pin-after-announce.js'
import type { PinningSide } from '../pin-after-announce.js'

const CID = 'bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const OTHER = 'bafkreibbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const ORIGIN = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja/p2p-circuit/p2p/12D3KooWRBhwfeP2Y4TCx1SvPqJGdfPpDGPZy1BnrrHKYCbPAYuR'

function side (over: Partial<PinningSide> = {}): { pinning: PinningSide, keep: ReturnType<typeof vi.fn>, release: ReturnType<typeof vi.fn> } {
  const keep = vi.fn(async () => 'asked' as const)
  const release = vi.fn(async () => 'released' as const)
  const pinning: PinningSide = { name: async () => 'pins.example', keep, release, states: async (cids) => new Map(cids.map((cid) => [cid, { state: 'pinned' } as PinReading])), ...over }
  return { pinning, keep, release }
}

describe('asking the service after the announce', () => {
  it('asks once for the folder, with the addresses the node gave, when the service is the one the sheet named', async () => {
    const { pinning, keep } = side()
    const controller = new AbortController()
    await keepAfterAnnounce(pinning, 'pins.example', CID, [ORIGIN], controller.signal)
    expect(keep).toHaveBeenCalledOnce()
    expect(keep).toHaveBeenCalledWith(CID, [ORIGIN], controller.signal)
  })

  it('asks nothing when no service was named to the person, or none is set now', async () => {
    const none = side()
    await keepAfterAnnounce(none.pinning, undefined, CID, [], undefined)
    await keepAfterAnnounce(undefined, 'pins.example', CID, [], undefined)
    const gone = side({ name: async () => undefined })
    await keepAfterAnnounce(gone.pinning, 'pins.example', CID, [], undefined)
    expect(none.keep).not.toHaveBeenCalled()
    expect(gone.keep).not.toHaveBeenCalled()
  })

  it('asks nothing of a service the person changed to after the sheet was answered: the yes was for another', async () => {
    const { pinning, keep } = side({ name: async () => 'other-pins.example' })
    await keepAfterAnnounce(pinning, 'pins.example', CID, [], undefined)
    expect(keep).not.toHaveBeenCalled()
  })

  it('never fails the call: a service that throws is as one that refused', async () => {
    const throwing = side({ keep: async () => { throw new Error('boom') } })
    await expect(keepAfterAnnounce(throwing.pinning, 'pins.example', CID, [], undefined)).resolves.toBeUndefined()
    const naming = side({ name: async () => { throw new Error('boom') } })
    await expect(keepAfterAnnounce(naming.pinning, 'pins.example', CID, [], undefined)).resolves.toBeUndefined()
  })
})

describe('letting go when the page stops announcing', () => {
  const WHO = { caller: 'site:https://a.example', origin: 'https://a.example', sender: 7 }

  it('asks the service to release the folder for the caller that stopped announcing it, and a throw never reaches the caller', async () => {
    const { pinning, release } = side()
    await releaseAfterWithdraw(pinning, CID, WHO, undefined)
    expect(release).toHaveBeenCalledWith(CID, WHO, undefined)
    const throwing = side({ release: async () => { throw new Error('boom') } })
    await expect(releaseAfterWithdraw(throwing.pinning, CID, WHO, undefined)).resolves.toBeUndefined()
    await expect(releaseAfterWithdraw(undefined, CID, WHO, undefined)).resolves.toBeUndefined()
  })
})

describe('what a page is told of each folder', () => {
  it('is the state the service holds, with its words, and none when no service is set up', async () => {
    const { pinning } = side({ states: async () => new Map<string, PinReading>([[CID, { state: 'failed', reason: 'the service says the account has no funds left' }], [OTHER, { state: 'queued' }]]) })
    expect(await pinsOf(pinning, [CID, OTHER, 'bafkreicccccccccccccccccccccccccccccccccccccccccccccccccccccc'], undefined)).toEqual(new Map([
      [CID, { state: 'failed', reason: 'the service says the account has no funds left' }],
      [OTHER, { state: 'queued' }],
      ['bafkreicccccccccccccccccccccccccccccccccccccccccccccccccccccc', { state: 'unknown' }]
    ]))
    expect(await pinsOf(undefined, [CID], undefined)).toEqual(new Map([[CID, { state: 'none' }]]))
  })

  it('is unknown, in words, when the service could not be read at all', async () => {
    const { pinning } = side({ states: async () => { throw new Error('boom') } })
    expect(await pinsOf(pinning, [CID], undefined)).toEqual(new Map([[CID, { state: 'unknown', reason: 'the pinning service could not be read' }]]))
  })

  it('reads nothing for no folder', async () => {
    const { pinning } = side({ states: async () => { throw new Error('asked') } })
    expect(await pinsOf(pinning, [], undefined)).toEqual(new Map())
  })
})
