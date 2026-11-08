import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { REVOCATION_FORMAT } from '../../../integrations/revocations.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { RegistryStore } from '../../integrations/registry-store.js'
import { setPrivateWindows } from '../../../integrations/registry-edit.js'
import { ORIGIN, builtIn, installed, resolverDeclaration, seeded } from '../../integrations/tests/support.js'
import { copyPrivateIntegrations } from '../../launch/private-integrations.js'
import { setLaunchRules } from '../launch-rules.js'

const PORT = 41_234
const HERMETIC = 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
/** The clauses `composeResolverRules` puts last, after whatever the command line already carried: every onion name is not found. */
const ONION = ['MAP *.onion ~NOTFOUND', 'MAP *.onion. ~NOTFOUND', 'MAP onion ~NOTFOUND']

function profileWith (...rows: Array<Parameters<typeof installed>>): string {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-launch-'))
  const entries = seeded(builtIn('ens', 'name-resolution', '.eth'), ...rows.map((row) => installed(...row)))
  new RegistryStore(userData, { writable: true, log: () => {} }).save([], entries)
  return userData
}

interface Launch {
  readonly switches: Map<string, string>
  readonly addresses: ProtocolAddresses
  readonly env: Record<string, string | undefined>
}

function launch (userData: string, existing = HERMETIC): Launch {
  const switches = new Map<string, string>()
  const app = { getPath: () => userData, commandLine: { getSwitchValue: () => existing, appendSwitch: (name: string, value?: string) => { switches.set(name, value ?? '') } } }
  const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
  const env: Record<string, string | undefined> = { http_proxy: 'http://127.0.0.1:3128' }
  setLaunchRules(app as unknown as Parameters<typeof setLaunchRules>[0], { addresses, port: () => PORT, env })
  return { switches, addresses, env }
}

const rulesOf = (run: Launch): string => run.switches.get('host-resolver-rules') ?? ''

describe('the rules a launch sets', () => {
  it('map an installed namespace to the verifier with the built-in ones, before the rules the command line already carried', () => {
    const run = launch(profileWith([resolverDeclaration('fixture', ['.fixturens']), '.fixturens']))
    expect(rulesOf(run)).toBe(`MAP *.eth 127.0.0.1:${String(PORT)},MAP *.fixturens 127.0.0.1:${String(PORT)},MAP *.orivon 127.0.0.1:${String(PORT)},MAP *.localhost 127.0.0.1,${HERMETIC},${ONION.join(',')}`)
    expect(run.addresses.routesToVerifier('site.fixturens')).toBe(true)
    expect(run.addresses.learnedNamespaces()).toEqual(['.fixturens'])
  })

  it('keep a proxy of the environment from every name they map, the installed namespaces among them', () => {
    const run = launch(profileWith([resolverDeclaration('fixture', ['.fixturens']), '.fixturens']))
    expect(run.env['no_proxy']).toBe('.eth,.fixturens,.orivon')
    expect(run.env['NO_PROXY']).toBe('.eth,.fixturens,.orivon')
    expect(run.env['http_proxy']).toBe('http://127.0.0.1:3128')
  })

  it('are the built-in ones alone when the profile holds no resolver', () => {
    const run = launch(profileWith())
    expect(rulesOf(run)).toBe(`MAP *.eth 127.0.0.1:${String(PORT)},MAP *.orivon 127.0.0.1:${String(PORT)},MAP *.localhost 127.0.0.1,${HERMETIC},${ONION.join(',')}`)
    expect(run.addresses.learnedNamespaces()).toEqual([])
  })

  it('read the copies a private session was given as they read a profile, and an empty folder as none', () => {
    const run = launch(mkdtempSync(join(tmpdir(), 'orivon-launch-')))
    expect(run.addresses.learnedNamespaces()).toEqual([])
    expect(rulesOf(run)).toContain('MAP *.eth')
  })

  it('learn in a private session only the namespaces of the resolvers allowed in private windows', () => {
    const home = mkdtempSync(join(tmpdir(), 'orivon-launch-'))
    const added = seeded(builtIn('ens', 'name-resolution', '.eth'), installed(resolverDeclaration('shown', ['.sol']), '.sol'), installed(resolverDeclaration('hidden', ['.bonk']), '.bonk'))
    const allowed = setPrivateWindows(added, `${ORIGIN}#shown`, true)
    if (!allowed.ok) throw new Error('refused')
    new RegistryStore(home, { writable: true, log: () => {} }).save([], allowed.entries)
    const privateDir = mkdtempSync(join(tmpdir(), 'orivon-launch-private-'))
    expect(copyPrivateIntegrations(home, privateDir)).toEqual([`${ORIGIN}#shown`])
    const run = launch(privateDir)
    expect(run.addresses.learnedNamespaces()).toEqual(['.sol'])
    expect(rulesOf(run)).not.toContain('*.bonk')
  })

  it('leave out what is reserved or unroutable, each on its own, and never put a clause that is not a plain mapping in the switch', () => {
    const rows = ['.com', '.lan', '.123', '.localhost', '.a-'].map((namespace, index): Parameters<typeof installed> => [resolverDeclaration(`bad${String(index)}`, [namespace]), namespace])
    const run = launch(profileWith(...rows, [resolverDeclaration('good', ['.sol']), '.sol']))
    expect(run.addresses.learnedNamespaces()).toEqual(['.sol'])
    const clauses = rulesOf(run).split(',')
    expect(clauses).toEqual([`MAP *.eth 127.0.0.1:${String(PORT)}`, `MAP *.sol 127.0.0.1:${String(PORT)}`, `MAP *.orivon 127.0.0.1:${String(PORT)}`, 'MAP *.localhost 127.0.0.1', 'MAP * ~NOTFOUND', ' EXCLUDE 127.0.0.1', ...ONION])
  })

  it('leave out a resolver the revocation list the profile holds turns off', () => {
    const sol = resolverDeclaration('sol', ['.sol'])
    const userData = profileWith([sol, '.sol'], [resolverDeclaration('bonk', ['.bonk']), '.bonk'])
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'revocations.json'), JSON.stringify({ format: REVOCATION_FORMAT, issued: new Date().toISOString(), entries: [{ kind: 'hash', value: declarationHashOf(sol), reason: 'It was withdrawn.' }] }))
    const run = launch(userData)
    expect(run.addresses.learnedNamespaces()).toEqual(['.bonk'])
    expect(rulesOf(run)).not.toContain('*.sol')
  })

  it('do not route a namespace installed during this run, nor learn one again, until the next launch', () => {
    const userData = profileWith([resolverDeclaration('fixture', ['.fixturens']), '.fixturens'])
    const run = launch(userData)
    const rules = rulesOf(run)
    const entries = seeded(builtIn('ens', 'name-resolution', '.eth'), installed(resolverDeclaration('fixture', ['.fixturens']), '.fixturens'), installed(resolverDeclaration('sol', ['.sol']), '.sol'))
    new RegistryStore(userData, { writable: true, log: () => {} }).save([], entries)
    expect(run.addresses.routesToVerifier('name.sol')).toBe(false)
    expect(run.addresses.routedSuffixes()).not.toContain('sol')
    expect(() => { run.addresses.learnNamespaces(undefined) }).toThrow(/once/)
    expect(rulesOf(run)).toBe(rules)
    expect(launch(userData).addresses.routesToVerifier('name.sol')).toBe(true)
  })
})
