// One question that several callers wait on: an identical request joins the one that is open. The question is withdrawn only once
// every caller has given up, and each stops waiting when its own signal says so. No Electron.

export interface SharedQuestion {
  readonly answer: Promise<boolean>
  readonly withdraw: AbortController
  /** How many callers have not given up. */
  waiting: number
}

/** `put` asks the question, and takes it back when `withdrawn` aborts. A question already withdrawn is not joined: the next caller asks again. */
export async function askShared (open: Map<string, SharedQuestion>, key: string, abandoned: AbortSignal | undefined, put: (withdrawn: AbortSignal) => Promise<boolean>): Promise<boolean> {
  let question = open.get(key)
  if (question === undefined || question.withdraw.signal.aborted) {
    const withdraw = new AbortController()
    if (abandoned?.aborted === true) withdraw.abort()
    const made: SharedQuestion = {
      withdraw,
      waiting: 0,
      // Forgotten before any caller reads the answer, so a later request asks afresh.
      answer: put(withdraw.signal).finally(() => { if (open.get(key) === made) open.delete(key) })
    }
    open.set(key, made)
    question = made
  }
  return await waitFor(question, abandoned)
}

/** The answer for one caller. The last one to give up withdraws the question and waits for what it comes to. */
async function waitFor (question: SharedQuestion, abandoned: AbortSignal | undefined): Promise<boolean> {
  question.waiting += 1
  if (abandoned === undefined) return await question.answer
  return await new Promise<boolean>((resolve, reject) => {
    const gone = (): void => {
      question.waiting -= 1
      if (question.waiting === 0) question.withdraw.abort()
      else resolve(false)
    }
    if (abandoned.aborted) gone()
    else abandoned.addEventListener('abort', gone, { once: true })
    void question.answer.then(resolve, reject).finally(() => { abandoned.removeEventListener('abort', gone) })
  })
}
