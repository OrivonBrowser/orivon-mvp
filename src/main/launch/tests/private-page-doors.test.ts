// A private window offers the names a normal one does, or a page could tell the two apart. An installed Crypto stays out of a private session by default, so the names travel as a file.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { cryptoDeclaration, installed } from '../../integrations/tests/support.js'
import { copyPrivateIntegrations } from '../private-integrations.js'

const ORIGIN = 'https://site.example'
let root: string
let from: string
let into: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orivon-private-doors-'))
  from = join(root, 'profile')
  into = join(root, 'private')
  mkdirSync(from, { recursive: true })
  mkdirSync(into, { recursive: true })
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const open = (userData: string, privateSession = false) => createIntegrationsService({ userData, privateSession, log: () => {} })

describe('the names pages find, in a private session', () => {
  it('leaves an installed Crypto behind by default, and takes the names pages find it by all the same', () => {
    const wallet = cryptoDeclaration('wallet', ['BTC_0_1'])
    expect(integrationPrincipal(ORIGIN, wallet.id)).not.toBeNull()
    expect(open(from).install(installed(wallet, 'BTC_0_1', ORIGIN)).ok).toBe(true)
    writeFileSync(join(from, 'integrations', 'page-doors.json'), '{"version":1,"doors":[]}')

    expect(copyPrivateIntegrations(from, into, { log: () => {} })).toEqual([])
    // The session's own registry has no Crypto, so it can declare no name of its own.
    expect(open(into, true).entries().filter((entry) => entry.type === 'crypto' && !entry.builtIn)).toEqual([])
    expect(readFileSync(join(into, 'integrations', 'page-doors.json'), 'utf8')).toBe('{"version":1,"doors":[]}')
  })
})
