// What main asks of the node about a principal's announces and keys: the record that comes before a key is made, the operations only main can send, and
// the ones a page's call can never reach.
import { describe, expect, it, vi } from 'vitest'
import type { IpfsPageOp } from '../../../protocols/verifier-host/keep-protocol.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { ListeningGate } from '../listening-gate.js'
import { codePartition } from '../code-partitions.js'
import { createVerifierRequests } from '../verifier-requests.js'
import type { VerifierRequestInputs } from '../verifier-requests.js'

function up (extra: Partial<VerifierRequestInputs> = {}, generationOf: (principal: string) => number = () => 0) {
  const gate = new ListeningGate(10_000)
  gate.starting()
  gate.listening()
  const request = vi.fn(async () => ({ ok: true }))
  const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf, noteKept: () => {}, ...extra })
  return { request, requests }
}

describe('the record that comes before a key is made', () => {
  it('notes the principal as keyed before the node is asked for a key, and for no other operation', async () => {
    const order: string[] = []
    const { request, requests } = up({ noteKeyed: (principal) => { order.push(`noted ${principal}`) } })
    request.mockImplementation(async () => { order.push('asked'); return { ok: true } })
    await requests.verifierIpfsPublish('https://app.example', { op: 'key-create', label: 'site' }, 8_000)
    expect(order).toEqual(['noted https://app.example', 'asked'])
    const cid = 'bafy'
    for (const publish of [{ op: 'provide', cid }, { op: 'unprovide', cid }, { op: 'provided' }, { op: 'keys' }, { op: 'name-publish', label: 'site', cid }] as const) await requests.verifierIpfsPublish('https://app.example', publish, 8_000)
    expect(order.filter((line) => line.startsWith('noted'))).toHaveLength(1)
  })

  it('notes the principal as keyed before a name is kept for it, and for a put that keeps nothing it does not, so a Delete finds every name a site keeps', async () => {
    const order: string[] = []
    const { request, requests } = up({ noteKeyed: (principal) => { order.push(`noted ${principal}`) } })
    request.mockImplementation(async () => { order.push('asked'); return { ok: true } })
    const record = new Uint8Array([1])
    await requests.verifierIpfsPublish('https://app.example', { op: 'name-put', name: 'k51', record }, 8_000)
    expect(order).toEqual(['asked'])
    await requests.verifierIpfsPublish('https://app.example', { op: 'name-put', name: 'k51', record, every: 3600 }, 8_000)
    expect(order).toEqual(['asked', 'noted https://app.example', 'asked'])
    for (const publish of [{ op: 'name-kept' }, { op: 'name-unkeep', name: 'k51' }, { op: 'peer-addresses' }] as const) await requests.verifierIpfsPublish('https://app.example', publish, 8_000)
    expect(order.filter((line) => line.startsWith('noted'))).toHaveLength(1)
  })

  it('keeps no name, and asks the host nothing, when the principal cannot be recorded', async () => {
    const { request, requests } = up({ noteKeyed: () => { throw new Error('the record cannot be written') } })
    await expect(requests.verifierIpfsPublish('https://app.example', { op: 'name-put', name: 'k51', record: new Uint8Array([1]), every: 3600 }, 8_000)).rejects.toThrow('cannot be written')
    expect(request).not.toHaveBeenCalled()
  })

  it('makes no key, and asks the node nothing, when the principal cannot be recorded', async () => {
    const { request, requests } = up({ noteKeyed: () => { throw new Error('the record cannot be written') } })
    await expect(requests.verifierIpfsPublish('https://app.example', { op: 'key-create', label: 'site' }, 8_000)).rejects.toThrow('cannot be written')
    expect(request).not.toHaveBeenCalled()
  })

  it('notes the principal as having announced before the node is asked to announce, and for no other operation', async () => {
    const noteAnnounced = vi.fn()
    const { requests } = up({ noteAnnounced })
    await requests.verifierIpfsPublish('https://app.example', { op: 'key-create', label: 'site' }, 8_000)
    await requests.verifierIpfsPublish('https://app.example', { op: 'provided' }, 8_000)
    expect(noteAnnounced).not.toHaveBeenCalled()
    await requests.verifierIpfsPublish('https://app.example', { op: 'provide', cid: 'bafy' }, 8_000)
    expect(noteAnnounced).toHaveBeenCalledExactlyOnceWith('https://app.example')
  })

  it('makes no key under a label that is a step up in a path, which could not be removed by name', async () => {
    const { request, requests } = up()
    for (const label of ['.', '..']) await expect(requests.verifierIpfsPublish('https://app.example', { op: 'key-create', label }, 8_000), label).rejects.toThrow('label')
    expect(request).not.toHaveBeenCalled()
  })
})

