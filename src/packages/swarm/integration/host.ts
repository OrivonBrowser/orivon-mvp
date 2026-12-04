// The Swarm node's hidden page, as the browser serves it from the files it ships: the node runs in this page, started by the first call that needs it and stopped after ten minutes with
// none. Its sockets are `orivonIntegration.net`, its files this page's own storage, its chain the package's own call of `GNOSIS_NET_0_1`.
import type { CodeHandle, OrivonIntegrationHost } from '../../../contracts/index.js'
import manifest from '../../../../resources/swarm-node/swarm-node.json'
import { SWARM_CHAIN_CODE } from './declaration.js'
import { keptKeyFor } from '../node/keystore.js'
import { keySecretOf } from '../node/secret.js'
import { createCheckedReader } from './checked-bytes.js'
import { createNodeLifecycle } from './lifecycle.js'
import { keptInStorage, startSwarmNode } from './node-page.js'
import { createPageFiles } from './page-fs.js'
import type { PageNet } from './page-net.js'
import { createIdbStore } from './page-store.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
const net = surface.net as PageNet | undefined
if (net === undefined) throw new Error('the Swarm node needs the sockets its grants give it')

const read = createCheckedReader(manifest.files, async (file) => new Uint8Array(await (await fetch(new URL(`/${file}`, location.href))).arrayBuffer()))

/** Where the sealed password is kept between starts. */
const cipher = { get: () => window.localStorage.getItem('key-secret'), set: (value: string) => { window.localStorage.setItem('key-secret', value) } }

const lifecycle = createNodeLifecycle({
  start: async () => {
    const store = createIdbStore('swarm-node')
    const { secret, address } = await keptKeyFor(store, await keySecretOf(surface.secrets, cipher))
    return await startSwarmNode({
      net,
      files: await createPageFiles(store, { keep: keptInStorage }),
      secret,
      wallet: () => address,
      read,
      call: async (code, fn, args) => {
        const handle: CodeHandle | null = await surface.use(code as typeof SWARM_CHAIN_CODE)
        const member = handle?.[fn]
        if (member === undefined) throw surface.unavailable('the chain is not available')
        return await member(...args)
      },
      onState: (state) => {
        if (state.state === 'failed') surface.condition('node', state.reason.slice(0, 80))
        else surface.condition('node')
      }
    })
  }
})

/** Wakes the node. The reads the package answers through it are provided with them; until then a call only starts the node and is answered `unavailable`. */
surface.provide('SWARM_0_1', {
  get: async () => {
    await lifecycle.ensure()
    lifecycle.touch()
    throw surface.unavailable('the Swarm node is starting')
  }
})
