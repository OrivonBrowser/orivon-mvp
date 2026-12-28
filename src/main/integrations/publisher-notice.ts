// The notice after an install whose site has no proven publisher: the integrations are in the lists and held off until the person accepts who publishes them, and nothing else says so at that moment.
import type { PublisherRead } from '../../integrations/publisher.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'

/** What the person is told of `names`, the integrations just added from `origin`; undefined when `read` proved who publishes the site, or no read was made, which holds nothing off. */
export function publisherNotice (origin: string, names: readonly string[], read: PublisherRead | undefined): QuestionSpec | undefined {
  if (read === undefined || read.ok) return undefined
  return {
    kind: 'notice',
    title: 'Added, but not on yet',
    message: `Orivon could not prove who publishes ${formatOriginForDisplay(origin)}, so what you added stays off until you accept its publisher: ${names.join(', ')}. Open Available networks in the toolbar and press Review beside each one.`,
    buttons: ['OK'],
    cancelId: 0
  }
}
