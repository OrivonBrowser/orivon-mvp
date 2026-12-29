// What the person reads on the package's page.
import type { NymView } from '../gui-channel.js'

export const TITLE = 'Nym mixnet'
export const INTRO = 'Nym is a mixnet: the sites it reaches see an exit address, not this computer. The websites you put on Nym share one tunnel and one exit address; each installed app has its own.'
export const STATUS_LABEL = 'Nym'
export const STATUS_HELP = 'Nym\'s gateways see this computer\'s address; what a site connects to sees only an exit address. It stops some minutes after the last site stops using it.'
export const OPEN_LABEL = 'Open mixnet tunnels'
export const OPEN_HELP = 'At most six at once. The websites you put on Nym share one, the whole browser has one while it is on Nym, and each installed app or integration that uses Nym has its own.'
export const PRIVACY_LABEL = 'Nym privacy'
export const PRIVACY_HELP = 'Balanced: uses little power. Someone watching your connection can see roughly when you are active, not what you do. Strongest: Nym\'s full protection, a steady stream of decoy traffic that hides when you are active. It uses about a third of a processor core for each open tunnel. An open tunnel is replaced once nothing is connected through it, so one that always has a connection keeps its old level.'
export const BALANCED = 'Balanced'
export const STRONGEST = 'Strongest'
export const NOT_RUNNING = 'Nym did not answer this page. Reload it, or switch Nym on in Integrations.'

export function statusWords (view: NymView): string {
  switch (view.state) {
    case 'idle': return 'Starts when a site that uses it connects.'
    case 'connecting': return 'Connecting to Nym…'
    case 'ready': return 'Nym tunnel ready'
    case 'failed': return 'Nym is not answering'
  }
}

export function openWords (view: NymView): string {
  return view.connecting === 0 ? `${String(view.open)} open` : `${String(view.open)} open, ${String(view.connecting)} connecting`
}
