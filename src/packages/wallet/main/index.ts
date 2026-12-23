// The one door core uses to reach the wallet package: the listing that names its packet, for `../../preinstalled.ts`. A build lists the packet in that file and no other core
// file imports anything of the package. Nothing here is tied to Electron.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { ACCOUNT_DECLARATION_ID, BTC_CRYPTO_DECLARATION_ID, ETH_CRYPTO_DECLARATION_ID, LINKS_DECLARATION_ID, NOSTR_CRYPTO_DECLARATION_ID, WALLET_ADDRESS, WALLET_NAME } from '../integration/declaration.js'
import { LIST_IDS, LIST_STARTS } from '../integration/lists.js'
import { TRANSFER_DECLARATION_ID } from '../transfer/declaration.js'
import { DIRECT_TRANSFER_PAYMENT_CARRY } from './earlier-legs.js'

/** The wallet as a packet: its folder, the name it is added from, the declarations it adds (the Account, the Ethereum, Bitcoin and Nostr Cryptos, the row that reads `bitcoin:` links, the Address lists and the `transfer` payment integration, which also takes over the direct transfer of an earlier version), how their rows start (the four lists of networks that hold no value off, the links row the one `bitcoin:` links open in), and its publisher (`orivon.eth`'s owner, as the listing of any package under that name records it). */
export const WALLET_PACKET: PacketListing = {
  name: WALLET_NAME,
  address: WALLET_ADDRESS,
  ids: [ACCOUNT_DECLARATION_ID, ETH_CRYPTO_DECLARATION_ID, BTC_CRYPTO_DECLARATION_ID, NOSTR_CRYPTO_DECLARATION_ID, LINKS_DECLARATION_ID, ...LIST_IDS, TRANSFER_DECLARATION_ID],
  later: [TRANSFER_DECLARATION_ID],
  carries: [DIRECT_TRANSFER_PAYMENT_CARRY],
  starts: { ...LIST_STARTS, [LINKS_DECLARATION_ID]: { active: true } },
  ownWallet: true,
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
