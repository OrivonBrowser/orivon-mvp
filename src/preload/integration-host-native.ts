// The isolated-world half of `orivonIntegration.native` in the host of an integration whose declaration names programs. It speaks the control
// envelope on the host's own channel, and the browser answers it for the integration that host runs for. The main world gets closures only
// (integration-host-native-world.ts). Every call rejects with a plain object carrying the code, which survives the bridge.
import { INTEGRATION_HOST_NATIVE_CHANNEL, NO_BUDGET } from '../main/channels.js'
import { callOn, TIMEOUT_MS } from './surface/control-call.js'

export interface HostNativeBridge {
  readonly connect: (options: { program: unknown, command: unknown, slots?: unknown }) => Promise<{ readonly id: string }>
  readonly read: (id: string) => Promise<{ readonly lines?: readonly string[], readonly end?: { readonly code: number | null, readonly errors: string } }>
  readonly wait: (id: string) => Promise<{ readonly code: number | null, readonly errors: string }>
  readonly send: (id: string, line: string) => Promise<void>
  readonly close: (id: string) => Promise<void>
}

export function createHostNativeBridge (): HostNativeBridge {
  return {
    connect: async (options) => await callOn<{ readonly id: string }>(INTEGRATION_HOST_NATIVE_CHANNEL, 'native.connect', options, TIMEOUT_MS.net),
    // A read and the wait for the end last as long as the program does.
    read: async (id) => await callOn(INTEGRATION_HOST_NATIVE_CHANNEL, 'native.read', { id }, NO_BUDGET),
    wait: async (id) => await callOn(INTEGRATION_HOST_NATIVE_CHANNEL, 'native.wait', { id }, NO_BUDGET),
    send: async (id, line) => { await callOn(INTEGRATION_HOST_NATIVE_CHANNEL, 'native.send', { id, line }, TIMEOUT_MS.net) },
    close: async (id) => { await callOn(INTEGRATION_HOST_NATIVE_CHANNEL, 'native.close', { id }, TIMEOUT_MS.net) }
  }
}
