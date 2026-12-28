// Dev-only: answers the passkey probe's calls from a tab's preload (src/preload/surface/webauthn-probe.ts) with the software
// authenticator in ./webauthn-probe-authenticator.ts, and hands a spec the person's pick from the autofill list on
// globalThis.__orivonDevWebauthnProbe. Compiled out unless ORIVON_ENABLE_DEV_GRANT=1 was set at build time, and inert without
// ORIVON_DEV_WEBAUTHN_PROBE=1 at launch; scripts/guards/dev-grant-absent.mjs looks for both names in an ordinary build.

import { ipcMain } from 'electron'
import { originFromSenderFrame } from '../../broker/policy/origin.js'
import { WEBAUTHN_PROBE_CHANNEL } from '../channels.js'
import { readProbeRequest, WebauthnProbeAuthenticator } from './webauthn-probe-authenticator.js'
import type { ProbeAnswer } from './webauthn-probe-authenticator.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface WebauthnProbeHandle {
  readonly choose: (credentialId?: string) => boolean
  readonly credentials: WebauthnProbeAuthenticator['list']
  readonly pending: () => number
}

declare global {
  // `var`, not `let`/`const`: TypeScript requires it for a `declare global` augmentation.
  var __orivonDevWebauthnProbe: WebauthnProbeHandle | undefined
}

const REFUSED: ProbeAnswer = { ok: false, name: 'NotAllowedError', message: 'The probe answers the top frame of a web page only.' }

export function installWebauthnProbe (env: NodeJS.ProcessEnv = process.env): void {
  if (!SEAM_ENABLED || env['ORIVON_DEV_WEBAUTHN_PROBE'] !== '1') return
  const authenticator = new WebauthnProbeAuthenticator()
  const watched = new Set<number>()
  globalThis.__orivonDevWebauthnProbe = {
    choose: (credentialId) => authenticator.choose(credentialId),
    credentials: () => authenticator.list(),
    pending: () => authenticator.pendingCount()
  }
  ipcMain.handle(WEBAUTHN_PROBE_CHANNEL, async (event, message: unknown): Promise<string> => {
    const frame = event.senderFrame
    const origin = originFromSenderFrame(frame)
    const request = readProbeRequest(message)
    if (origin === null || frame === null || frame.parent !== null || request === null) return JSON.stringify(REFUSED)
    const scope = String(event.sender.id)
    if (!watched.has(event.sender.id)) {
      watched.add(event.sender.id)
      const drop = (): void => { authenticator.dropScope(scope) }
      event.sender.on('destroyed', () => { watched.delete(event.sender.id); drop() })
      event.sender.on('did-start-navigation', (details) => { if (details.isMainFrame && !details.isSameDocument) drop() })
    }
    return JSON.stringify(await authenticator.handle(origin, request, scope))
  })
}
