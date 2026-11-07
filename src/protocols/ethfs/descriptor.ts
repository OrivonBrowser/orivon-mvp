import { describeProtocol } from '../protocol.js'

/** `eth://0x<pointer>`: an EthFS file, named by the address its File is stored at on Ethereum. */
export const ETHFS = describeProtocol({
  id: 'ethfs',
  schemes: ['eth'],
  topLevelDomains: [],
  followsNames: false,
  loadingScreen: { title: 'Loading from Ethereum', detail: 'Every byte is checked against the address that names it before it is shown.' }
})
