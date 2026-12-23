// Whether a call that signs or pays is put to the person by the browser's own wallet or payment sheet, whoever makes it. Only those two draw one: a Crypto of a coin
// with a file is answered by the wallet, and a group the core answers itself by the browser. A payment or a signature anything else answers (a code of a third party, a
// resolver that changes a record) meets no sheet of its own, so what an AI agent makes of it is asked about where its calls are (`floors.ts`). Pure.
import { COIN_CODES } from './coins/index.js'
import type { StandardModule } from './module-format.js'

/** Whether the browser's own sheet confirms a call of `group` of `module` that signs or pays. Decided by who answers the code, never by who defined it. */
export function hasOwnSheet (module: Pick<StandardModule, 'code' | 'coreAnswered' | 'groups'>, group: string): boolean {
  return COIN_CODES.includes(module.code) || module.coreAnswered === true || (Object.hasOwn(module.groups, group) && module.groups[group]?.coreAnswered === true)
}
