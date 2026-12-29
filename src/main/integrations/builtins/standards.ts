// One row for each Standard boundary module Orivon defines. A standard defines a code without answering it, so a row
// provides nothing; it is there so the person sees which codes exist.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { BuiltinEnv } from './index.js'

export const STANDARD_ID_PREFIX = 'builtin:std-'

export const standardId = (code: string): string => `${STANDARD_ID_PREFIX}${code}`

/** The code a built-in standard's row id carries, or undefined for any other id. */
export const codeOfStandardId = (id: string): string | undefined => id.startsWith(STANDARD_ID_PREFIX) ? id.slice(STANDARD_ID_PREFIX.length) : undefined

export const standardsSource = (env: BuiltinEnv): readonly NewBuiltIn[] =>
  env.modules.map((module) => ({ builtIn: true, id: standardId(module.code), type: 'standard', key: 'standard', name: module.title, installedAt: 0 }))
