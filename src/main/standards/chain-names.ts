// The names a chain of calls carries (`CallContext.names`): a hint of which name a transaction the chain asks to sign may be for. Plain TypeScript.
import { MAX_CHAIN_NAMES } from '../../standards/call-context.js'
import type { StandardModule } from '../../standards/module-format.js'

/** The longest name a chain carries: the standard's own bound on a name, which a longer one never reaches here. */
const MAX_NAME_CHARS = 253

/**
 * The names a chain carries once a call of `fn` of `module` is served: the ones it already carried and the `name` this call was made with, when the function takes one
 * as a string, lower case with the latest last. A hint for the wallet to match a name given as its hash against, never a name it shows unchecked.
 */
export function chainNamesOf (module: Pick<StandardModule, 'functions'> | null, fn: string, args: readonly unknown[], carried: readonly string[] | undefined): readonly string[] | undefined {
  const spec = module !== null && Object.hasOwn(module.functions, fn) ? module.functions[fn] : undefined
  const at = spec?.args.findIndex((arg) => arg.name === 'name' && arg.type.kind === 'string') ?? -1
  const given = at < 0 ? undefined : args[at]
  if (typeof given !== 'string' || given.length === 0 || given.length > MAX_NAME_CHARS) return carried
  const name = given.toLowerCase()
  return [...(carried ?? []).filter((one) => one !== name), name].slice(-MAX_CHAIN_NAMES)
}
