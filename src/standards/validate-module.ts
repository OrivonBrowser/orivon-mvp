// Reads a boundary module that arrived as untrusted JSON and says whether the
// core may use it. It refuses what would let a module weaken safety (see
// floors.ts), name something a handle must never carry, or describe a value
// with no size; it does not decide who may define the code (mayDefine) or
// whether an integration implements it (conformance).

import { spellHidden } from './decoders/hidden-characters.js'
import { USE_LIMITS } from '../contracts/index.js'
import { isGroupId, parseStandardCode } from '../broker/policy/standard-code.js'
import { SECTIONS, SHARE_GROUP } from './floors.js'
import {
  FUNCTION_EFFECTS, KEY_KINDS, MODULE_FORMAT, MODULE_KINDS, NODE_KINDS, type StandardModule
} from './module-format.js'
import { checkTypeSpec, isUsableName, RESERVED_NAMES } from './type-spec.js'
import { checkConfirmFunctions, checkConfirmShape } from './validate-confirm.js'
import { checkBehaviour, checkDecoder, type ArgCount } from './validate-decoder.js'
import { checkMeterShape, checkMetering } from './validate-meter.js'
import {
  checkFlag, checkList, checkText, checkWhole, strictObject, type Json
} from './validate-support.js'

export type ModuleValidation =
  | { readonly ok: true, readonly module: StandardModule }
  | { readonly ok: false, readonly errors: readonly string[] }

const PROFILE_NAME = /^[A-Z][A-Z0-9]{0,31}$/
const SCHEME = /^[a-z][a-z0-9+.-]{0,31}$/
const MAX_GROUPS = 16
const MAX_FUNCTIONS = 64
const MAX_ARGS = 8

const TOP_REQUIRED = ['format', 'code', 'kind', 'title', 'waitWords', 'description', 'groups', 'functions', 'behaviour']
const TOP_OPTIONAL = ['browserOnly', 'openToIntegrations', 'coreAnswered', 'keyedBy', 'profiles', 'decoder', 'nodeKind']

/** Checks `input` (parsed JSON) as a module; every problem found is named, with its path. The names are the declaration's own, so their hidden characters are spelled. */
export function validateModule (input: unknown): ModuleValidation {
  const errors: string[] = []
  const module = strictObject(input, 'module', TOP_REQUIRED, TOP_OPTIONAL, errors)
  if (module === null) return { ok: false, errors: errors.map(spellHidden) }

  if (module.format !== MODULE_FORMAT) errors.push(`format: must be ${JSON.stringify(MODULE_FORMAT)}`)
  const code = typeof module.code === 'string' ? parseStandardCode(module.code) : null
  if (code === null || code.profile !== undefined) errors.push('code: must be a standard code with no profile')
  if (!(MODULE_KINDS as readonly unknown[]).includes(module.kind)) errors.push(`kind: must be one of ${MODULE_KINDS.join(', ')}`)
  checkText(module.title, 'title', 80, errors)
  checkText(module.waitWords, 'waitWords', 80, errors)
  checkText(module.description, 'description', 400, errors)
  checkFlag(module.browserOnly, 'browserOnly', errors)
  checkFlag(module.openToIntegrations, 'openToIntegrations', errors)
  if (module.openToIntegrations !== undefined && module.browserOnly !== true) errors.push('openToIntegrations: only a browser-only module is closed to anyone')
  checkFlag(module.coreAnswered, 'coreAnswered', errors)
  checkNodeKind(module, errors)

  const groups = checkGroups(module.groups, errors)
  checkSharing(module, groups, errors)
  const argCounts = new Map<string, ArgCount>()
  checkFunctions(module, groups, argCounts, errors)
  if (module.profiles !== undefined) checkProfiles(module.profiles, groups, errors)
  if (module.decoder !== undefined) {
    const coreAnswered = module.coreAnswered === true || [...groups.values()].some((group) => group.coreAnswered === true)
    checkDecoder(module.decoder, coreAnswered, errors)
  }
  checkBehaviour(module.behaviour, argCounts, errors)

  return errors.length === 0 ? { ok: true, module: input as StandardModule } : { ok: false, errors: errors.map(spellHidden) }
}

/** `nodeKind` is one of `NODE_KINDS` and only a network node has one. */
function checkNodeKind (module: Json, errors: string[]): void {
  if (!Object.hasOwn(module, 'nodeKind')) return
  if (!(NODE_KINDS as readonly unknown[]).includes(module.nodeKind)) errors.push(`nodeKind: must be one of ${NODE_KINDS.join(', ')}`)
  else if (module.kind !== 'network-node') errors.push('nodeKind: only a module of kind "network-node" has a node kind')
}

