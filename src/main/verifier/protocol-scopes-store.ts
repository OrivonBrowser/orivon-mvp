// The one table of the schemes sites serve for the pages they open: the request stamp reads it, the address table claims from it, and main answers the
// host's calls to a row through it. One for the process, as `document-loads-store.ts` has one for the tabs' documents.
import { randomBytes } from 'node:crypto'
import { createProtocolScopes } from '../../integrations/protocol-scopes.js'

export const protocolScopes = createProtocolScopes({
  token: () => randomBytes(16).toString('base64url'),
  handle: () => `s${randomBytes(6).toString('hex')}`
})
