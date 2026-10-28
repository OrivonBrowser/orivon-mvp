// One row for each Standard boundary module Orivon defines. A standard defines a code without answering it, so a row
// provides nothing; it is there so the person sees which codes exist and can turn one off.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { BuiltinEnv } from './index.js'

export const standardId = (code: string): string => `builtin:std-${code}`

export const standardsSource = (env: BuiltinEnv): readonly NewBuiltIn[] =>
  env.modules.map((module) => ({ builtIn: true, id: standardId(module.code), type: 'standard', key: 'standard', name: module.title, installedAt: 0 }))
