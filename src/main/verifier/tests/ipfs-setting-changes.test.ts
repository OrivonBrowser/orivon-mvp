import { describe, expect, it } from 'vitest'
import { createIpfsSettingChanges } from '../ipfs-setting-changes.js'

function changes () {
  const calls: string[] = []
  const subject = createIpfsSettingChanges({
    ipfsNode: { reconsider: () => { calls.push('ipfs.reconsider') }, recycle: () => { calls.push('ipfs.recycle') } },
    idleHost: () => { calls.push('idle') },
    changed: () => { calls.push('changed') }
  })
  return { subject, calls }
}

describe('createIpfsSettingChanges', () => {
  it('makes the IPFS node read its switch again and sleeps the host when the source changes', () => {
    const { subject, calls } = changes()
    subject('source')
    expect(calls).toEqual(['ipfs.reconsider', 'ipfs.recycle', 'idle', 'changed'])
  })

  it('recycles only the node, and never sleeps the host, for the settings that decide its arguments', () => {
    for (const setting of ['relay', 'lookupService', 'announce'] as const) {
      const { subject, calls } = changes()
      subject(setting)
      expect(calls, setting).toEqual(['ipfs.recycle', 'changed'])
    }
  })
})
