import { describe, expect, it } from 'vitest'
import { createIpfsSettingChanges } from '../ipfs-setting-changes.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'

function changes () {
  const calls: string[] = []
  const sent: ToHost[] = []
  const on = { lookupService: true }
  const subject = createIpfsSettingChanges({
    ipfsNode: { reconsider: () => { calls.push('ipfs.reconsider') }, recycle: () => { calls.push('ipfs.recycle') } },
    idleHost: () => { calls.push('idle') },
    send: (message) => { sent.push(message) },
    changed: () => { calls.push('changed') },
    lookupService: () => on.lookupService
  })
  return { subject, calls, sent, set: (next: Partial<typeof on>) => { Object.assign(on, next) } }
}

describe('createIpfsSettingChanges', () => {
  it('makes the IPFS node read its switch again and sleeps the host when the source changes', () => {
    const { subject, calls, sent } = changes()
    subject('source')
    expect(calls).toEqual(['ipfs.reconsider', 'ipfs.recycle', 'idle', 'changed'])
    expect(sent).toEqual([])
  })

  it('recycles only the node for the settings that decide its arguments, and tells the host the lookup service as it is now', () => {
    const { subject, calls, sent, set } = changes()
    subject('relay')
    expect(calls).toEqual(['ipfs.recycle', 'changed'])
    set({ lookupService: false })
    subject('lookupService')
    expect(sent).toEqual([{ type: 'ipfs-lookup', allowed: false }])
  })

  it('recycles only the node, and tells the host nothing, when announcing changes', () => {
    const { subject, calls, sent } = changes()
    subject('announce')
    expect(sent).toEqual([])
    expect(calls).toEqual(['ipfs.recycle', 'changed'])
  })
})
