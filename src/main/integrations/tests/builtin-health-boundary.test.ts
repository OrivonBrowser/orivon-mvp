import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const MAIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Where a service that runs rows lives: what the files that draw every row the same way must not import. */
const SERVICE_FOLDERS = ['route/', 'payments/', 'standards/model-providers/', 'builtin-agent/', 'packages/agent/']

const GENERIC = [
  'integrations/builtin-health.ts',
  'integrations/own-conditions.ts',
  'integrations/row-actions.ts',
  'integrations/detail-deps.ts',
  'networks/builtins-runner.ts'
]

const importsOf = (file: string): string[] => [...readFileSync(join(MAIN, file), 'utf8').matchAll(/(?:from|import)\s+'([^']+)'/g)].map((match) => match[1] as string)

describe('the files that read the health and the actions of every row', () => {
  it.each(GENERIC)('%s imports no service that runs rows: each registers itself', (file) => {
    const bad = importsOf(file).filter((path) => SERVICE_FOLDERS.some((folder) => path.includes(`/${folder}`) || path.startsWith(`./${folder}`)))
    expect(bad).toEqual([])
  })
})
