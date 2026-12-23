// What an install holds the node codes of a Crypto's declaration to: the functions the browser itself sends a signed transaction through (`sends`), and the codes the names pages find it under may
// call as the page (`codes` of a door). Neither gives the Crypto a use: it may use no code that can send (`reach-checks.ts`). Both are held to Orivon's own codes of a chain's nodes, so a
// declaration can point neither the browser's sends nor a page's grants at anything else.
import type { Integration, SignedSend, StandardCode } from '../../contracts/index.js'
import { nodeKindOf } from '../../standards/module-format.js'
import type { StandardModule } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { doorCode, notASend } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import { isOfficialModule } from './reach-tables.js'

type View = Pick<StandardRegistryView, 'lookup' | 'groupsFor' | 'isBrowserOnly'>

/** The group of a chain's node code whose functions put a signed transaction on its network. */
const BROADCAST = 'broadcast'

function chainModule (code: StandardCode, view: View): StandardModule | null {
  const module = view.lookup(code)
  return module !== null && isOfficialModule(module) && module.kind === 'network-node' && nodeKindOf(module) === 'chain' ? module : null
}

/** Whether the entry names a function that sends: of the `broadcast` group the code covers, taking the transaction alone, in the form the entry says. */
function isASend (send: SignedSend, view: View): boolean {
  const module = chainModule(send.node, view)
  if (module === null || !view.groupsFor(send.node).includes(BROADCAST) || !Object.hasOwn(module.functions, send.fn)) return false
  const spec = module.functions[send.fn]
  return spec?.group === BROADCAST && spec.args.length === 1 && spec.args[0]?.type.kind === (send.takes === 'bytes' ? 'bytes' : 'string')
}

/** Whether a page may be granted some of the code: a code only the browser calls can be no page's. */
const forPages = (code: StandardCode, view: View): boolean => chainModule(code, view) !== null && view.groupsFor(code).some((group) => !view.isBrowserOnly(code, group))

export function cryptoNodeRefusals (declaration: Integration, view: View): readonly Refusal[] {
  if (declaration.type !== 'crypto') return []
  const doorCodes = new Set((declaration.page ?? []).flatMap((door) => door.codes ?? []))
  return [
    ...(declaration.sends ?? []).filter((send) => !isASend(send, view)).map((send) => notASend(send.node, send.fn)),
    ...[...doorCodes].filter((code) => !forPages(code, view)).map(doorCode)
  ]
}

const listed = (names: readonly string[]): string => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`

/** The line under a Crypto's grant that says who sends what is signed, and where; undefined for one that names nowhere. */
export function sendsDetail (sends: readonly SignedSend[] | undefined, view: Pick<StandardRegistryView, 'lookup'>): string | undefined {
  const networks = [...new Set((sends ?? []).flatMap((send) => { const title = view.lookup(send.node)?.title; return title === undefined ? [] : [`the ${title}`] }))]
  return networks.length === 0 ? undefined : `Orivon sends the payments you sign to ${listed(networks)}, through your nodes.`
}
