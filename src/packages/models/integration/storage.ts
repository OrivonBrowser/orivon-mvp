// What the host keeps between starts, in the storage of its own page. A test gives it a map.
export interface KeptText {
  readonly get: (name: string) => string | null
  readonly set: (name: string, value: string) => void
  readonly remove: (name: string) => void
}
