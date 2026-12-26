// Test builds only: `orivonIntegration.testValue(name)` in a page host, the value a test run was given for the package `name` (`ORIVON_TEST_INTEGRATION_VALUES`, a JSON object of text by package name). It lets an
// end-to-end run, which has no person to type a recovery phrase and no OS keyring, hand a package its test input without core naming the package. A host is handed the value of its own package and no other, by
// the name the browser launched it with (`INTEGRATION_HOST_PACKAGE_ARGUMENT`); a host launched with none is handed nothing. Gated on the compiled-in flag of the developer grant, so an ordinary
// build carries neither the variable's name nor the member, and an environment variable alone does nothing.
declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The value the run was given for the package `own`, by that name alone, or undefined: an ordinary build, a host with no package named, a variable that is unset, one that is not a JSON object of text, and a package it holds no text for. */
export function testValuesOf (env: Readonly<Record<string, string | undefined>>, own: string | undefined): Readonly<Record<string, string>> | undefined {
  if (!SEAM_ENABLED || own === undefined || own === '') return undefined
  const raw = env['ORIVON_TEST_INTEGRATION_VALUES']
  if (raw === undefined || raw.trim() === '') return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) || !Object.hasOwn(parsed, own)) return undefined
    const value = (parsed as Record<string, unknown>)[own]
    return typeof value === 'string' ? { [own]: value } : undefined
  } catch {
    return undefined
  }
}

/**
 * The one function handed to `contextBridge.executeInMainWorld` that stands `orivonIntegration.testValue`. SERIALISED (Function.prototype.toString) and re-evaluated fresh in the main world, so it has no free variable. It leaves
 * one thing on `target`, `orivon.integration-test-value`, which `installHostApi` takes as `orivonIntegration.testValue` in the same synchronous preload turn and removes, so no script of the page gets a turn while it is there.
 */
export function installHostTestValue (values: Readonly<Record<string, string>>, target: object = typeof window === 'undefined' ? {} : window): void {
  'strict in the page'
  const testValue = (name?: unknown): string | undefined => typeof name === 'string' && Object.hasOwn(values, name) ? values[name] : undefined
  Reflect.defineProperty(target, Symbol.for('orivon.integration-test-value'), { value: testValue, writable: false, configurable: true, enumerable: false })
}
