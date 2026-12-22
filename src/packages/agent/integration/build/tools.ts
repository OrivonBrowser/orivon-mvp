// The two tools that make a site: `new_site` writes a template into an empty folder of the workspace, and `build` bundles a folder into its `dist/`. They touch the
// workspace and the build worker and nothing else: no host program runs, no file of the person's is opened, no network is reached. A build writes nothing
// unless it succeeds, and the checkpoint of the step is taken before the first file of `dist/` is written.
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import { checkPath } from '../workspace/paths.js'
import type { StepKey } from '../workspace/checkpoints.js'
import type { ToolScope } from '../workspace/tools.js'
import type { WorkspaceStore } from '../workspace/store.js'
import { MAX_BUILD_MS, OUTPUT_FOLDER, SITE_FILE } from './bounds.js'
import type { BuildClient } from './client.js'
import { countBuild, countTemplate } from './counts.js'
import { CURATED_SPECIFIERS } from './curated-set.js'
import type { BuildEnding } from './counts.js'
import { copiedFiles, planOutput, sourcesOf } from './output.js'
import type { Problem } from './resolve.js'
import { readSiteConfig } from './site-config.js'
import { TEMPLATES, TEMPLATE_IDS, templateOf } from './templates.js'

interface Done {
  readonly ok: boolean
  readonly words: string
}

const reply = (done: Done): AgentToolResult<undefined> => ({ content: [{ type: 'text', text: done.words }], details: undefined, ...(done.ok ? {} : { isError: true }) })

const TEXT = { type: 'string' } as const

/** The most file names a result lists. */
const LISTED = 12

const folderOf = (input: unknown): { readonly ok: true, readonly folder: string } | { readonly ok: false, readonly words: string } => {
  const checked = checkPath(typeof input === 'string' ? input.replace(/\/+$/, '') : input)
  return checked.ok ? { ok: true, folder: checked.path } : { ok: false, words: checked.words }
}

const names = (paths: readonly string[]): string => paths.length > LISTED ? `${paths.slice(0, LISTED).join(', ')} and ${String(paths.length - LISTED)} more` : paths.join(', ')

/** How a failed build is told: the first problem decides what kind of failure it counts as, and every problem is listed. */
const failure = (problems: readonly Problem[]): { readonly ending: BuildEnding, readonly words: string } => ({
  ending: problems.some((problem) => problem.kind === 'check') ? 'check' : problems.some((problem) => problem.kind === 'import') ? 'import' : 'source',
  words: `The build failed, and nothing was written.\n${problems.map((problem) => `- ${problem.words}`).join('\n')}`
})

