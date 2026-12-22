// How builds ended and which templates were used, as counts the hidden page leaves for a bug report. Never a file name, a path or a word of a site.
import { TEMPLATE_IDS } from './templates.js'
import type { TemplateId } from './templates.js'
import type { Tallies, WorkspaceStore } from '../workspace/store.js'

/**
 * How a build ended: `ok`; `import` an import it cannot resolve; `source` a mistake in the site's own code; `check` a file of the build's own parts failed its pin;
 * `time` and `files` and `bytes` a bound; `refused` the folder, the site.json or the workspace turned it away; `failed` the worker did not answer.
 */
export const BUILD_ENDINGS = ['ok', 'import', 'source', 'check', 'time', 'files', 'bytes', 'refused', 'failed'] as const
export type BuildEnding = typeof BUILD_ENDINGS[number]

export interface BuildCounts {
  readonly endings: Readonly<Record<BuildEnding, number>>
  readonly templates: Readonly<Record<TemplateId, number>>
}

const ENDINGS_GROUP = 'builds'
const TEMPLATES_GROUP = 'templates'

export const countBuild = async (store: WorkspaceStore, ending: BuildEnding): Promise<void> => { await store.tally(ENDINGS_GROUP, ending).catch(() => {}) }
export const countTemplate = async (store: WorkspaceStore, id: TemplateId): Promise<void> => { await store.tally(TEMPLATES_GROUP, id).catch(() => {}) }

const countsIn = <T extends string>(names: readonly T[], held: Readonly<Record<string, number>> | undefined): Record<T, number> =>
  Object.fromEntries(names.map((name) => [name, held?.[name] ?? 0])) as Record<T, number>

/** The counts out of what the store tallied, every name present and zero where nothing was counted. */
export const buildCountsOf = (tallies: Tallies): BuildCounts => ({ endings: countsIn(BUILD_ENDINGS, tallies[ENDINGS_GROUP]), templates: countsIn(TEMPLATE_IDS, tallies[TEMPLATES_GROUP]) })
