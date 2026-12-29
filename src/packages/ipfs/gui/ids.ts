// The ids the package's own page's script finds its controls by, written once for the document (`page.ts`) and the script (`gui.ts`).

export const GUI_IDS = { servers: 'node-servers', lookup: 'node-lookup-switch', relay: 'node-relay-text', relayProblem: 'node-relay-problem', announce: 'node-keep-announced-switch', status: 'node-status' } as const

/** The pinning service's controls: the form that names one, and the lines that say which one is connected. */
export const PINNING_IDS = {
  status: 'pinning-status', form: 'pinning-form', url: 'pinning-url', gateway: 'pinning-gateway-url', token: 'pinning-token', connect: 'pinning-connect', progress: 'pinning-progress',
  connected: 'pinning-connected', host: 'pinning-host', gatewayLine: 'pinning-gateway', persistence: 'pinning-persistence', forget: 'pinning-forget', problem: 'pinning-problem',
  examples: 'pinning-examples', urlProblem: 'pinning-url-problem', gatewayProblem: 'pinning-gateway-problem', tokenProblem: 'pinning-token-problem'
} as const
