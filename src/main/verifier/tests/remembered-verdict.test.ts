import { describe, expect, it } from 'vitest'
import { NameRouter } from '../../../protocols/name-router.js'
import { createVerdictMemory, MAX_REMEMBERED_HOSTS } from '../remembered-verdict.js'

const moved = (router: NameRouter, key: string): void => { router.setGroups([{ key, rows: [{ kind: 'engine', id: 'builtin:engine', state: 'on' }] }]) }

function memoryOf (): { readonly memory: ReturnType<typeof createVerdictMemory>, readonly router: NameRouter, readonly clock: { at: number } } {
  const router = new NameRouter()
  const clock = { at: 1000 }
  return { memory: createVerdictMemory(router, () => clock.at), router, clock }
}

describe('what the certificate check can say about a failure it did not give', () => {
  it('does not know a host the check never ran for', () => {
    const { memory, router } = memoryOf()
    moved(router, '.eth')
    expect(memory.mayBeKept('vitalik.eth', 2000)).toBe(false)
  })

  it('does not call a failure kept while the table has not moved since the check ran for the host', () => {
    const { memory, clock } = memoryOf()
    memory.consulted('vitalik.eth')
    clock.at = 1500
    expect(memory.mayBeKept('vitalik.eth', 2000)).toBe(false)
  })

  it('calls a failure kept when the table moved after the check ran for the host and the check did not run for the load', () => {
    const { memory, router } = memoryOf()
    memory.consulted('vitalik.eth')
    moved(router, '.eth')
    expect(memory.mayBeKept('vitalik.eth', 2000)).toBe(true)
  })

  it('does not call a failure kept when the check ran for the load itself, whenever the table moved', () => {
    const { memory, router, clock } = memoryOf()
    moved(router, '.eth')
    clock.at = 2000
    memory.consulted('vitalik.eth')
    expect(memory.mayBeKept('vitalik.eth', 2000)).toBe(false)
    expect(memory.mayBeKept('vitalik.eth', 1999)).toBe(false)
  })

  it('reads a host in any case, and keeps no more than the cap, the oldest dropped first', () => {
    const { memory, router } = memoryOf()
    memory.consulted('Vitalik.ETH')
    for (let i = 0; i < MAX_REMEMBERED_HOSTS; i += 1) memory.consulted(`host${i}.eth`)
    moved(router, '.eth')
    expect(memory.mayBeKept('vitalik.eth', 2000)).toBe(false)
    expect(memory.mayBeKept(`host${MAX_REMEMBERED_HOSTS - 1}.ETH`, 2000)).toBe(true)
  })
})
