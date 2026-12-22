// The person's three choices for this connection, kept in the package's own storage, which the hidden page and the package's page share: the model a call that names
// none runs, the effort it works at, and whether a call that costs money may answer when the plan cannot (off until the person turns it on).
import { MAX_MODEL_ID_CHARS } from './limits.js'

export interface Settings {
  model: () => string | undefined
  effort: () => string | undefined
  paid: () => boolean
  setModel: (model: string | null) => void
  setEffort: (effort: string | null) => void
  setPaid: (on: boolean) => void
}

export interface KeyValue {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export function createSettings (storage: KeyValue): Settings {
  const read = (key: string): string | undefined => {
    const value = storage.getItem(key)
    return value === null || value === '' || value.length > MAX_MODEL_ID_CHARS ? undefined : value
  }
  const write = (key: string, value: string | null): void => { if (value === null) storage.removeItem(key); else storage.setItem(key, value) }
  return {
    model: () => read('model'),
    effort: () => read('effort'),
    paid: () => storage.getItem('paid') === '1',
    setModel: (model) => { write('model', model) },
    setEffort: (effort) => { write('effort', effort) },
    setPaid: (on) => { write('paid', on ? '1' : null) }
  }
}
