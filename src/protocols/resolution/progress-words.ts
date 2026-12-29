// Words a step's line is made of when more than one provider says the same kind of thing, so every integration reads alike on the loading screen.

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/** `512 B`, `120 KB`, `1.2 MB`: binary units, one decimal below 10 and only when it is not zero, none for plain bytes. */
export function bytesText (bytes: number): string {
  let value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0
  let unit = 0
  while ((value >= 1024 || (unit > 0 && Math.round(value) >= 1024)) && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  if (unit === 0) return `${String(Math.round(value))} B`
  const text = value < 10 ? value.toFixed(1).replace(/\.0$/, '') : String(Math.round(value))
  return `${text} ${UNITS[unit] ?? 'TB'}`
}