describe('the scope the node keeps a principal\'s names under', () => {
  const scopeOf = (request: ReturnType<typeof up>['request']): string => (request.mock.calls.at(-1) as unknown as [{ keys: string }])[0].keys

  it('follows the generation of the id the site is handed: 0 until a Delete ends the id, then the next, and it never follows the partition\'s own generation', async () => {
    let siteIdGeneration = 0
    const { request, requests } = up({ siteIdGenerationOf: () => siteIdGeneration }, () => 5)
    await requests.verifierIpfsPublish('https://app.example', { op: 'keys' }, 8_000)
    const first = scopeOf(request)
    expect(first).toBe(codePartition('https://app.example', 0, undefined))
    siteIdGeneration = 1
    await requests.verifierIpfsPublish('https://app.example', { op: 'keys' }, 8_000)
    expect(scopeOf(request)).toBe(codePartition('https://app.example', 1, undefined))
    expect(scopeOf(request)).not.toBe(first)
  })

  it('is the principal\'s at generation 0 where nothing keeps ids, so what an integration published under its own id stays where it was', async () => {
    const { request, requests } = up({}, () => 5)
    await requests.verifierIpfsPublish('https://app.example', { op: 'keys' }, 8_000)
    expect(scopeOf(request)).toBe(codePartition('https://app.example', 0, undefined))
  })

  it('is the id\'s generation now for what main asks of a principal it forgets, and the generation it names when it names one, so a forget reaches the scope made under an id a Delete has ended', async () => {
    const { request, requests } = up({ siteIdGenerationOf: () => 2 })
    await requests.verifierIpfsPublishIn('https://app.example', undefined, { op: 'name-forget' }, 8_000)
    expect(scopeOf(request)).toBe(codePartition('https://app.example', 2, undefined))
    await requests.verifierIpfsPublishIn('https://app.example', undefined, { op: 'name-forget' }, 8_000, 0)
    expect(scopeOf(request)).toBe(codePartition('https://app.example', 0, undefined))
    await requests.verifierIpfsPublishIn('https://app.example', 'nym', { op: 'keys' }, 8_000, 1)
    expect(scopeOf(request)).toBe(codePartition('https://app.example', 1, 'nym'))
  })
})

describe('the operations only main can send', () => {
  it('refuses at run time any operation a page cannot ask, so a page\'s call can never delete a key or ask the node about itself', async () => {
    const { request, requests } = up()
    for (const publish of [{ op: 'key-delete', label: 'site' }, { op: 'publishing' }, { op: 'name-forget' }, { op: 'made-up' }]) {
      await expect(requests.verifierIpfsPublish('https://app.example', publish as unknown as IpfsPageOp, 8_000), publish.op).rejects.toThrow('page')
    }
    expect(request).not.toHaveBeenCalled()
  })

  it('has no key-delete in the type of a page\'s operation', () => {
    const never = (): void => {
      const { requests } = up()
      // @ts-expect-error a page's operation is one of IpfsPageOp, which has no key-delete
      void requests.verifierIpfsPublish('https://app.example', { op: 'key-delete', label: 'site' }, 8_000)
    }
    expect(never).toBeTypeOf('function')
  })

  it('removes a key, lists keys, lists announces and withdraws one in the partition of the profile it is told and the scope at generation 0, with no route and no note', async () => {
    const noteKeyed = vi.fn()
    const noteKept = vi.fn()
    const { request, requests } = up({ noteKeyed, noteKept }, (principal) => principal === 'https://retired.example' ? 3 : 0)
    await requests.verifierIpfsPublishIn('https://retired.example', 'nym', { op: 'key-delete', label: 'site' }, 5_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-publish', partition: 'code:nym:https://retired.example#3', keys: 'code:nym:https://retired.example', publish: { op: 'key-delete', label: 'site' }, deadlineMs: 5_000 }, 5_000)
    await requests.verifierIpfsPublishIn('https://app.example', undefined, { op: 'keys' }, 6_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-publish', partition: 'code:https://app.example', keys: 'code:https://app.example', publish: { op: 'keys' }, deadlineMs: 6_000 }, 6_000)
    await requests.verifierIpfsPublishIn('https://app.example', 'direct', { op: 'provided' }, 6_000)
    await requests.verifierIpfsPublishIn('https://app.example', 'direct', { op: 'unprovide', cid: 'bafy' }, 6_000)
    expect(request).toHaveBeenCalledTimes(4)
    expect(noteKeyed).not.toHaveBeenCalled()
    expect(noteKept).not.toHaveBeenCalled()
  })

  it('has no way to make a key, name one or announce, only to forget', () => {
    const never = (): void => {
      const { requests } = up()
      // @ts-expect-error forgetting is the whole of what main asks for a principal
      void requests.verifierIpfsPublishIn('https://app.example', undefined, { op: 'key-create', label: 'site' }, 1_000)
      // @ts-expect-error forgetting is the whole of what main asks for a principal
      void requests.verifierIpfsPublishIn('https://app.example', undefined, { op: 'provide', cid: 'bafy' }, 1_000)
    }
    expect(never).toBeTypeOf('function')
  })
})
