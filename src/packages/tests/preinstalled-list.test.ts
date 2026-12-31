// What the build's list of pre-installed packages says about the packages it names: the facts a core spec on the list does not hold, because core names no package.
import { describe, expect, it } from 'vitest'
import { PREINSTALLED_PACKETS, PREINSTALLED_SITES } from '../preinstalled.js'

const listed = PREINSTALLED_PACKETS.map((packet) => packet.name)

describe('the list of pre-installed packages', () => {
  it('holds the .og package and the nodes package at the address of their names', () => {
    expect(PREINSTALLED_PACKETS.find((packet) => packet.name === 'og')?.address).toBe('og.orivon.eth')
    expect(PREINSTALLED_PACKETS.find((packet) => packet.name === 'nodes')?.address).toBe('nodes.orivon.eth')
  })

  it('lists the wallet package and the air-gapped wallet site as the build\'s own, and nothing else', () => {
    expect(PREINSTALLED_PACKETS.filter((packet) => packet.ownWallet === true).map((packet) => packet.name)).toEqual(['wallet'])
    expect(PREINSTALLED_SITES.filter((site) => site.ownWallet === true).map((site) => site.folder)).toEqual(['qr-wallet'])
  })

  it('carries NymVPN as a site of its own name, adding its one tunnel, published by the account of its parent name', () => {
    const [qr, nym] = PREINSTALLED_SITES
    expect(nym).toMatchObject({ address: 'nymvpn.orivonstack.eth', folder: 'nymvpn', ids: ['nymvpn'], publisher: qr?.publisher })
    expect(PREINSTALLED_SITES).toHaveLength(2)
  })

  it('lists the Swarm package after IPFS and before web3', () => {
    expect(listed.indexOf('ipfs')).toBeGreaterThanOrEqual(0)
    expect(listed.indexOf('ipfs')).toBeLessThan(listed.indexOf('swarm'))
    expect(listed.indexOf('swarm')).toBeLessThan(listed.indexOf('web3'))
    expect(PREINSTALLED_PACKETS.find((packet) => packet.name === 'swarm')?.address).toBe('swarm.orivon.eth')
  })
})
