import { afterEach, describe, expect, it } from 'vitest'
import { clearNodeSettings, nodeSettings, setNodeSettings, watchNodeSettings } from '../node-settings-hook.js'
import type { NodeSetting, NodeSettingsPort } from '../node-settings-hook.js'

function portWith (carried: string[]): { port: NodeSettingsPort, change: (setting: NodeSetting) => void } {
  const listeners: Array<(setting: NodeSetting) => void> = []
  const port: NodeSettingsPort = {
    lookupService: () => true,
    publishRelay: () => '',
    keepAnnounced: () => true,
    set: () => true,
    onChange: (listener) => { listeners.push(listener); return () => {} },
    carryEarlier: (earlier) => { carried.push(String(earlier.get('earlier.key'))); earlier.reset('earlier.key') }
  }
  return { port, change: (setting) => { for (const listener of listeners) listener(setting) } }
}

afterEach(() => { clearNodeSettings() })

describe('the settings core reads of the node', () => {
  it('answers the defaults until a package fills them: the lookup service on, no relay, published sites kept announced', () => {
    expect(nodeSettings().lookupService()).toBe(true)
    expect(nodeSettings().publishRelay()).toBe('')
    expect(nodeSettings().keepAnnounced()).toBe(true)
    expect(nodeSettings().set('relay', '')).toBe(false)
  })

  it('hands the package the browser\'s settings once, to read and to forget, and starts nothing by it', () => {
    const carried: string[] = []
    const { port } = portWith(carried)
    setNodeSettings(port)
    const seen: string[] = []
    const reset: string[] = []
    const calls: string[] = []
    watchNodeSettings({ get: (key: string) => { seen.push(key); return 'held' }, reset: (key: string) => { reset.push(key) } } as never, { publishingChanged: () => calls.push('publishing'), portChanged: () => calls.push('port'), nodeChanged: (setting) => calls.push(setting) })
    expect(seen).toEqual(['earlier.key'])
    expect(carried).toEqual(['held'])
    expect(reset).toEqual(['earlier.key'])
    expect(calls).toEqual([])
  })

  it('applies a change the person makes in the package: a lookup service change reaches the node alone, a relay change the holds then the node, an announce change the holds, the router\'s port, then the node', () => {
    const { port, change } = portWith([])
    setNodeSettings(port)
    const calls: string[] = []
    watchNodeSettings({ get: () => undefined, reset: () => {} } as never, { publishingChanged: () => calls.push('publishing'), portChanged: () => calls.push('port'), nodeChanged: (setting) => calls.push(setting) })
    change('lookupService')
    expect(calls.splice(0)).toEqual(['lookupService'])
    change('relay')
    expect(calls.splice(0)).toEqual(['publishing', 'relay'])
    change('announce')
    expect(calls.splice(0)).toEqual(['publishing', 'port', 'announce'])
  })
})
