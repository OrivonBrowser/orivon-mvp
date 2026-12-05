// A page load spends nothing of the list of who read: it mounts content origins that are each their own site (`<hash>.bzz.orivon`, a name under `.eth`), so a page that frames thousands of them would fill the list for every
// site if each were recorded. A Delete retires a site's own principal whatever it read, so what a load hands is still reached.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodePartitions, MAX_KEEPING_TOTAL } from '../code-partitions.js'
import { createProfileFilesForgetter } from '../code-files-forget.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { ListeningGate } from '../listening-gate.js'
import { createVerifierRequests } from '../verifier-requests.js'

const SALT = 'ab'.repeat(32)
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('the list of who read, and a page that mounts many origins', () => {
  it('leaves a new site\'s load served after one page mounted more origins than the list holds, and a Delete still retires each origin', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-read-room-'))
    dirs.push(dir)
    const parts = new CodePartitions(dir, () => SALT)
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const requests = createVerifierRequests({
      startHost: () => {}, listeningGate: gate, supervisor: () => ({ request: vi.fn(async () => ({ ok: true })) }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => 'nym', throughTunnel: () => false,
      generationOf: (principal, profile) => parts.generationOf(principal, profile), noteKept: () => {}, noteRead: (principal) => { parts.noteRead(principal) }, partitionSalt: () => SALT
    })
    const origins = Array.from({ length: MAX_KEEPING_TOTAL + 1 }, (_, at) => `https://h${String(at)}.bzz.orivon`)
    for (const origin of origins) expect(() => requests.verifierMountSpace(origin)).not.toThrow()
    expect(() => requests.verifierMountSpace('https://new-site.example')).not.toThrow()
    expect(parts.hasRead(origins[0] ?? '')).toBe(false)
    // Delete: every origin's own principal is retired, so the next load of each is handed another space.
    const forget = createProfileFilesForgetter({ partitions: () => parts, pins: async () => { throw new Error('nothing was kept') }, unpin: async () => { throw new Error('nothing was kept') } })
    const before = origins.slice(0, 3).map((origin) => requests.verifierMountSpace(origin))
    for (const origin of origins.slice(0, 3)) await forget(origin, 'nym')
    expect(parts.generationOf(origins[0] ?? '', 'nym')).toBe(1)
    const after = origins.slice(0, 3).map((origin) => requests.verifierMountSpace(origin))
    expect(after.some((space, at) => space === before[at])).toBe(false)
  })
})
