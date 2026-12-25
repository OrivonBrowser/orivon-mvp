import { describe, expect, it } from 'vitest'
import { HELIOS_DECLARATION } from '../declaration.js'
import { ETHEREUM_ENDPOINTS } from '../endpoints.js'
import { HELIOS_ABOUT_PAGE } from '../pages.js'
import { CARRY_KEY, GNOSIS_SETTINGS_KEY, ORIVON_SERVERS, SETTINGS_KEY, isOrivonsChoice, settingsKeyOf, ServersWaiting, effectiveServers, holdsSettings, parseSettings, readCarryNote, readSettings, sameServers, saveSettings } from '../servers.js'
import { addressProblem, isReached, isThisComputer, settingsProblem } from '../server-checks.js'

function memory (): Pick<Storage, 'getItem' | 'setItem'> & { readonly values: Map<string, string> } {
  const values = new Map<string, string>()
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } }
}

const own = { choice: 'custom' as const, rpcs: 'https://rpc.example.com/key\nhttps://two.example.org', beacon: 'https://beacon.example.com/', pending: [] }

describe('the settings the page keeps', () => {
  it('reads Orivon\'s servers from nothing, and from any text that is not the settings', () => {
    expect(parseSettings(null)).toEqual(ORIVON_SERVERS)
    for (const text of ['', 'not json', '[]', '{}', '{"choice":"other","rpcs":"","beacon":"","pending":[]}', '{"choice":"custom","rpcs":1,"beacon":"","pending":[]}', '{"choice":"custom","rpcs":"","beacon":"","pending":["x"]}']) {
      expect(parseSettings(text)).toEqual(ORIVON_SERVERS)
    }
  })

  it('saves the settings in one write, and reads back what was saved', () => {
    const storage = memory()
    expect(holdsSettings(storage)).toBe(false)
    saveSettings(storage, own)
    expect([...storage.values.keys()]).toEqual([SETTINGS_KEY])
    expect(holdsSettings(storage)).toBe(true)
    expect(readSettings(storage)).toEqual(own)
  })

  it('reads the carry\'s note only when it is one', () => {
    const storage = memory()
    expect(readCarryNote(storage)).toBeUndefined()
    storage.values.set(CARRY_KEY, JSON.stringify({ state: 'carried', skipped: ['https://192.168.1.20:8545'] }))
    expect(readCarryNote(storage)).toEqual({ state: 'carried', skipped: ['https://192.168.1.20:8545'] })
    storage.values.set(CARRY_KEY, JSON.stringify({ state: 'carried', skipped: [1] }))
    expect(readCarryNote(storage)).toBeUndefined()
    storage.values.set(CARRY_KEY, '{')
    expect(readCarryNote(storage)).toBeUndefined()
  })
})

describe('the servers a client asks', () => {
  it('asks Orivon\'s with the choice of Orivon\'s servers, whatever text the fields hold', () => {
    const asked = effectiveServers({ ...own, choice: 'orivon' }, ETHEREUM_ENDPOINTS)
    expect(asked).toMatchObject({ executionRpcs: ETHEREUM_ENDPOINTS.executionRpcs, consensusRpc: ETHEREUM_ENDPOINTS.consensusRpc, checkpointBeaconApis: ETHEREUM_ENDPOINTS.checkpointBeaconApis, own: { execution: false, consensus: false } })
  })

  it('asks the person\'s servers in place of Orivon\'s for the field they fill, never added to them', () => {
    const asked = effectiveServers(own, ETHEREUM_ENDPOINTS)
    expect(asked.executionRpcs).toEqual(['https://rpc.example.com/key', 'https://two.example.org'])
    expect(asked.own).toEqual({ execution: true, consensus: true })
    // The trailing slash is dropped, and the person's beacon server is the only voice for a checkpoint.
    expect(asked.consensusRpc).toBe('https://beacon.example.com')
    expect(asked.checkpointBeaconApis).toEqual(['https://beacon.example.com'])
  })

  it('keeps Orivon\'s servers for a field the person left empty', () => {
    const onlyExecution = effectiveServers({ ...own, beacon: '' }, ETHEREUM_ENDPOINTS)
    expect(onlyExecution.consensusRpc).toBe(ETHEREUM_ENDPOINTS.consensusRpc)
    expect(onlyExecution.checkpointBeaconApis).toEqual(ETHEREUM_ENDPOINTS.checkpointBeaconApis)
    expect(onlyExecution.own).toEqual({ execution: true, consensus: false })
    const onlyBeacon = effectiveServers({ ...own, rpcs: '  ' }, ETHEREUM_ENDPOINTS)
    expect(onlyBeacon.executionRpcs).toEqual(ETHEREUM_ENDPOINTS.executionRpcs)
    expect(onlyBeacon.own).toEqual({ execution: false, consensus: true })
  })

  it("asks Orivon's servers for logs only beside its own execution servers, never beside ones the person named, and lists them on its page", () => {
    expect(effectiveServers(ORIVON_SERVERS, ETHEREUM_ENDPOINTS).logRpcs).toEqual(ETHEREUM_ENDPOINTS.logRpcs)
    expect(effectiveServers({ ...own, rpcs: '' }, ETHEREUM_ENDPOINTS).logRpcs).toEqual(ETHEREUM_ENDPOINTS.logRpcs)
    expect(effectiveServers(own, ETHEREUM_ENDPOINTS).logRpcs).toBeUndefined()
    // The system's proxy is given a name only where the grant holds that very name, and the person reads who is asked.
    for (const url of ETHEREUM_ENDPOINTS.logRpcs) {
      expect(HELIOS_DECLARATION.capabilities?.net?.https?.connect).toContain(`${new URL(url).hostname}:443`)
      expect(HELIOS_ABOUT_PAGE).toContain(new URL(url).host)
    }
  })

  it('asks nothing while a field the person filled has no address, and says what to do without naming an address', () => {
    for (const pending of [['execution'], ['beacon'], ['execution', 'beacon']] as const) {
      expect(() => effectiveServers({ ...own, pending }, ETHEREUM_ENDPOINTS)).toThrow(ServersWaiting)
    }
    expect(() => effectiveServers({ ...own, pending: ['beacon'] }, ETHEREUM_ENDPOINTS)).toThrow(/choose servers on the Helios page/)
  })

  it('says whether two choices ask the same servers in the same order', () => {
    const a = effectiveServers(own, ETHEREUM_ENDPOINTS)
    expect(sameServers(a, effectiveServers(own, ETHEREUM_ENDPOINTS))).toBe(true)
    expect(sameServers(a, effectiveServers({ ...own, rpcs: 'https://two.example.org\nhttps://rpc.example.com/key' }, ETHEREUM_ENDPOINTS))).toBe(false)
    expect(sameServers(a, effectiveServers({ ...own, beacon: '' }, ETHEREUM_ENDPOINTS))).toBe(false)
  })
})

