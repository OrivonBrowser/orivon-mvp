// The functions no declaration of a name system's contract may claim, and the contracts it may not be declared at: both keyed by what
// is computed (the selector of a signature, a lower-case address), never by a name a declaration writes. Noble only, pure data. See
// README.md's Design notes for what this set bounds and what it cannot.
import { selectorOf } from '../../../coin-lib/eth/abi-read.js'
import { ETHFS_CREATE_SIGNATURES, ETHFS_FACTORY, ETHFS_FILE_STORE } from '../../../coin-lib/eth/decoders/ethfs.js'
import { DEPOSIT_SIGNATURES, THORCHAIN_ROUTERS } from '../../../coin-lib/eth/decoders/thorchain-router.js'
import { EXECUTE, EXECUTE_WITH_DEADLINE } from '../../../coin-lib/eth/decoders/universal-router-parse.js'
import { KNOWN_CALL_SIGNATURES } from '../../../coin-lib/eth/eth-calldata.js'
import { PERMIT2 } from '../../../coin-lib/eth/eth-known.js'
import { PINNED_TOKENS } from '../../../coin-lib/eth/tokens.js'
import { ADDRESS_THIS, MSG_SENDER, UNISWAP_DEPLOYMENTS } from '../../../coin-lib/eth/uniswap-contracts.js'

/** Token, NFT and Permit2 functions beyond the ones the token reader matches: each moves or hands over what the signer holds. */
const TOKEN_POWER: readonly string[] = [
  'safeTransferFrom(address,address,uint256,bytes)', 'safeTransferFrom(address,address,uint256,uint256,bytes)',
  'safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)', 'decreaseAllowance(address,uint256)',
  'permit(address,address,uint256,uint256,bool,uint8,bytes32,bytes32)', 'permit(address,address,uint256,uint256,bytes)',
  'transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)',
  'receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)',
  'transferAndCall(address,uint256,bytes)', 'approveAndCall(address,uint256,bytes)', 'send(address,uint256,bytes)',
  'operatorSend(address,address,uint256,bytes,bytes)', 'authorizeOperator(address)', 'burn(uint256)', 'burnFrom(address,uint256)',
  'mint(address,uint256)', 'mint(uint256,address)', 'deposit(uint256,address)', 'withdraw(uint256)', 'withdraw(uint256,address,address)',
  'redeem(uint256,address,address)', 'deposit()',
  'transferFrom(address,address,uint160,address)', 'permit(address,((address,uint160,uint48,uint48),address,uint256),bytes)',
  'permitTransferFrom(((address,uint256),uint256,uint256),(address,uint256),address,bytes)', 'lockdown((address,address)[])',
  'invalidateNonces(address,address,uint48)'
]

/**
 * Calls the wallet itself writes to a node (a balance, an allowance, a quote, a price) and the reads it puts in its own words on a series' sheet (`series-reading.ts`), so a
 * declaration cannot stand in for one.
 */
const WALLET_CALLS: readonly string[] = [
  'balanceOf(address)', 'allowance(address,address)', 'allowance(address,address,address)', 'latestRoundData()',
  'aggregate3((address,bool,bytes)[])', 'quoteExactOutputSingle((address,address,uint256,uint24,uint160))', 'quoteExactOutput(bytes,uint256)',
  'ownerOf(uint256)', 'totalSupply()', 'getApproved(uint256)', 'isApprovedForAll(address,address)', 'decimals()', 'owner()', 'owner(bytes32)',
  'resolver(bytes32)', 'addr(bytes32)', 'paused()', 'nonces(address)'
]

