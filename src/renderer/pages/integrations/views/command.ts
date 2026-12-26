// How a view asks main for a change: one request, then the page reads the registry again and says why when main
// refused. A refusal is put in words (`refusalWords`), never shown as a code.
import { FOLDER_REMAINS_WORDS, KEPT_REMAINS_WORDS, refusalWords } from '../model.js'
import type { PageContext, Reply } from '../types.js'

/** Sends `type` with `body`; `done` runs with the reply once the page has drawn the result. */
export function command (ctx: PageContext, type: string, body: object, done?: (reply: Reply) => void): void {
  void ctx.request<Reply | undefined>(type, body).then((reply) => {
    const answer: Reply = reply ?? { ok: false, reason: 'invalid-request' }
    const left = !answer.ok ? [] : [...(answer.keptFilesRemain === true ? [KEPT_REMAINS_WORDS] : []), ...(answer.folderRemains === true ? [FOLDER_REMAINS_WORDS] : [])]
    ctx.say(answer.ok ? left.length === 0 ? null : left.join(' ') : refusalWords(answer.reason, answer.detail))
    ctx.refresh()
    done?.(answer)
  })
}
