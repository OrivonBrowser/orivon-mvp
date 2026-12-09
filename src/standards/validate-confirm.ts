// The `confirmEachCall` mark of a group, checked as validate-module.ts checks the rest of a module: every problem is named with its path. The shape of the mark is
// checked where the group is read; whether the functions and the argument it names exist, and what a function that is listed may do, is checked here, against
// every function of the module, because that is the only place both are in view.

import { RISK_FLOORS } from './floors.js'
import { MAX_CONFIRMED_FUNCTIONS } from './module-format.js'
import { isUsableName } from './type-spec.js'
import { checkList, strictObject, type Json } from './validate-support.js'

/** Checks the mark a group declares on its own, with the flags and the section of the group it is on. */
export function checkConfirmShape (value: unknown, group: Json, path: string, errors: string[]): void {
  if (value === undefined) return
  const mark = strictObject(value, path, ['functions'], ['address', 'scan'], errors)
  if (mark === null) return
  const names = checkList(mark.functions, `${path}.functions`, MAX_CONFIRMED_FUNCTIONS, errors)
  names?.forEach((name, index) => {
    if (!isUsableName(name)) errors.push(`${path}.functions[${index}]: must be the name of a function`)
  })
  if (names !== null && new Set(names).size !== names.length) errors.push(`${path}.functions: names a function twice`)
  if (mark.address !== undefined && !isUsableName(mark.address)) errors.push(`${path}.address: must be the name of an argument`)
  if (mark.scan !== undefined && mark.scan !== true) errors.push(`${path}.scan: must be true when present`)
  if (mark.scan === true && mark.address === undefined) errors.push(`${path}.scan: there is nothing to check without an \`address\``)
  // A section that confirms every call already does it on a sheet of its own (the Account's, the payment's); a second question would ask twice.
  const floor = typeof group.section === 'string' && Object.hasOwn(RISK_FLOORS, group.section) ? RISK_FLOORS[group.section as keyof typeof RISK_FLOORS] : undefined
  if (floor?.confirmEachCall === true) errors.push(`${path}: the section "${String(group.section)}" confirms every call on a sheet of its own`)
  if (group.browserOnly === true) errors.push(`${path}: a browser-only group is called by the browser's own code, which is never asked`)
}

/** Whether `type` is a string, the only kind an address is. */
const isString = (type: unknown): boolean => typeof type === 'object' && type !== null && (type as Json).kind === 'string'

/**
 * Checks each listed function against its group: it exists, it belongs to the group, it does not stream its result (a stream has no one moment to ask before), and, when the mark names an
 * `address`, at least one listed function takes it, and each that does takes it as a string.
 */
export function checkConfirmFunctions (groups: ReadonlyMap<string, Json>, functions: Json, errors: string[]): void {
  for (const [id, group] of groups) {
    const mark = group.confirmEachCall
    if (typeof mark !== 'object' || mark === null || !Array.isArray((mark as Json).functions)) continue
    const path = `groups.${id}.confirmEachCall`
    const address = typeof (mark as Json).address === 'string' ? (mark as Json).address as string : undefined
    let taking = 0
    for (const name of (mark as Json).functions as unknown[]) {
      if (typeof name !== 'string') continue
      const fn = Object.hasOwn(functions, name) ? functions[name] as Json : undefined
      if (typeof fn !== 'object' || fn === null || fn.group !== id) {
        errors.push(`${path}.functions: ${JSON.stringify(name)} is not a function of the group ${JSON.stringify(id)}`)
        continue
      }
      if (typeof fn.result === 'object' && fn.result !== null && (fn.result as Json).kind === 'stream') errors.push(`${path}.functions: ${JSON.stringify(name)} streams its result, which cannot be confirmed before it starts`)
      if (address === undefined) continue
      const arg = Array.isArray(fn.args) ? (fn.args as Json[]).find((candidate) => candidate?.name === address) : undefined
      if (arg === undefined) continue
      taking++
      if (!isString(arg.type)) errors.push(`functions.${name}.args: the argument ${JSON.stringify(address)}, which the mark of group ${JSON.stringify(id)} names as the address, must be a string`)
    }
    if (address !== undefined && taking === 0) errors.push(`${path}.address: no listed function takes an argument named ${JSON.stringify(address)}`)
  }
}
