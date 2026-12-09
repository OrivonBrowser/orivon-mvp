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
  if (mark.scan === true) {
    if (mark.address === undefined) errors.push(`${path}.scan: there is nothing to check without an \`address\``)
  } else if (mark.scan !== undefined) {
    if (typeof mark.scan !== 'object' || mark.scan === null || Array.isArray(mark.scan)) errors.push(`${path}.scan: must be true or an object naming \`by\`, \`list\` and \`read\``)
    const source = typeof mark.scan === 'object' && mark.scan !== null && !Array.isArray(mark.scan) ? strictObject(mark.scan, `${path}.scan`, ['by', 'list', 'read'], [], errors) : null
    if (source !== null) {
      for (const key of ['by', 'list', 'read'] as const) {
        if (source[key] !== undefined && !isUsableName(source[key])) errors.push(`${path}.scan.${key}: must be the name of ${key === 'by' ? 'an argument' : 'a function'}`)
      }
      if (source.list !== undefined && source.list === source.read) errors.push(`${path}.scan: \`list\` and \`read\` are two functions`)
    }
  }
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
export function checkConfirmFunctions (groups: ReadonlyMap<string, Json>, functions: Json, errors: string[], moduleBrowserOnly = false): void {
  for (const [id, group] of groups) {
    const mark = group.confirmEachCall
    if (typeof mark !== 'object' || mark === null || !Array.isArray((mark as Json).functions)) continue
    const path = `groups.${id}.confirmEachCall`
    const address = typeof (mark as Json).address === 'string' ? (mark as Json).address as string : undefined
    const scan = typeof (mark as Json).scan === 'object' && (mark as Json).scan !== null && !Array.isArray((mark as Json).scan) ? (mark as Json).scan as Json : undefined
    let taking = 0
    let takingBy = 0
    for (const name of (mark as Json).functions as unknown[]) {
      if (typeof name !== 'string') continue
      const fn = Object.hasOwn(functions, name) ? functions[name] as Json : undefined
      if (typeof fn !== 'object' || fn === null || fn.group !== id) {
        errors.push(`${path}.functions: ${JSON.stringify(name)} is not a function of the group ${JSON.stringify(id)}`)
        continue
      }
      if (typeof fn.result === 'object' && fn.result !== null && (fn.result as Json).kind === 'stream') errors.push(`${path}.functions: ${JSON.stringify(name)} streams its result, which cannot be confirmed before it starts`)
      if (scan !== undefined && typeof scan.by === 'string') {
        const by = argNamed(fn, scan.by)
        if (by !== undefined) {
          takingBy++
          if (!isString(by.type) || by.optional === true) errors.push(`functions.${name}.args: the argument ${JSON.stringify(scan.by)}, which the mark of group ${JSON.stringify(id)} names as what the call publishes, must be a required string`)
        }
      }
      if (address === undefined) continue
      const arg = argNamed(fn, address)
      if (arg === undefined) continue
      taking++
      if (!isString(arg.type)) errors.push(`functions.${name}.args: the argument ${JSON.stringify(address)}, which the mark of group ${JSON.stringify(id)} names as the address, must be a string`)
    }
    if (address !== undefined && taking === 0) errors.push(`${path}.address: no listed function takes an argument named ${JSON.stringify(address)}`)
    if (scan !== undefined) {
      if (typeof scan.by === 'string' && takingBy === 0) errors.push(`${path}.scan.by: no listed function takes an argument named ${JSON.stringify(scan.by)}`)
      checkScanSource(scan, id, groups, functions, moduleBrowserOnly, `${path}.scan`, errors)
    }
  }
}

function argNamed (fn: Json, name: string): Json | undefined {
  return Array.isArray(fn.args) ? (fn.args as Json[]).find((candidate) => candidate?.name === name) : undefined
}

/** The fields the answer of a function that lists a folder holds: what the path is, what is in it and whether the list is cut. */
const LIST_FIELDS = ['kind', 'entries', 'more']

/**
 * Checks the two functions a `{ by, list, read }` source names: both exist, sit in one browser-only group other than the marked one, take exactly the argument `by` names and a `path`, in that order, each
 * a string, answer a list of a folder and the bytes of a file, and answer no stream. The browser reads what a call publishes through them, so anything looser cannot be read.
 */
function checkScanSource (scan: Json, marked: string, groups: ReadonlyMap<string, Json>, functions: Json, moduleBrowserOnly: boolean, path: string, errors: string[]): void {
  const found: Json[] = []
  for (const key of ['list', 'read'] as const) {
    const name = scan[key]
    if (typeof name !== 'string') continue
    const fn = Object.hasOwn(functions, name) ? functions[name] as Json : undefined
    if (typeof fn !== 'object' || fn === null) {
      errors.push(`${path}.${key}: ${JSON.stringify(name)} is not a function of this module`)
      continue
    }
    found.push(fn)
    const own = typeof fn.group === 'string' ? groups.get(fn.group) : undefined
    if (fn.group === marked || (own?.browserOnly !== true && !moduleBrowserOnly)) errors.push(`${path}.${key}: ${JSON.stringify(name)} must be in a browser-only group, which a site cannot call`)
    const args = Array.isArray(fn.args) ? fn.args as Json[] : []
    const [by, given] = args
    if (args.length !== 2 || by?.name !== scan.by || given?.name !== 'path') errors.push(`${path}.${key}: ${JSON.stringify(name)} must take exactly the arguments ${JSON.stringify(scan.by)} and "path", in that order`)
    else if (by === undefined || given === undefined || !isString(by.type) || !isString(given.type) || by.optional === true || given.optional === true) errors.push(`${path}.${key}: both arguments of ${JSON.stringify(name)} must be required strings`)
    const result = fn.result as Json | undefined
    if (key === 'read' ? result?.kind !== 'bytes' : !(result?.kind === 'object' && LIST_FIELDS.every((field) => typeof result.fields === 'object' && result.fields !== null && Object.hasOwn(result.fields as Json, field)))) {
      errors.push(`${path}.${key}: ${JSON.stringify(name)} must answer ${key === 'read' ? 'bytes' : `an object with ${LIST_FIELDS.join(', ')}`}`)
    }
  }
  if (found.length === 2 && found[0]?.group !== found[1]?.group) errors.push(`${path}: \`list\` and \`read\` must be in one group`)
}
