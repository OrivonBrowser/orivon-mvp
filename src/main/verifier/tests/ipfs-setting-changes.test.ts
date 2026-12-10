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
})
