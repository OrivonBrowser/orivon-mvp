// The page's half of the one-time move of the choices an earlier version kept (`../carry-wire.ts`): the model and the effort are taken where the page holds none of its
// own, and the browser is told the page holds the file, which it then removes. A file that cannot be read as that record holds no choice, and is taken as it is.
import { OFFER_DONE, OFFER_FILE, OFFER_INDEX, OFFER_NOT_READY_STATUS, notReadyOf } from '../../../integrations/host-offer-wire.js'
import type { OfferedFile } from '../../../integrations/host-offer-wire.js'
import { OFFER_WAITING, askUntilAnswered } from '../../../integrations/offer-wait.js'
import { isEffortLevel } from '../../../standards/llm/model-types.js'
import { EARLIER_CONNECTION_FILE } from '../carry-wire.js'
import { MAX_MODEL_ID_CHARS } from './limits.js'
import type { Settings } from './settings.js'

export interface CarryDeps {
  readonly fetch: (input: string, init?: { readonly method?: string, readonly body?: string }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>
  readonly settings: Settings
  readonly sleep: (ms: number) => Promise<void>
}

/** `none`: nothing was offered. `imported`: the file was taken and the browser told. `held`: it could not be, and the next start offers it again. */
export type CarryOutcome = 'none' | 'imported' | 'held'

function keep (settings: Settings, record: unknown): void {
  const { model, effort } = (record ?? {}) as { model?: unknown, effort?: unknown }
  if (settings.model() === undefined && typeof model === 'string' && model !== '' && model.length <= MAX_MODEL_ID_CHARS) settings.setModel(model)
  if (settings.effort() === undefined && isEffortLevel(effort)) settings.setEffort(effort)
}

async function importOnce ({ fetch, settings }: CarryDeps): Promise<CarryOutcome | typeof OFFER_WAITING> {
  let file: OfferedFile | undefined
  try {
    const response = await fetch(OFFER_INDEX)
    if (response.status === OFFER_NOT_READY_STATUS) return notReadyOf(await response.json()) ? OFFER_WAITING : 'none'
    // 404 is "nothing owed", and a move the browser could not make is in its report.
    if (!response.ok) return 'none'
    const { files } = await response.json() as { files?: OfferedFile[] }
    file = Array.isArray(files) ? files.find((each) => each.path === EARLIER_CONNECTION_FILE) : undefined
  } catch {
    return 'none'
  }
  if (file === undefined) return 'none'
  try {
    const read = await fetch(`${OFFER_FILE}?path=${encodeURIComponent(file.path)}`)
    if (!read.ok) return 'held'
    keep(settings, await read.json().catch(() => undefined))
    await fetch(OFFER_DONE, { method: 'POST', body: JSON.stringify({ ok: true, files: [{ path: file.path, size: file.size }] }) })
    return 'imported'
  } catch {
    return 'held'
  }
}

export async function carryChoices (deps: CarryDeps): Promise<CarryOutcome> {
  return await askUntilAnswered({ ask: async () => await importOnce(deps), sleep: deps.sleep, waiting: () => {} })
}
