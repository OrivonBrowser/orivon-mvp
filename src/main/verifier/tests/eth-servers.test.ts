import { afterEach, describe, expect, it } from 'vitest'
import { forgetSecrets, noteSecret, scrub } from '../../diagnostics/secret-scrub.js'
import { noteEthSecrets } from '../eth-servers.js'
import type { EthServerValues } from '../eth-servers.js'

const KEY = 'FAKE-KEY-0123456789abcdef'
const INFURA = `https://mainnet.infura.io/v3/${KEY}`
const LOCAL = `http://127.0.0.1:8545/v3/${KEY}`
const HOME = 'http://192.168.1.20:8545'

const own = (rpcs: string, beacon = ''): EthServerValues => ({ choice: 'custom', rpcs, beacon })
const orivon: EthServerValues = { choice: 'orivon', rpcs: INFURA, beacon: 'https://beacon.example.com' }

describe('noteEthSecrets', () => {
  function noted (values: EthServerValues): Array<[string, string]> {
    const seen: Array<[string, string]> = []
    noteEthSecrets(values, (secret, shown) => { seen.push([secret, shown]) })
    return seen
  }

  it('notes nothing for Orivon\'s servers, which hold no key', () => {
    expect(noted(orivon)).toEqual([])
  })

  it('notes every part of the person\'s addresses that would give a key away, each with what shows in its place', () => {
    const seen = noted(own(INFURA, `https://beacon.example.com/${KEY}2`))
    expect(seen).toContainEqual([INFURA, 'https://mainnet.infura.io/••••'])
    expect(seen).toContainEqual([`/v3/${KEY}`, '••••'])
    expect(seen).toContainEqual([KEY, '••••'])
    expect(seen).toContainEqual([`https://beacon.example.com/${KEY}2`, 'https://beacon.example.com/••••'])
  })

  it('shows an address typed with a trailing slash masked too, however the log spells it', () => {
    const seen = noted(own(`${INFURA}/`))
    expect(seen).toContainEqual([`${INFURA}/`, 'https://mainnet.infura.io/••••'])
    expect(seen).toContainEqual([INFURA, 'https://mainnet.infura.io/••••'])
  })

  it('notes a local address with a key too, and a plain one not at all', () => {
    expect(noted(own(LOCAL))).toContainEqual([LOCAL, 'http://127.0.0.1:8545/••••'])
    expect(noted(own(HOME))).toEqual([])
  })

  describe('an address with an ordinary path, such as a public server\'s', () => {
    afterEach(() => { forgetSecrets() })
    const ANKR = 'https://rpc.ankr.com/eth'

    it('notes the address and not the path, which a key is not', () => {
      const seen = noted(own(ANKR))
      expect(seen).toEqual([[ANKR, 'https://rpc.ankr.com/••••']])
    })

    it('leaves the lines about other servers readable once it is noted', () => {
      noteEthSecrets(own(ANKR), noteSecret)
      const line = 'GET https://ethereum-beacon-api.publicnode.com/eth/v1/beacon/headers/finalized failed; fallback https://eth.drpc.org; /ethers/lib'
      expect(scrub(line)).toBe(line)
      expect(scrub(`fetch ${ANKR} failed`)).toBe('fetch https://rpc.ankr.com/•••• failed')
    })
  })
})
