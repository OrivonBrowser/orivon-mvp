// The stamp of a site's space is handed to an integration for a call that keeps something: the keep is recorded first, so Delete finds the site again and lets go of what the integration kept for it.
import { describe, expect, it, vi } from 'vitest'
import type { HostSupervisor } from '../host-supervisor.js'
import { ListeningGate } from '../listening-gate.js'
import { createVerifierRequests } from '../verifier-requests.js'

function requestsWith (noteKept: (principal: string) => void): ReturnType<typeof createVerifierRequests> {
  const gate = new ListeningGate(10_000)
  gate.starting()
  return createVerifierRequests({
    startHost: () => {}, listeningGate: gate, supervisor: () => ({ request: vi.fn() }) as unknown as HostSupervisor, choiceOf: () => ({}),
    profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept
  })
}

describe('verifierCodePartition', () => {
  it('records the principal as one that keeps before it hands the stamp out for a keep, and for nothing else', () => {
    const noted: string[] = []
    const requests = requestsWith((principal) => { noted.push(principal) })
    const read = requests.verifierCodePartition('https://app.example', 'https://app.example')
    expect(noted).toEqual([])
    const kept = requests.verifierCodePartition('https://app.example', 'https://app.example', undefined, true)
    expect(noted).toEqual(['https://app.example'])
    expect(kept).toBe(read)
  })

  it('hands no stamp for a keep it could not record, so no keep starts that Delete could not find again', () => {
    const requests = requestsWith(() => { throw new Error('the record cannot be written') })
    expect(() => requests.verifierCodePartition('https://app.example', 'https://app.example', undefined, true)).toThrow('the record cannot be written')
    expect(() => requests.verifierCodePartition('https://app.example', 'https://app.example')).not.toThrow()
  })
})