describe('what the package reaches', () => {
  it('reaches this computer on any scheme and port, and the internet only over https on the usual port', () => {
    for (const address of ['http://127.0.0.1:8545', 'https://localhost:8545', 'http://[::1]:8545', 'https://rpc.example.com/key', 'https://rpc.example.com:443']) expect(isReached(address), address).toBe(true)
    for (const address of ['http://192.168.1.20:8545', 'https://10.0.0.4', 'http://rpc.example.com', 'https://rpc.example.com:8545', 'https://nas.local', 'not an address']) expect(isReached(address), address).toBe(false)
  })

  it('names this computer as localhost or a loopback literal', () => {
    expect(isThisComputer('localhost')).toBe(true)
    expect(isThisComputer('[::1]')).toBe(true)
    expect(isThisComputer('192.168.1.20')).toBe(false)
  })

  it('refuses a server on a home network with a sentence that holds no part of the address', () => {
    const problem = addressProblem('http://192.168.1.20:8545/secret-key-123', 'execution') as string
    expect(problem).toMatch(/home network cannot be reached/)
    expect(problem).not.toContain('192.168')
    expect(problem).not.toContain('secret')
    expect(addressProblem('https://rpc.example.com/key', 'execution')).toBeUndefined()
  })

  it('checks a list the way the settings do: at most four, none twice, each an address, and a beacon with no query', () => {
    expect(settingsProblem('', '')).toBeUndefined()
    expect(settingsProblem('https://a.example.com\nhttps://b.example.com', 'https://beacon.example.com')).toBeUndefined()
    expect(settingsProblem('https://a.example.com\nhttps://a.example.com/', '')).toBe('An address is listed twice.')
    expect(settingsProblem(['a', 'b', 'c', 'd', 'e'].map((name) => `https://${name}.example.com`).join('\n'), '')).toMatch(/At most 4/)
    expect(settingsProblem('nonsense', '')).toMatch(/not an address/)
    expect(settingsProblem('', 'https://beacon.example.com/?key=1')).toMatch(/\?/)
  })
})

describe('the choice of each chain', () => {
  it('keeps Ethereum\'s and Gnosis Chain\'s choices apart: a save for one is never read for the other', () => {
    const storage = memory()
    saveSettings(storage, own, 'gnosis')
    expect([...storage.values.keys()]).toEqual([GNOSIS_SETTINGS_KEY])
    expect(readSettings(storage, 'gnosis')).toEqual(own)
    expect(readSettings(storage)).toEqual(ORIVON_SERVERS)
    expect(holdsSettings(storage)).toBe(false)
    expect(holdsSettings(storage, 'gnosis')).toBe(true)
    expect(settingsKeyOf('ethereum')).toBe(SETTINGS_KEY)
  })

  it('takes Orivon\'s servers and nothing waiting for no choice at all', () => {
    expect(isOrivonsChoice(ORIVON_SERVERS)).toBe(true)
    expect(isOrivonsChoice(own)).toBe(false)
    expect(isOrivonsChoice({ ...ORIVON_SERVERS, pending: ['execution'] })).toBe(false)
  })
})