/** Functions that run other calls: a batch, an account's execute, a Safe, a proxy upgrade. A call hidden in an argument is read as the outer one. */
const FORWARDING: readonly string[] = [
  'multicall(bytes[])', 'multicall(uint256,bytes[])', 'multicall(bytes32,bytes[])', 'multicall((address,bytes)[])', 'multicall((address,uint256,bytes)[])',
  'aggregate((address,bytes)[])', 'tryAggregate(bool,(address,bytes)[])', 'blockAndAggregate((address,bytes)[])',
  'tryBlockAndAggregate(bool,(address,bytes)[])', 'aggregate3Value((address,bool,uint256,bytes)[])',
  'execute(bytes)', 'execute(address,bytes)', 'execute(address,uint256,bytes)', 'execute(address,uint256,bytes,uint8)', 'execute(bytes32,bytes)',
  'executeBatch(address[],bytes[])', 'executeBatch(address[],uint256[],bytes[])', 'executeBatch((address,uint256,bytes)[])',
  'executeFromExecutor(bytes32,bytes)', 'executeTransaction(address,uint256,bytes)',
  'execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)',
  'execTransactionFromModule(address,uint256,bytes,uint8)', 'execTransactionFromModuleReturnData(address,uint256,bytes,uint8)',
  'upgradeTo(address)', 'upgradeToAndCall(address,bytes)', 'diamondCut((address,uint8,bytes4[])[],address,bytes)'
]

/** Functions that hand over ownership, a role, a module or a signer. */
const AUTHORITY: readonly string[] = [
  'transferOwnership(address)', 'renounceOwnership()', 'acceptOwnership()', 'setOwner(address)', 'setAdmin(address)', 'changeAdmin(address)',
  'grantRole(bytes32,address)', 'revokeRole(bytes32,address)', 'renounceRole(bytes32,address)',
  'enableModule(address)', 'disableModule(address,address)', 'setGuard(address)', 'setFallbackHandler(address)',
  'addOwnerWithThreshold(address,uint256)', 'removeOwner(address,address,uint256)', 'swapOwner(address,address,address)',
  'changeThreshold(uint256)', 'approveHash(bytes32)'
]

/** The text of every function a declaration may not claim. */
export const CLAIMED_SIGNATURES: readonly string[] = [...new Set([
  ...KNOWN_CALL_SIGNATURES, ...DEPOSIT_SIGNATURES, ...ETHFS_CREATE_SIGNATURES,
  ...TOKEN_POWER, ...WALLET_CALLS, ...FORWARDING, ...AUTHORITY
])]

/** `0x` and eight lower-case digits, for each signature above and for the Universal Router's two `execute` selectors, which its reader holds without their text. */
export const CLAIMED_SELECTORS: ReadonlySet<string> = new Set([...CLAIMED_SIGNATURES.map(selectorOf), EXECUTE, EXECUTE_WITH_DEADLINE])

/** Whether a declaration may not claim `selector`, written as `0x` and eight hexadecimal digits in either case; any other text is no selector. */
export const isClaimedSelector = (selector: string): boolean => CLAIMED_SELECTORS.has(selector.toLowerCase())

export interface PinnedContract {
  /** Lower case. */
  readonly address: string
  readonly what: string
}

