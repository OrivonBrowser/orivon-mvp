// The utility-process entry of every local node. The node is WebAssembly: it
// reaches only the imports node-net.ts and node-fs.ts hand it, and a crash or
// a trap here ends this process, never the shell or the verifier host. The
// kind to run comes in the start message's config (kinds.ts). Started and
// restarted by src/main/verifier/ (local-node-controller.ts).

import { kindNamed } from './kinds.js'
import { waitForSlowConnects } from '../slow-connects.js'
import { systemRoots } from '../system-roots.js'
import { startNode } from './service.js'
import { envName, failure } from './protocol.js'
import type { FromNode, ToNode } from './protocol.js'
import { createParentRouteSource } from './route-source.js'
import { createParentWaySource } from './way-source.js'
import { createParentSignIn } from './node-sign-in.js'

function post (message: FromNode): void {
  process.parentPort.postMessage(message)
}

function main (): void {
  waitForSlowConnects()
  // Read while the node compiles; the start waits for it before the node's first name is looked up.
  const roots = systemRoots.trust()
  process.on('unhandledRejection', (reason) => {
    post(failure('run', reason instanceof Error ? reason.message : String(reason)))
  })
  let started = false
  let clockLeadMs = 0
  const routeListeners: Array<(message: ToNode) => void> = []
  const channel = { post, listen: (listener: (message: ToNode) => void) => { routeListeners.push(listener) } }
  const route = createParentRouteSource(channel)
  const ways = createParentWaySource(channel)
  const signIn = createParentSignIn(channel)
  process.parentPort.on('message', (event) => {
    const message = event.data as ToNode
    if (message.type === 'route' || message.type === 'way' || message.type === 'sign-in' || message.type === 'sign-in-renew' || message.type === 'route-reset') {
      for (const listener of routeListeners) listener(message)
      return
    }
    if (message.type === 'clock') {
      clockLeadMs = message.leadMs
      return
    }
    if (message.type !== 'start' || started) return
    started = true
    clockLeadMs = message.config.clockLeadMs ?? 0
    const kind = kindNamed(message.config.kind)
    if (kind === undefined) {
      post(failure('start', `this build has no local node named ${JSON.stringify(message.config.kind)}`))
      return
    }
    const log = process.env[envName(kind.name, 'LOG')] === '1'
    startNode(kind, message.config, { post, route, ways, signIn, extraRoots: async () => await roots, clockLead: () => clockLeadMs, ...(log ? { onLog: (line: string) => { console.log(`[${kind.name}] ${line}`) } } : {}) }).catch(() => {
      // startNode posts the reason of every setup failure before it rethrows.
    })
  })
}

main()