export function createBuildTools (store: WorkspaceStore, scope: ToolScope, client: BuildClient): AgentTool<any>[] {
  const key = (): StepKey => ({ task: scope.task, step: scope.step(), note: scope.note })

  async function newSite (params: { template: string, folder: string }): Promise<Done> {
    const template = templateOf(params.template)
    if (template === undefined) return { ok: false, words: `There is no template "${String(params.template)}". The templates are ${TEMPLATES.map((each) => `${each.id} (${each.title.toLowerCase()})`).join(' and ')}.` }
    const where = folderOf(params.folder)
    if (!where.ok) return { ok: false, words: where.words }
    const files = template.files.map((file) => ({ path: `${where.folder}/${file.path}`, text: file.text }))
    for (const file of files) {
      const checked = checkPath(file.path)
      if (!checked.ok) return { ok: false, words: `The folder "${where.folder}" is too deep for this template: ${checked.words}` }
    }
    const result = await store.replaceFolder(where.folder, files, key(), { emptyOnly: true })
    if (!result.ok) {
      return { ok: false, words: result.reason === 'not-empty' ? `The folder "${where.folder}" already holds files, so nothing was written. Choose a folder that is empty or does not exist yet.` : `Nothing was written. ${result.words}` }
    }
    await countTemplate(store, template.id)
    const next = template.id === 'app' ? 'Change src/main.jsx and the other files, then call build.' : 'Change index.html and style.css, then call build.'
    return { ok: true, words: `Created ${template.title.toLowerCase()} in ${where.folder}: ${names(template.files.map((file) => file.path))}. ${next}` }
  }

  async function build (params: { folder: string }): Promise<Done & { readonly ending: BuildEnding }> {
    const refused = (words: string): Done & { ending: BuildEnding } => ({ ok: false, words, ending: 'refused' })
    const where = folderOf(params.folder)
    if (!where.ok) return refused(where.words)
    const { folder } = where
    const inside = (await store.readAll()).filter((file) => file.path.startsWith(`${folder}/`)).map((file) => ({ path: file.path.slice(folder.length + 1), text: file.text }))
    if (inside.length === 0) return refused(`There are no files in "${folder}". Create the site there first, with new_site or with write_file.`)
    const config = readSiteConfig(inside.find((file) => file.path === SITE_FILE)?.text)
    if (!config.ok) return refused(`${config.words} Nothing was built.`)
    const sources = sourcesOf(inside)
    let made: Array<{ path: string, text: string }> = []
    let warnings: readonly string[] = []
    if (config.config.entry !== null) {
      const result = await client.build(config.config.entry, sources)
      if (result.kind === 'time') return { ok: false, ending: 'time', words: `The build took longer than ${String(MAX_BUILD_MS / 1000)} seconds, so it was stopped and nothing was written. Make the site smaller or simpler.` }
      if (result.kind === 'crashed') return { ok: false, ending: 'failed', words: 'The build could not run just now, and nothing was written. Try it again.' }
      if (result.kind === 'failed') return { ok: false, ...failure(result.problems) }
      made = [...result.outputs]
      warnings = result.warnings
    }
    const plan = planOutput(copiedFiles(sources, config.config.entry !== null), made)
    if (!plan.ok) return { ok: false, ending: plan.reason === 'clash' ? 'refused' : plan.reason, words: plan.words }
    const target = `${folder}/${OUTPUT_FOLDER}`
    const written = await store.replaceFolder(target, plan.files.map((file) => ({ path: `${target}/${file.path}`, text: file.text })), key())
    if (!written.ok) return refused(`Nothing was written. ${written.words}`)
    const listed = names(plan.files.map((file) => `${OUTPUT_FOLDER}/${file.path}`))
    const kept = written.changed ? '' : ' It was already built like this, so nothing changed.'
    const warned = warnings.length === 0 ? '' : `\nWarnings:\n${warnings.map((warning) => `- ${warning}`).join('\n')}`
    return { ok: true, ending: 'ok', words: `Built ${folder}: ${String(plan.files.length)} files, ${String(plan.bytes)} bytes, in ${target}: ${listed}.${kept}${warned}` }
  }

  /** Runs one call to a tool of the site, and answers a failure of the store in words, never as a stack. */
  async function guarded<T extends Done>(call: () => Promise<T>): Promise<T | Done> {
    try {
      return await call()
    } catch {
      return { ok: false, words: 'The workspace could not be reached just now. Try the call again.' }
    }
  }

  return [
    {
      name: 'new_site',
      label: 'Start a site',
      description: `Start a site in a folder of your workspace from a template: ${TEMPLATES.map((each) => `${each.id} (${each.title.toLowerCase()}: ${each.why})`).join('; ')}. The folder must be empty or not exist yet. Then change its files and call build.`,
      parameters: {
        type: 'object',
        properties: {
          template: { ...TEXT, enum: [...TEMPLATE_IDS], description: 'Which template to start from.' },
          folder: { ...TEXT, description: 'The folder to write it into, such as mysite. It must be empty or not exist yet.' }
        },
        required: ['template', 'folder']
      },
      execute: async (_id, params: { template: string, folder: string }) => reply(await guarded(async () => await newSite(params)))
    },
    {
      name: 'build',
      label: 'Build a site',
      description: `Build the site in a folder of your workspace into ${OUTPUT_FOLDER}/ inside it, replacing what ${OUTPUT_FOLDER}/ held. The ${SITE_FILE} in the folder names the entry file to bundle, and with none the files are copied as they stand. ` +
        `An import may name a file inside the folder, or a package of this set and no other: ${CURATED_SPECIFIERS.join(', ')}. ` +
        'A build has no network, so any other package is an error. Nothing is written when the build fails. A person can restore the workspace to before this step.',
      parameters: {
        type: 'object',
        properties: { folder: { ...TEXT, description: 'The site\'s folder, such as mysite.' } },
        required: ['folder']
      },
      execute: async (_id, params: { folder: string }) => {
        const done = await guarded(async () => await build(params))
        if ('ending' in done) await countBuild(store, done.ending)
        else await countBuild(store, 'failed')
        return reply(done)
      }
    }
  ]
}
