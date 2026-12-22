// The error a model provider throws, built where no broker is at hand: a page. It has the shape of `OrivonError`, so whoever reads a `code` reads this one.
import type { OrivonError, OrivonErrorCode } from '../../contracts/index.js'

export function llmError (code: OrivonErrorCode, message: string, platformCode?: string): OrivonError {
  const error = Object.assign(new Error(message), { code, ...(platformCode === undefined ? {} : { platformCode }) })
  error.name = 'OrivonError'
  return error
}
