// What an install says about the contracts a name resolver declares: the words of each refusal and the one row of the question.
// Every sentence is the browser's own. A refusal names the integration, and the contract by its address once that is well formed,
// and never repeats text a declaration wrote.
import type { NameCallContract } from '../../contracts/index.js'
import type { CodeMismatch } from '../../wallet/eth/code-walk.js'
import { chainTitle } from '../../wallet/eth/eth-known.js'
import { NAME_CALL_LIMITS } from '../../wallet/eth/name-call-check.js'
import type { NameCallRefusal } from '../../wallet/eth/name-call-check.js'

/** The id of the grant row an install of a resolver with declared contracts adds. */
export const NAME_CALLS_GRANT_ID = 'name-calls'

/** Low: the row says what the signing sheet reads, and a reading never changes the risk of a call. */
const NAME_CALLS_RISK = 3

const ADDRESS = /^0x[0-9a-f]{40}$/
const ENDING = /^\.[a-z0-9-]{1,63}$/

const count = (n: number, noun: string): string => `${String(n)} ${noun}${n === 1 ? '' : 's'}`

/** Why a declaration is refused before the chain is asked, finishing "Its declaration of the contract at ... is refused:". */
export const DECLARATION_WORDS: Readonly<Record<NameCallRefusal, string>> = {
  malformed: 'it is not written in the form Orivon reads',
  'too-many-contracts': `it lists more contracts than Orivon reads (at most ${String(NAME_CALL_LIMITS.contracts)})`,
  'too-many-functions': `it lists more functions for one contract than Orivon reads (at most ${String(NAME_CALL_LIMITS.functionsPerContract)})`,
  'no-functions': 'it names a contract and none of its functions',
  'duplicate-contract': 'it lists the same contract twice',
  'unsupported-chain': 'it names a network this browser does not read',
  'bad-address': 'its address is not 0x and 40 lower-case hexadecimal digits',
  'bad-code-hash': 'its code hash is not 0x and 64 lower-case hexadecimal digits',
  'bad-implementation': 'its implementation is not an address and a code hash of its own',
  'pinned-contract': 'it is a contract this browser already reads for itself',
  'claimed-by-another': 'another integration declares it already',
  'namespace-wildcard': 'it is for every ending, and a contract has to name one',
  'namespace-not-served': 'it is for an ending this integration does not serve',
  'namespace-not-ascii': 'it is for an ending that is not made of ASCII letters and digits',
  'signature-not-canonical': 'a function signature is not in the canonical form',
  'claimed-selector': 'it claims a function the wallet reads itself, or one that moves tokens, forwards a call or hands out authority',
  'duplicate-selector': 'two of its functions have the same selector',
  'arg-without-role': 'an argument of a function plays no part',
  'extra-arg': 'a function has more arguments than its signature',
  'role-used-twice': 'two arguments of a function play the same part',
  'role-type': 'an argument has a type that does not fit the part it plays',
  'namehash-name': 'a name is given only as a hash, which this browser cannot show',
  'unknown-shape': 'a function has a shape this browser does not know',
  'shape-misfit': 'the arguments of a function do not fit its shape',
  'read-missing': 'a function lacks the read its shape needs',
  'read-unneeded': 'a function has a read its shape does not use',
  'read-misfit': 'the read of a function does not fit',
  'read-not-canonical': 'the signature of a read is not in the canonical form'
}

/** Why a declaration the chain does not bear out is refused, finishing the same sentence. */
export const CODE_WORDS: Readonly<Record<CodeMismatch, string>> = {
  'code-hash': 'its code is not the code it names',
  'implementation-slot': 'it does not point to the implementation it names',
  'beacon-slot': 'it hands calls to a beacon, a kind of proxy this browser does not read',
  'implementation-code-hash': 'the code it points to is not the code it names',
  delegation: 'its code can hand a call to other code, which this browser does not read',
  selector: 'a function it names is not in the code',
  'call-delegation': 'a function it names can run another call than the one shown, which this browser does not read'
}

export const codeWhy = (verdict: `mismatch: ${CodeMismatch}`): string => CODE_WORDS[verdict.slice('mismatch: '.length) as CodeMismatch]

/** The reason of a refusal; for a contract another integration declared first, it names that integration. */
export const declarationWhy = (reason: NameCallRefusal, by: string | undefined): string =>
  reason === 'claimed-by-another' && by !== undefined ? `it is declared already by ${by}` : DECLARATION_WORDS[reason]

const short = (address: string): string => `${address.slice(0, 6)}...${address.slice(-4)}`

/**
 * The start of the sentence that says what was refused: the function and the contract a check was about, or the whole list. `contracts` is
 * untrusted, so an address is written only when it is well formed.
 */
export function subjectOf (contracts: readonly unknown[], where: { readonly contract?: number, readonly function?: number }): string {
  if (where.contract === undefined) return 'Its list of contracts'
  const entry = contracts[where.contract]
  const address = typeof entry === 'object' && entry !== null ? (entry as { readonly address?: unknown }).address : undefined
  const contract = typeof address === 'string' && ADDRESS.test(address) ? `the contract at ${short(address)}` : `contract ${String(where.contract + 1)}`
  return where.function === undefined ? `Its declaration of ${contract}` : `Its declaration of function ${String(where.function + 1)} of ${contract}`
}

/** The contracts of a declaration that is vetted, grouped by the network and the ending they are for, in the order they were declared. */
function groupsOf (contracts: readonly NameCallContract[]): ReadonlyArray<{ readonly chainId: number, readonly namespace: string, readonly count: number }> {
  const groups: Array<{ chainId: number, namespace: string, count: number }> = []
  for (const { chainId, namespace } of contracts) {
    const found = groups.find((group) => group.chainId === chainId && group.namespace === namespace)
    if (found === undefined) groups.push({ chainId, namespace, count: 1 })
    else found.count += 1
  }
  return groups
}

/** The grant of a resolver that declares contracts: what its install tells the person the signing sheet will read in its words. */
export function nameCallsRow (contracts: readonly NameCallContract[]): { readonly risk: number, readonly words: string } {
  const parts = groupsOf(contracts).map((group) => `${count(group.count, 'contract')} on ${chainTitle(group.chainId)} for ${ENDING.test(group.namespace) ? group.namespace : 'its'} names`)
  const listed = parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1] ?? ''}`
  return { risk: NAME_CALLS_RISK, words: `Reads calls to ${listed}, once your Web3 Score providers check it` }
}