/** The Chainlink feeds, Multicall3, ENS's contracts, Linagee's, OG.LIMO's, the launch contract, Wei Name Service's, Unstoppable Domains' and Swarm's are pinned in files that import viem or sit outside the wallet, so their addresses are written here and a test holds them to the source. */
const ELSEWHERE: readonly PinnedContract[] = [
  { address: '0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419', what: 'Chainlink ETH / USD price feed' },
  { address: '0xf4030086522a5beea4988f8ca5b36dbc97bee88c', what: 'Chainlink BTC / USD price feed' },
  { address: '0xca11bde05977b3631167028862be2a173976ca11', what: 'Multicall3' },
  { address: '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e', what: "ENS's registry" },
  { address: '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401', what: "ENS's NameWrapper" },
  { address: '0x2553c09be6447beffdb86fa622ad41fb8f77a91e', what: "ENS's root registry of ENSv2" },
  { address: '0xda021a2c1c2f99574d861ef8c6fa745851beb7f6', what: "ENS's graveyard of ENSv1 names" },
  { address: '0xeeeeeeee14d718c2b47d9923deab1335e144eeee', what: "ENS's Universal Resolver" },
  { address: '0x394d8eb4a4fdf599384deab25f31d111d755c398', what: "ENS's ENSV1Resolver" },
  { address: '0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85', what: "ENS's .eth registrar of ENSv1" },
  { address: '0x5564886ca2c518d1964e5fcea4f423b41db9f561', what: "Linagee's .og registry" },
  { address: '0x2cc8342d7c8bff5a213eb2cde39de9a59b3461a7', what: "Linagee's .og wrapper" },
  { address: '0x6023e55814dc00f094386d4eb7e17ce49ab1a190', what: "Linagee's .og records proxy" },
  { address: '0xdb50876f0924f67916c9891c9f369c8103da1506', what: "Linagee's .og records implementation" },
  { address: '0xb2683af58e92c63199f22b5788cfe52c26868620', what: "Linagee's past .og records implementation" },
  { address: '0x2f2ee062e0386ba9f5e0b5ee0a3a1de6a1d63279', what: "Linagee's past .og records implementation" },
  { address: '0xeab077ee281e4c2b6f9c94e7497eacaf804dd472', what: "Linagee's past .og records implementation" },
  { address: '0xba2bdac52efe7706cc7979e2728e957a0e392bde', what: "OG.LIMO's .og wrapper" },
  { address: '0x0cf28f6720878d7edb8ab7021ac41a5f007e431e', what: "OG.LIMO's .og records contract" },
  { address: '0xb07bbc4c05c62879c10df7caf655621493931d64', what: "the implementation of Linagee's registrars of .og sub-names" },
  { address: '0xceed65944b60d67676411a8d3ec72ee38d022a93', what: 'the contract that registers a name and writes its site in one transaction' },
  { address: '0x0000000000696760e15f265e828db644a0c242eb', what: "Wei Name Service's .wei contract" },
  { address: '0x578853aa776eef10cee6c4dd2b5862bdce767a8b', what: "Unstoppable Domains' reader contract on Ethereum" },
  { address: '0x91edd8708062bd4233f4dd0fce15a7cb4d500091', what: "Unstoppable Domains' reader contract on Polygon" },
  { address: '0x78c4b414e1abdf0de267deda01dffd4cd0817a16', what: "Unstoppable Domains' reader contract on Base" },
  { address: '0x3756b465bd9cb1ab75ccaf6dabea3ff8637b9e1e', what: "Unstoppable Domains' reader contract on Sonic" },
  { address: '0x45a1502382541cd610cc9068e88727426b696293', what: "Swarm's postage stamp contract" },
  { address: '0xdbf3ea6f5bee45c02255b2c26a16f300502f68da', what: 'the xBZZ token' },
  { address: '0x0000000000000000000000000000000000000000', what: 'the zero address' }
]

function pinnedList (): readonly PinnedContract[] {
  const byAddress = new Map<string, PinnedContract>()
  const add = (address: string, what: string): void => {
    const lower = address.toLowerCase()
    if (!byAddress.has(lower)) byAddress.set(lower, { address: lower, what })
  }
  for (const token of PINNED_TOKENS) add(token.contract, `the ${token.symbol} token`)
  for (const deployment of UNISWAP_DEPLOYMENTS) {
    add(deployment.router, "Uniswap's Universal Router")
    for (const older of deployment.olderRouters) add(older, "Uniswap's older router")
    add(deployment.quoter, "Uniswap's quoter")
  }
  for (const router of THORCHAIN_ROUTERS) add(router.contract, "THORChain's router")
  add(ETHFS_FILE_STORE, "EthFS's FileStore")
  add(ETHFS_FACTORY, "EthFS's factory")
  add(PERMIT2, 'Permit2')
  add(MSG_SENDER, "the Universal Router's stand-in for the caller")
  add(ADDRESS_THIS, "the Universal Router's stand-in for itself")
  for (const pin of ELSEWHERE) add(pin.address, pin.what)
  return [...byAddress.values()]
}

/** Every contract the browser pins for any purpose, and what it is. An address is held on every chain, since the same one is often deployed on several. */
export const PINNED_CONTRACTS: readonly PinnedContract[] = pinnedList()

const PINNED_ADDRESSES: ReadonlySet<string> = new Set(PINNED_CONTRACTS.map((pin) => pin.address))

/** Whether the browser pins `address` for a purpose of its own, in any case. */
export const isPinnedContract = (address: string): boolean => PINNED_ADDRESSES.has(address.toLowerCase())
