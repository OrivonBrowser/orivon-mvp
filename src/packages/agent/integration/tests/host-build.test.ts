import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import type { StoredTask } from '../bounds.js'
import type { BuildClient } from '../build/client.js'
import { buildCountsOf } from '../build/counts.js'
import { createAgentHost } from '../host-core.js'
import type { AgentHost } from '../host-core.js'
import type { HostMessage } from '../protocol.js'
import { openConversationStore } from '../store.js'
import type { ConversationStore } from '../store.js'
import { openWorkspaceStore } from '../workspace/store.js'
import type { WorkspaceStore } from '../workspace/store.js'
import { openModel, settled } from './fake-model.js'
import type { FakeModel } from './fake-model.js'

const usage = { inputTokens: 10, outputTokens: 5 }
const FILE_TOOLS = ['list_files', 'read_file', 'write_file', 'edit_file', 'search_files']

describe('the hidden page of the built-in agent with a build worker', () => {
  let store: ConversationStore
  let workspace: WorkspaceStore
  let model: FakeModel
  let clock: number
  let ids: number
  let asked: Array<{ entry: string, files: string[] }>
  const client: BuildClient = {
    build: async (entry, files) => {
      asked.push({ entry, files: files.map((file) => file.path) })
      return { kind: 'built', outputs: [{ path: 'main.js', text: 'console.log(1)' }], warnings: [] }
    }
  }
  const hostWith = (build?: BuildClient): AgentHost => createAgentHost({
    store, workspace, ...build === undefined ? {} : { build }, model: async () => model.handle, post: (_message: HostMessage) => {}, now: () => ++clock, newId: () => `id${String(++ids)}`
  })
  const call = (id: string, name: string, args: Record<string, unknown>): unknown => ({ type: 'toolCall', id, name, arguments: JSON.stringify(args) })
  async function toolStep (id: string, name: string, args: Record<string, unknown>): Promise<void> {
    model.push(call(id, name, args))
    model.finish({ stopReason: 'tool', usage })
    await settled()
  }
  const taskOf = async (): Promise<StoredTask | undefined> => (await store.get('id1'))?.tasks?.at(-1)

  beforeEach(async () => {
    store = await openConversationStore(new IDBFactory())
    workspace = await openWorkspaceStore(new IDBFactory(), () => ++clock)
    model = openModel()
    clock = 1000
    ids = 0
    asked = []
  })

  it('offers the two tools that make a site beside the five of the files when it has a worker, and only the five without one', async () => {
    const withWorker = hostWith(client)
    const sending = withWorker.handle({ type: 'send', id: null, text: 'make a site' })
    await settled()
    expect(model.requests[0]?.tools?.map((tool) => tool.name)).toEqual([...FILE_TOOLS, 'new_site', 'build'])
    model.finish({ stopReason: 'end', usage })
    await sending
  })

  it('offers the five tools of the files and no more while it has no worker', async () => {
    const sending = hostWith().handle({ type: 'send', id: null, text: 'make a site' })
    await settled()
    expect(model.requests[0]?.tools?.map((tool) => tool.name)).toEqual(FILE_TOOLS)
    model.finish({ stopReason: 'end', usage })
    await sending
  })

  it('works a task that starts a site and builds it, and keeps the counts of both for the report', async () => {
    const sending = hostWith(client).handle({ type: 'send', id: null, text: 'make a site' })
    await settled()
    await toolStep('c1', 'new_site', { template: 'app', folder: 'site' })
    await toolStep('c2', 'build', { folder: 'site' })
    model.push({ type: 'text', text: 'Built.' })
    model.finish({ stopReason: 'end', usage })
    await sending
    expect(asked).toEqual([{ entry: 'src/main.jsx', files: ['index.html', 'src/main.jsx', 'style.css'] }])
    expect((await workspace.files()).map((file) => file.path)).toEqual(['site/dist/index.html', 'site/dist/main.js', 'site/dist/style.css', 'site/index.html', 'site/site.json', 'site/src/main.jsx', 'site/style.css'])
    const task = await taskOf()
    expect(task?.steps.flatMap((step) => step.kind === 'model' ? step.calls.map((each) => [each.name, each.outcome]) : [])).toEqual([['new_site', 'ok'], ['build', 'ok']])
    const counts = buildCountsOf(await workspace.tallies())
    expect(counts.endings.ok).toBe(1)
    expect(counts.templates).toEqual({ static: 0, app: 1 })
  })

  it('takes the checkpoint of a step before the first file of that step is written, so one step\'s build can be taken back whole', async () => {
    const sending = hostWith(client).handle({ type: 'send', id: null, text: 'make a site' })
    await settled()
    await toolStep('c1', 'new_site', { template: 'static', folder: 'site' })
    await toolStep('c2', 'build', { folder: 'site' })
    model.finish({ stopReason: 'end', usage })
    await sending
    const [newest] = await workspace.checkpoints()
    expect(newest).toMatchObject({ step: 2, added: 2 })
    await workspace.restore(newest?.seq ?? 0)
    expect((await workspace.files()).map((file) => file.path)).toEqual(['site/index.html', 'site/site.json', 'site/style.css'])
  })
})
