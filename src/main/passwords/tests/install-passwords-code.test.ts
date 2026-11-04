import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { createStandardsService } from '../../standards/standards-service.js'
import { PASSWORDS_CODE, VAULT_ENTRY_ID } from '../../integrations/builtins/passwords.js'
import { installPasswordsCode } from '../install-passwords-code.js'
import { memoryVault } from '../vault.js'
import { SITE } from './vault-code-rig.js'

const never = new AbortController().signal

function rig (state: string) {
  const standards = createStandardsService({ now: Date.now })
  const row = { id: VAULT_ENTRY_ID, state }
  const ctx = { app: { getPath: () => join(tmpdir(), 'orivon-no-profile') }, standards, integrations: { entries: () => [row], onChange: () => () => undefined } } as unknown as SubsystemContext
  const vault = memoryVault('ready')
  installPasswordsCode(ctx, vault)
  const call = async (fn: string, args: readonly unknown[]): Promise<unknown> => await standards.router.callInternal('internal:passwords', PASSWORDS_CODE, fn, args, { signal: never })
  return { vault, row, call }
}

describe('the switch on the saved-passwords Account', () => {
  it('lists and reveals while the row is on', async () => {
    const { vault, call } = rig('on')
    const login = await vault.save({ origin: SITE, username: 'ada', password: 'pw' })
    expect(await call('listForSite', [SITE])).toHaveLength(1)
    const [listed] = await call('listForSite', [SITE]) as Array<{ accountId: string }>
    expect(await call('reveal', [listed?.accountId, SITE, login?.id])).not.toBeNull()
  })

  it('lists nothing and reveals nothing once the row is off, read at each call', async () => {
    const { vault, row, call } = rig('on')
    const login = await vault.save({ origin: SITE, username: 'ada', password: 'pw' })
    const [listed] = await call('listForSite', [SITE]) as Array<{ accountId: string }>
    row.state = 'off'
    expect(await call('listForSite', [SITE])).toEqual([])
    await expect(call('reveal', [listed?.accountId, SITE, login?.id])).rejects.toMatchObject({ code: 'denied' })
  })
})
