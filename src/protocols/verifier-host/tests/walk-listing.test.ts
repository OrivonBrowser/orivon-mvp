// The name step of a walk made for a front, as the loading screen reads it: opened with the walk, said into, and closed by how the walk ended.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResolutionError } from '../../resolution/records.js'
import type { LoadProgress } from '../../resolution/progress.js'
import type { ChainEnd } from '../name-chain.js'
import type { FromHost } from '../protocol.js'
import { listWalk, partitionOfHost, postingWalks } from '../walk-listing.js'

const WAIT_MS = 15_000
const RECORDS: ChainEnd = { kind: 'records', records: [], answeredBy: 'r1' }

afterEach(() => { vi.useRealTimers() })

function listed (): { readonly progress: () => LoadProgress, readonly told: Array<{ readonly host: string }>, readonly walk: NonNullable<ReturnType<typeof listWalk>> } {
  let made: LoadProgress | undefined
  const told: Array<{ readonly host: string }> = []
  const walk = listWalk((progress, host) => { made = progress; told.push({ host }) }, 'Site.eth', 'site.eth', 'fixture, then ENS', WAIT_MS)
  if (walk === undefined) throw new Error('a walk someone follows is listed')
  return { progress: () => made as LoadProgress, told, walk }
}

describe('the name step of a walk', () => {
  it('is a running name step by the chain\'s title, told for the host the question named as soon as the walk begins', () => {
    const { progress, told } = listed()
    expect(told).toEqual([{ host: 'Site.eth' }])
    expect(progress().snapshot().steps).toMatchObject([{ stage: 'name', by: 'fixture, then ENS', label: 'Finding where site.eth points', state: 'running' }])
    expect(progress().snapshot().ended).toBeUndefined()
  })

  it('is no list at all when no one follows walks', () => {
    expect(listWalk(undefined, 'site.eth', 'site.eth', 'ENS', WAIT_MS)).toBeUndefined()
  })

  it('shows each line the rows say, and the fraction when they say one', () => {
    const { progress, walk } = listed()
    walk.report('Asking your Ethereum node', 0.25)
    expect(progress().snapshot().steps[0]).toMatchObject({ detail: 'Asking your Ethereum node', fraction: 0.25 })
  })
})

describe('how a walk ends', () => {
  it('leaves the load open for the mount that follows when it found content, and closes it when the mount takes the walk', () => {
    const { progress, walk } = listed()
    walk.ended(RECORDS)
    expect(progress().snapshot()).toMatchObject({ steps: [{ state: 'done' }] })
    expect(progress().snapshot().ended).toBeUndefined()
    walk.close()
    expect(progress().snapshot().ended).toBe('loaded')
  })

  it('closes the load of a walk no mount takes, when the time the walk waits for one is over', () => {
    vi.useFakeTimers()
    const { progress, walk } = listed()
    walk.ended(RECORDS)
    vi.advanceTimersByTime(WAIT_MS - 1)
    expect(progress().snapshot().ended).toBeUndefined()
    vi.advanceTimersByTime(1)
    expect(progress().snapshot().ended).toBe('loaded')
  })

  it.each<ChainEnd>([{ kind: 'addresses', addresses: ['93.184.216.34'], answeredBy: 'r1' }, { kind: 'engine' }])('closes the load at once when nothing of the host\'s follows: %j', (end) => {
    const { progress, walk } = listed()
    walk.ended(end)
    expect(progress().snapshot()).toMatchObject({ ended: 'loaded', steps: [{ state: 'done' }] })
  })

  it('closes the load failed, with the reason in the step, when the chain stopped', () => {
    const { progress, walk } = listed()
    walk.ended({ kind: 'stop', reason: 'unavailable', error: new ResolutionError('unavailable', 'site.eth took longer than a name may take') })
    expect(progress().snapshot()).toMatchObject({ ended: 'failed', steps: [{ state: 'failed', detail: 'site.eth took longer than a name may take' }] })
  })

  it('changes nothing once the load is closed', () => {
    const { progress, walk } = listed()
    walk.ended({ kind: 'engine' })
    walk.close()
    walk.report('late', undefined)
    expect(progress().snapshot()).toMatchObject({ ended: 'loaded', steps: [{ state: 'done' }] })
    expect(progress().snapshot().steps[0]?.detail).toBeUndefined()
  })
})

describe('telling the shell', () => {
  it('posts the steps as a load of the host in the origin of its page, on the route the front travels', () => {
    const posted: FromHost[] = []
    const walk = listWalk(postingWalks('nym', (message) => { posted.push(message) }), 'site.eth', 'site.eth', 'ENS', WAIT_MS)
    expect(walk).toBeDefined()
    expect(posted).toMatchObject([{ type: 'load-progress', host: 'site.eth', partition: 'https://site.eth', route: 'nym', steps: { steps: [{ stage: 'name', state: 'running' }] } }])
  })

  it('reads a host as a URL does, and posts nothing for one a URL cannot hold', () => {
    expect(partitionOfHost('Site.ETH')).toBe('https://site.eth')
    expect(partitionOfHost('bad host.eth')).toBeUndefined()
    const posted: FromHost[] = []
    listWalk(postingWalks('direct', (message) => { posted.push(message) }), 'bad host.eth', 'bad.eth', 'ENS', WAIT_MS)
    expect(posted).toEqual([])
  })
})
