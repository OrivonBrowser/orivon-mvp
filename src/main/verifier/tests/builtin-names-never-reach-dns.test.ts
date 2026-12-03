// A name a built-in protocol resolves is answered on this computer, whichever top-level domain it is under: `.og` has a built-in row of its own, as `.eth` has,
// so its group sends it to the verifier host and never to DNS while that row is on.

import { afterEach, describe, expect, it } from 'vitest'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { nameResolutionSource } from '../../integrations/builtins/name-resolution.js'
import { namesVerifierHost } from '../../route/verifier-name-guard.js'
import { BUILTIN_ROW_PROVIDERS } from '../../standards/builtin-providers/builtin-connection.js'
import { HOST_NAME_PROVIDERS } from '../../standards/builtin-providers/names.js'

afterEach(() => { NAME_ROUTER.setGroups([]) })

describe.each(['eth', 'og'])('a .%s name', (suffix) => {
  const row = (): ReturnType<typeof nameResolutionSource>[number] | undefined => nameResolutionSource().find((one) => one.key === `.${suffix}`)

  it('has a built-in row of its own, which the verifier host answers with resolvers of its own', () => {
    expect(row()?.builtIn).toBe(true)
    expect(HOST_NAME_PROVIDERS.has(BUILTIN_ROW_PROVIDERS[row()?.id ?? ''] ?? '')).toBe(true)
  })

  it('is a name the proxy guard refuses to send to a proxy while that row is on, over https or plain http, with or without the root dot', () => {
    NAME_ROUTER.setGroups([{ key: `.${suffix}`, rows: [{ kind: 'integration', id: row()?.id ?? '', state: 'on' }] }])
    for (const url of [`https://linagee.${suffix}/`, `http://linagee.${suffix}/x`, `wss://linagee.${suffix}/`, `https://linagee.${suffix}./`]) expect(namesVerifierHost(url), url).toBe(true)
  })
})

describe('the built-in protocols', () => {
  it('give every top-level domain they serve a row of its own', () => {
    for (const domain of BUILTIN_PROTOCOLS.flatMap((protocol) => protocol.topLevelDomains)) expect(nameResolutionSource().some((row) => row.key === `.${domain}`), domain).toBe(true)
  })
})
