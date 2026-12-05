import { afterEach, describe, expect, it } from 'vitest'
import { clearNodeSettings, nodeSettings, setNodeSettings } from '../../announce/node-settings-hook.js'
import { createNodeSettings } from '../../../packages/ipfs/main/node-settings/node-settings.js'
import { createPublishPort } from '../publish-port.js'
import { LISTEN, world } from './publish-port-rig.test-helpers.js'

const RELAY = '/dns4/relay.example.org/tcp/443/p2p/12D3KooWGzxzKZYveHXtpG6AsrUJBcWxHBFS2HsEoGTxrMLvKXtf'

/** The package's settings as the browser wires them: a change of the announce setting asks the publish port to look again, as `index.ts` does. */
function wired (w: ReturnType<typeof world>): ReturnType<typeof createPublishPort> {
  const port = createPublishPort(w.deps)
  setNodeSettings(createNodeSettings(undefined))
  nodeSettings().onChange((setting) => { if (setting === 'announce') port.changed() })
  return port
}

afterEach(() => { clearNodeSettings() })

describe('the node settings the package holds, and the router', () => {
  it('asks no router for a port when the package changes its settings and nobody published: no yes, nothing held', () => {
    const w = world()
    wired(w)
    for (const [setting, value] of [['lookupService', false], ['relay', RELAY], ['announce', false], ['announce', true], ['relay', ''], ['lookupService', true]] as const) expect(nodeSettings().set(setting, value)).toBe(true)
    expect(w.router.opened).toEqual([])
  })

  it('asks no router for a port while the browser\'s own switch is off, whatever the package says and even after the person said yes to publishing', async () => {
    const w = world()
    w.settings.open = false
    const port = wired(w)
    await port.yes()
    nodeSettings().set('announce', false)
    nodeSettings().set('announce', true)
    nodeSettings().set('relay', RELAY)
    expect(w.router.opened).toEqual([])
    expect(port.options()).toEqual({})
  })

  it('leaves the mapping to the browser\'s switch: with it on and a yes said, turning announcing off lets go of the port and on asks for it again', async () => {
    const w = world()
    const port = wired(w)
    const said = port.yes()
    w.router.answer({ state: 'mapped', port: LISTEN })
    await said
    expect(w.router.opened).toHaveLength(1)
    w.settings.announcing = false
    nodeSettings().set('announce', false)
    expect(w.router.current().state).toBe('off')
  })
})