function checkGroups (value: unknown, errors: string[]): Map<string, Json> {
  const groups = new Map<string, Json>()
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push('groups: must be an object')
    return groups
  }
  const ids = Object.keys(value)
  if (ids.length === 0 || ids.length > MAX_GROUPS) errors.push(`groups: must hold 1 to ${MAX_GROUPS} groups`)
  for (const id of ids) {
    const path = `groups.${id}`
    if (!isGroupId(id) || RESERVED_NAMES.has(id)) errors.push(`${path}: not a usable group id`)
    const group = strictObject((value as Json)[id], path, ['words', 'risk', 'section', 'learns', 'privacy'], ['browserOnly', 'coreAnswered', 'meter', 'confirmEachCall'], errors)
    if (group === null) continue
    checkText(group.words, `${path}.words`, 120, errors)
    checkText(group.learns, `${path}.learns`, 200, errors)
    checkText(group.privacy, `${path}.privacy`, 200, errors)
    checkWhole(group.risk, `${path}.risk`, 0, 10, errors)
    if (!(SECTIONS as readonly unknown[]).includes(group.section)) errors.push(`${path}.section: must be one of ${SECTIONS.join(', ')}`)
    checkFlag(group.browserOnly, `${path}.browserOnly`, errors)
    checkFlag(group.coreAnswered, `${path}.coreAnswered`, errors)
    checkMeterShape(group.meter, `${path}.meter`, errors)
    checkConfirmShape(group.confirmEachCall, group, `${path}.confirmEachCall`, errors)
    groups.set(id, group)
  }
  return groups
}

/** The convention for sharing: `share` is the one group of the resource-sharing section, in a network node's module, and only the browser calls it. */
function checkSharing (module: Json, groups: ReadonlyMap<string, Json>, errors: string[]): void {
  for (const [id, group] of groups) {
    const sharing = group.section === 'resource-sharing'
    if (!sharing && id !== SHARE_GROUP) continue
    const path = `groups.${id}`
    if (sharing !== (id === SHARE_GROUP)) errors.push(`${path}.section: the group "${SHARE_GROUP}" is the resource-sharing section, and no other group is`)
    if (module.kind !== 'network-node') errors.push(`${path}: only a module of kind "network-node" defines a group that shares resources`)
    if (module.browserOnly !== true && group.browserOnly !== true) errors.push(`${path}.browserOnly: a group that shares resources is browser-only, because a site never asks for it`)
  }
}

function checkFunctions (module: Json, groups: ReadonlyMap<string, Json>, argCounts: Map<string, ArgCount>, errors: string[]): void {
  const keyedBy = checkKeyedBy(module.keyedBy, errors)
  const value = module.functions
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push('functions: must be an object')
    return
  }
  const names = Object.keys(value)
  if (names.length === 0 || names.length > MAX_FUNCTIONS) errors.push(`functions: must hold 1 to ${MAX_FUNCTIONS} functions`)
  const used = new Set<string>()
  for (const name of names) {
    const path = `functions.${name}`
    if (!isUsableName(name)) errors.push(`${path}: not a usable function name`)
    const fn = strictObject((value as Json)[name], path, ['group', 'args', 'result', 'effect'], ['deadlineMs', 'unmetered', 'sends'], errors)
    if (fn === null) continue
    const group = typeof fn.group === 'string' ? groups.get(fn.group) : undefined
    if (group === undefined) errors.push(`${path}.group: ${JSON.stringify(fn.group)} is not a group of this module`)
    else used.add(fn.group as string)
    if (!(FUNCTION_EFFECTS as readonly unknown[]).includes(fn.effect)) errors.push(`${path}.effect: must be one of ${FUNCTION_EFFECTS.join(', ')}`)
    const stream = checkResultSpec(fn.result, `${path}.result`, errors)
    checkDeadline(fn, path, stream, errors)
    const args = checkArgs(fn.args, path, errors)
    checkSends(fn.sends, args, `${path}.sends`, errors)
    argCounts.set(name, { min: args.filter((arg) => arg.optional !== true).length, max: args.length, stream })
    const browserOnly = module.browserOnly === true || group?.browserOnly === true
    if (keyedBy !== null && !browserOnly) checkKeyArgument(args, keyedBy, path, errors)
  }
  for (const id of groups.keys()) {
    if (!used.has(id)) errors.push(`groups.${id}: no function uses this group`)
  }
  checkMetering(groups, value as Json, errors)
  checkConfirmFunctions(groups, value as Json, errors)
}

/** The arguments `sends` names are arguments of the function that are text, its scheme is a scheme and its receiver is said in words. */
function checkSends (value: unknown, args: readonly Json[], path: string, errors: string[]): void {
  if (value === undefined) return
  const sends = strictObject(value, path, ['address', 'to'], ['path', 'scheme', 'schemeArg'], errors)
  if (sends === null) return
  for (const member of ['address', 'path']) {
    if (member === 'path' && sends.path === undefined) continue
    const arg = args.find((each) => each.name === sends[member])
    if ((arg?.type as Json | undefined)?.kind !== 'string') errors.push(`${path}.${member}: must name an argument of this function that is text`)
  }
  if (sends.schemeArg !== undefined) {
    const type = args.find((each) => each.name === sends.schemeArg)?.type as Json | undefined
    const values = type?.kind === 'enum' && Array.isArray(type.values) ? type.values : []
    if (sends.scheme !== undefined || values.length === 0 || !values.every((value) => typeof value === 'string' && SCHEME.test(value))) errors.push(`${path}.schemeArg: must name, in place of scheme, an argument of this function whose words are all schemes`)
  }
  if (sends.scheme !== undefined && !(typeof sends.scheme === 'string' && SCHEME.test(sends.scheme))) errors.push(`${path}.scheme: must be a scheme, such as https`)
  checkText(sends.to, `${path}.to`, 80, errors)
}

