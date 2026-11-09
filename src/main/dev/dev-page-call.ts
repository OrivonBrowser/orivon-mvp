// Test builds only: a call into a hosted page that says what the page threw. A script's own error does not cross
// `executeJavaScript` (it arrives as an empty object, which a spec reports as "Object"), so a call made through this one
// carries the error's name and message back and a failing spec says what failed. Pure over the contents it is handed; the
// seams that use it are compiled out of an ordinary build with the rest of the developer grant's.
import type { WebContents } from 'electron'

/** Calls `window[name](argument)` in the page and returns what it returned; throws an Error naming what the page threw when it threw. */
export async function callPageFunction (contents: Pick<WebContents, 'executeJavaScript'>, name: string, argument: unknown): Promise<unknown> {
  const script = `(async () => { try { return { value: await window[${JSON.stringify(name)}](${JSON.stringify(argument ?? null)}) } } catch (error) { return { thrown: String(error?.name) + ': ' + String(error?.message) } } })()`
  const answer = await contents.executeJavaScript(script) as { readonly value?: unknown, readonly thrown?: string }
  if (answer.thrown !== undefined) throw new Error(`${name} threw ${answer.thrown}`)
  return answer.value
}
