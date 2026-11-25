import { describe, expect, it } from 'vitest'
import { createNodeSettingChanges } from '../node-setting-changes.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'

function changes () {
  const calls: string[] = []
  const sent: ToHost[] = []
  let lookupService = true
  let keepReadNames = true
  let keepAnnounced = true
  const node = (name: string) => ({ reconsider: () => { calls.push(`${name}.reconsider`) }, recycle: () => { calls.push(`${name}.recycle`) } })
  const subject = createNodeSettingChanges({
    nodes: new Map([['swarm', node('swarm')], ['ipfs', node('ipfs')]]),
    ipfsNode: node('ipfs'),
    swarmNode: node('swarm'),
    idleHost: () => { calls.push('idle') },
    send: (message) => { sent.push(message) },
    changed: () => { calls.push('changed') },
    lookupService: () => lookupService,
    keepReadNames: () => keepReadNames,
    keepAnnounced: () => keepAnnounced
  })
  return { subject, calls, sent, set: (next: { lookupService?: boolean, keepReadNames?: boolean, keepAnnounced?: boolean }) => { lookupService = next.lookupService ?? lookupService; keepReadNames = next.keepReadNames ?? keepReadNames; keepAnnounced = next.keepAnnounced ?? keepAnnounced } }
}

describe('createNodeSettingChanges', () => {
  it('puts the host to sleep and recycles every node when the tunnel default changes', () => {
    const { subject, calls } = changes()
    subject.tunnelDefaultChanged()
    expect(calls).toEqual(['idle', 'swarm.recycle', 'ipfs.recycle', 'changed'])
  })

  it('makes the IPFS node read its switch again and sleeps the host when the source changes', () => {
    const { subject, calls, sent } = changes()
    subject.ipfsSettingsChanged('source')
    expect(calls).toEqual(['ipfs.reconsider', 'ipfs.recycle', 'idle', 'changed'])
    expect(sent).toEqual([])
  })

  it('recycles only the node for the settings that decide its arguments, and tells the host the lookup service as it is now', () => {
    const { subject, calls, sent, set } = changes()
    subject.ipfsSettingsChanged('relay')
    expect(calls).toEqual(['ipfs.recycle', 'changed'])
    set({ lookupService: false })
    subject.ipfsSettingsChanged('lookupService')
    expect(sent).toEqual([{ type: 'ipfs-lookup', allowed: false }])
  })

  it('tells the host which names to keep and stops nothing when that setting changes', () => {
    const { subject, calls, sent, set } = changes()
    set({ keepReadNames: false })
    subject.ipfsSettingsChanged('names')
    expect(sent).toEqual([{ type: 'ipfs-keep-names', on: false }])
    expect(calls).toEqual([])
  })

  it('tells the host whether the names sites keep are put again before the node starts again when announcing changes', () => {
    const { subject, calls, sent, set } = changes()
    set({ keepAnnounced: false })
    subject.ipfsSettingsChanged('announce')
    expect(sent).toEqual([{ type: 'ipfs-site-names', on: false }])
    expect(calls).toEqual(['ipfs.recycle', 'changed'])
  })

  it('makes the Swarm node read its switch again and sleeps the host when it is switched', () => {
    const { subject, calls } = changes()
    subject.swarmSettingChanged()
    expect(calls).toEqual(['swarm.reconsider', 'idle', 'changed'])
  })
})
