// What the specs of the built-in agent's site building share: the scripts that make it start a site, build it and fail to build it, and the
// paths and words they read back from the Files view and the task card.
import type { Page } from 'playwright'
import { finalStep } from './builtin-agent-task-support.js'
import type { Script } from './builtin-agent-task-support.js'
import { filesOf } from './builtin-agent-workspace-support.js'

export const BUILD_PROMPT = 'Make me a small site'
export const FOLDER = 'mysite'

const USAGE = { inputTokens: 100, outputTokens: 10 }
const call = (id: string, name: string, args: Record<string, unknown>): Record<string, unknown> => ({ toolCall: { id, name, arguments: JSON.stringify(args) } })
const step = (text: string, id: string, name: string, args: Record<string, unknown>): Script => ({ steps: [{ text }, call(id, name, args)], stop: 'tool', usage: USAGE })

/** Starts the client-side site in `mysite`, then builds it: two steps, then the words that end the task. */
export const buildScripts = (): Script[] => [
  step('Starting the site.', 'n1', 'new_site', { template: 'app', folder: FOLDER }),
  step('Building it.', 'b1', 'build', { folder: FOLDER }),
  finalStep('The site is built.')
]

/** What the entry of the site says in the three scripts of `failScripts`: a package outside the set, an address, and a file above the folder. */
export const LODASH = 'import _ from "lodash"\nconsole.log(_)\n'
export const address = (port: number): string => `import "http://127.0.0.1:${String(port)}/library.js"\n`
export const ABOVE = 'import above from "../../outside-the-site"\nconsole.log(above)\n'

/** Three edits of the entry, each followed by a build that cannot succeed, then the words that end the task. */
export const failScripts = (port: number): Script[] => [
  step('Using a package.', 'w1', 'write_file', { path: `${FOLDER}/src/main.jsx`, content: LODASH }),
  step('Building it.', 'b2', 'build', { folder: FOLDER }),
  step('Fetching a library.', 'w2', 'write_file', { path: `${FOLDER}/src/main.jsx`, content: address(port) }),
  step('Building it again.', 'b3', 'build', { folder: FOLDER }),
  step('Reaching for a file.', 'w3', 'write_file', { path: `${FOLDER}/src/main.jsx`, content: ABOVE }),
  step('Building it once more.', 'b4', 'build', { folder: FOLDER }),
  finalStep('The build failed.')
]

/** Changes the entry of the built site to an import outside the curated set and builds it: a build that fails in words. */
export const lodashScripts = (): Script[] => [
  step('Using a package.', 'w1', 'write_file', { path: `${FOLDER}/src/main.jsx`, content: LODASH }),
  step('Building it.', 'b2', 'build', { folder: FOLDER }),
  finalStep('The build failed.')
]

/** A build that fails because the folder holds nothing to build, and a second site started in a folder that is not empty. */
export const refusedScripts = (): Script[] => [
  step('Building a folder that is not there.', 'b5', 'build', { folder: 'nothing' }),
  step('Starting over the site.', 'n2', 'new_site', { template: 'static', folder: FOLDER }),
  finalStep('Both were refused.')
]

/** The size the Files view lists for `path`, or undefined when it is not listed. */
export async function sizeOf (panel: Page, path: string): Promise<string | undefined> {
  return (await filesOf(panel)).find((file) => file.path === path)?.size
}

/** The paths the Files view lists. */
export const pathsOfFiles = async (panel: Page): Promise<string[]> => (await filesOf(panel)).map((file) => file.path)
