// The words a failure is shown in, and the problem a mount reports it as. Each is fixed text: what a contract, a node or a name
// said is never put into it, because the words are shown as the integration's own. At most 140 characters, the bound `PROTOCOL_0_1` sets.

import type { Web3Error } from './errors.js'
import { ETHSTORAGE_HOST } from './ethstorage/pieces.js'

export type MountProblem = 'not-found' | 'unavailable' | 'unsupported' | 'refused'

const INVALID_URL: Readonly<Record<string, string>> = {
  empty: 'Write an address or a name after web3://.',
  'too-long': 'This address is too long to send to a contract.',
  'non-ascii': 'A web3:// address uses plain letters and digits only.',
  'control-or-space': 'A web3:// address has no spaces or control characters.',
  scheme: 'This is not a web3:// address.',
  host: 'The name before the path is not one an Ethereum name can be.',
  address: 'An Ethereum address is 0x and 40 hexadecimal digits.',
  chain: 'The chain after the colon is not a number or a short chain name.',
  userinfo: 'The text before @ must be an Ethereum address.',
  'name-service': 'A web3:// name is a name and its ending, as in site.eth, and this is not one.',
  'name-argument': 'A name cannot be an argument of the path. Write the address it stands for.',
  'percent-encoding': 'The address has a percent sign that is not followed by two hexadecimal digits.',
  returns: 'The returns= attribute is not a list of types in parentheses.',
  type: 'An argument names a type this client does not read.',
  method: 'The first part of the path is not a contract method name.',
  path: 'The path of the address must start with a slash.',
  argument: 'An argument of the path does not fit the type it is written as.',
  mime: 'The media type the address asks for is not written as a type or an extension.'
}

const NOT_FOUND: Readonly<Record<string, string>> = {
  'no-resolver': 'This name has no resolver, so it stands for no contract.',
  'no-record': 'This name has no web3:// site.',
  'zero-address': 'This name points at the zero address, which holds no contract.'
}

const TOO_LARGE: Readonly<Record<string, string>> = {
  json: 'The answer, written as JSON, is larger than web3:// reads.',
  piece: 'EthStorage gave a piece larger than a piece can be.',
  name: 'The name of this file is longer than web3:// sends to EthStorage.',
  chunks: 'The page is made of more chunks than a page may have.',
  total: 'The page is larger than a page of chunks may be.',
  return: 'The contract answered with more bytes than one call may return.'
}

/** The sentence a person reads for a failure. */
export function wordsFor (error: Web3Error): string {
  const reason = typeof error.facts['reason'] === 'string' ? error.facts['reason'] : ''
  switch (error.code) {
    case 'invalid-url':
      return INVALID_URL[reason] ?? 'This address cannot be read as a web3:// address.'
    case 'unsupported-chain': {
      const name = error.facts['chainName']
      return typeof name === 'string' ? `web3:// on ${name} is not supported here. Only Ethereum mainnet is read.` : 'web3:// on another chain is not supported here. Only Ethereum mainnet is read.'
    }
    case 'name-not-found':
      return NOT_FOUND[reason] ?? 'This name stands for no contract.'
    case 'no-contract':
      return 'No contract lives at this address on Ethereum.'
    case 'reverted':
      return error.facts['offchainLookup'] === true ? 'This asked for an offchain lookup, which web3:// does not follow.' : 'The contract refused this request.'
    case 'bad-answer':
      if (reason === 'ethstorage-mismatch') return 'EthStorage gave bytes that are not the ones Ethereum holds a hash for, so none of them were used.'
      if (error.facts['step'] === 'name') return 'The record of this name is not something web3:// can read.'
      if (reason === 'node') return 'An Ethereum node answered in a form web3:// cannot read.'
      if (reason === 'abi' || reason === 'empty') return 'This contract answered, but not in a form web3:// reads.'
      return 'The contract or the node answered with something web3:// cannot read.'
    case 'too-large':
      return TOO_LARGE[String(error.facts['what'])] ?? 'The answer is larger than web3:// reads.'
    case 'unsupported-encoding':
      return 'The page names a content encoding a browser does not undo.'
    case 'chain-unavailable':
      return error.facts['step'] === 'name' ? 'No name service could read this name just now.' : 'Ethereum could not be asked just now.'
    case 'ethstorage-off':
      return `EthStorage files are turned off. To read this one, turn on "Connects to ${ETHSTORAGE_HOST}" in Settings, under Integrations.`
    case 'ethstorage-unavailable':
      if (reason === 'busy') return 'This browser has too many EthStorage pieces waiting to be checked just now. Try again in a moment.'
      if (reason === 'checker' || reason === 'closed') return 'This browser could not check this file just now.'
      return 'EthStorage did not give this file just now.'
    case 'aborted':
      return 'The read was cancelled.'
  }
}

/** How a mount that failed with `error` is reported: a missing thing is `not-found`, a try again `unavailable`, what this build cannot do `unsupported`, and the rest `refused`. */
export function problemOf (error: Web3Error): MountProblem {
  switch (error.code) {
    case 'name-not-found':
    case 'no-contract':
      return 'not-found'
    case 'chain-unavailable':
    case 'ethstorage-unavailable':
    case 'aborted':
      return 'unavailable'
    case 'unsupported-chain':
    case 'unsupported-encoding':
    case 'ethstorage-off':
      return 'unsupported'
    case 'reverted':
      return error.facts['offchainLookup'] === true ? 'unsupported' : 'refused'
    default:
      return 'refused'
  }
}
