import { afterEach, describe, expect, it } from 'vitest'
import { clearNodeSettings, nodeSettings, setNodeSettings } from '../node-settings-hook.js'

afterEach(() => { clearNodeSettings() })

describe('the settings core reads of the node', () => {
  it('answers the defaults until a package fills them: the lookup service on and no relay', () => {
    expect(nodeSettings().lookupService()).toBe(true)
    expect(nodeSettings().publishRelay()).toBe('')
  })

  it('answers what the package that owns them gives, and the defaults again once it is taken away', () => {
    setNodeSettings({ lookupService: () => false, publishRelay: () => '/ip4/203.0.113.1/tcp/4001' })
    expect(nodeSettings().lookupService()).toBe(false)
    expect(nodeSettings().publishRelay()).toBe('/ip4/203.0.113.1/tcp/4001')
    clearNodeSettings()
    expect(nodeSettings().lookupService()).toBe(true)
  })
})