/**
 * The deadline the browser sets for a call: a whole number of milliseconds within the longest a call (or the wait for an item of a stream) may take.
 * Only a function that reaches an Account, and does not stream, may leave it out: the person at the Account's device sets the time, and the browser sets none.
 */
function checkDeadline (fn: Json, path: string, stream: boolean, errors: string[]): void {
  const left = !Object.hasOwn(fn, 'deadlineMs')
  if (left && fn.effect === 'account' && !stream) return
  if (left) {
    errors.push(`${path}.deadlineMs: required${stream ? ' for a function that streams its result' : ', unless the effect is "account"'}`)
    return
  }
  checkWhole(fn.deadlineMs, `${path}.deadlineMs`, 1, stream ? USE_LIMITS.streamIdleMs : USE_LIMITS.maxCallMs, errors)
}

/** Checks what a function answers, a type or a stream of one type that ends with another; whether it streams. */
function checkResultSpec (value: unknown, path: string, errors: string[]): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || (value as Json).kind !== 'stream') {
    checkTypeSpec(value, path, errors)
    return false
  }
  const stream = strictObject(value, path, ['kind', 'item', 'final'], [], errors)
  if (stream === null) return true
  if (Object.hasOwn(stream, 'item')) checkTypeSpec(stream.item, `${path}.item`, errors)
  if (Object.hasOwn(stream, 'final')) checkTypeSpec(stream.final, `${path}.final`, errors)
  return true
}

function checkArgs (value: unknown, path: string, errors: string[]): readonly Json[] {
  if (!Array.isArray(value) || value.length > MAX_ARGS) {
    errors.push(`${path}.args: must be a list of at most ${MAX_ARGS} arguments`)
    return []
  }
  const seen = new Set<string>()
  const args: Json[] = []
  value.forEach((entry, index) => {
    const argPath = `${path}.args[${index}]`
    const arg = strictObject(entry, argPath, ['name', 'type'], ['optional'], errors)
    if (arg === null) return
    checkFlag(arg.optional, `${argPath}.optional`, errors)
    if (arg.optional !== true && args.some((earlier) => earlier.optional === true)) {
      errors.push(`${argPath}: a required argument cannot follow an optional one`)
    }
    if (!isUsableName(arg.name)) errors.push(`${argPath}.name: not a usable argument name`)
    else if (seen.has(arg.name)) errors.push(`${argPath}.name: ${arg.name} is already an argument`)
    else seen.add(arg.name)
    checkTypeSpec(arg.type, `${argPath}.type`, errors)
    args.push(arg)
  })
  return args
}

function checkKeyedBy (value: unknown, errors: string[]): string | null {
  if (value === undefined) return null
  const keyedBy = strictObject(value, 'keyedBy', ['arg', 'kind'], [], errors)
  if (keyedBy === null) return null
  if (!(KEY_KINDS as readonly unknown[]).includes(keyedBy.kind)) errors.push(`keyedBy.kind: must be one of ${KEY_KINDS.join(', ')}`)
  if (!isUsableName(keyedBy.arg)) {
    errors.push('keyedBy.arg: not a usable argument name')
    return null
  }
  return keyedBy.arg
}

function checkKeyArgument (args: readonly Json[], key: string, path: string, errors: string[]): void {
  const arg = args.find((candidate) => candidate.name === key)
  const kind = (arg?.type as Json | undefined)?.kind
  if ((kind !== 'string' && kind !== 'enum') || arg?.optional === true) {
    errors.push(`${path}.args: keyedBy names ${key}, which a page-visible function must take as a required string or enum`)
  }
}

function checkProfiles (value: unknown, groups: ReadonlyMap<string, Json>, errors: string[]): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push('profiles: must be an object')
    return
  }
  const names = Object.keys(value)
  if (names.length > MAX_GROUPS) errors.push(`profiles: must hold at most ${MAX_GROUPS} profiles`)
  for (const name of names) {
    const path = `profiles.${name}`
    if (!PROFILE_NAME.test(name)) errors.push(`${path}: not a usable profile name`)
    const members = checkList((value as Json)[name], `${path} (a profile keeps at least one group)`, MAX_GROUPS, errors)
    for (const member of members ?? []) {
      if (typeof member !== 'string' || !groups.has(member)) errors.push(`${path}: ${JSON.stringify(member)} is not a group of this module`)
    }
  }
}
