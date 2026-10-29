// The committed echo network component (test/apps/integrations/echo-net-component/) as the Worker's dependencies read it, and the
// far end of its sockets: a host document's session over a bridge whose sockets echo what they are written.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { jspiWebAssembly } from '../../../wasi/tests/support/jspi.js'
import { instantiateFrom } from '../../../wasi-p2/tests/support/component-fixture.js'
import { createOpfsFs } from '../../integration-opfs.js'
import type { IntegrationComponentDeps, IntegrationParent } from '../../integration-component.js'
import { createNetSession } from '../../integration-component-net.js'
import type { ComponentOutcome, ComponentStart, FromComponent, ToComponent } from '../../integration-component-protocol.js'
import type { WitValue } from '../../integration-value.js'
import { FakeDirectory } from './fake-opfs.js'
import { fakeBridge } from './fake-bridge.js'

export const ECHO_FILES = join(import.meta.dirname, '..', '..', '..', '..', '..', 'test', 'apps', 'integrations', 'echo-net-component', 'files')
export const ECHO_ORIGIN = 'https://echo-net-component.eth'
export const ECHO_CODE = 'ECHO_NET_0_1@echo-net-component.eth'
export const ECHO_GLUE = `${ECHO_ORIGIN}/node/echo-net-component.p2/echo-net-component.js`
export const ECHO_BASE = `${ECHO_ORIGIN}/node/echo-net-component.p2/`

export const echoStart = (egress: boolean, role: ComponentStart['role'] = 'provider'): ComponentStart => ({ type: 'integration-component', role, glue: ECHO_GLUE, base: ECHO_BASE, egress })

const fileAt = (url: string): Buffer => readFileSync(join(ECHO_FILES, new URL(url).pathname))

export function echoDeps (glue?: (text: string) => string): IntegrationComponentDeps {
  return {
    wasm: jspiWebAssembly,
    fs: createOpfsFs(new FakeDirectory()),
    fetchText: async (url) => glue === undefined || url !== ECHO_GLUE ? fileAt(url).toString('utf8') : glue(fileAt(url).toString('utf8')),
    fetchBytes: async (url) => {
      const bytes = fileAt(url)
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    },
    loadGlue: async (_url, text) => instantiateFrom(text, jspiWebAssembly)
  }
}

/** A Worker's far end with the browser's sockets behind it: what it posted, a way to send, and the bridge its sockets came from. */
export function echoFarEnd (): {
  parent: IntegrationParent
  posted: FromComponent[]
  send: (message: ToComponent) => void
  bridge: ReturnType<typeof fakeBridge>
  waitFor: (type: FromComponent['type']) => Promise<FromComponent>
  call: (fn: string, args: WitValue[]) => Promise<ComponentOutcome>
} {
  const posted: FromComponent[] = []
  const handlers: Array<(message: ToComponent) => void> = []
  const waiting: Array<{ type: string, resolve: (message: FromComponent) => void }> = []
  let nextCall = 0
  const bridge = fakeBridge({ echo: true })
  const session = createNetSession(bridge)
  const send = (message: ToComponent): void => { handlers.forEach((handler) => { handler(message) }) }
  const far = {
    posted,
    bridge,
    send,
    parent: {
      post: (message: FromComponent) => {
        posted.push(message)
        if (message.type === 'component-net') void session.handle(message.request).then((outcome) => { send({ type: 'component-net-reply', id: message.id, outcome }) })
        const index = waiting.findIndex((candidate) => candidate.type === message.type)
        if (index >= 0) waiting.splice(index, 1)[0]!.resolve(message)
      },
      onMessage: (handler: (message: ToComponent) => void) => { handlers.push(handler) }
    },
    waitFor: async (type: FromComponent['type']) => posted.find((message) => message.type === type) ?? await new Promise<FromComponent>((resolve) => { waiting.push({ type, resolve }) }),
    call: async (fn: string, args: WitValue[]) => {
      nextCall += 1
      const id = nextCall
      send({ type: 'component-call', id, code: ECHO_CODE, function: fn, args, context: { id: 500 + id, depth: 0, remainingMs: 8000 } })
      for (;;) {
        const found = posted.find((message) => message.type === 'component-result' && message.id === id)
        if (found?.type === 'component-result') return found.outcome
        await new Promise<void>((resolve) => { setTimeout(resolve, 5) })
      }
    }
  }
  return far
}
