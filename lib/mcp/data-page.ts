// Open Backup UI v1.4.0
export const object = (input: unknown): Record<string, unknown> =>
  input !== null && typeof input === 'object' && !Array.isArray(input) ? input as Record<string,unknown> : {}

export function field(input: unknown, path: string): unknown {
  if (!path) return input
  return path.split('.').reduce<unknown>((value, key) => {
    const row = object(value)
    return Object.hasOwn(row, key) ? row[key] : undefined
  }, input)
}

// Dotted output keys preserve units and distinguish unrelated nested fields.
// Never serialize an unselected child object, free-form metadata or raw logs.
export function project(input: unknown, fields: string) {
  const result: Record<string,string|number|boolean|null> = {}
  for (const key of fields.split(' ')) {
    const value = field(input, key)
    if (typeof value === 'string') result[key] = value.slice(0, key === 'id' ? 2048 : 1024)
    else if (typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value) || value === null) result[key] = value
  }
  return result
}

export type PageArgs = {offset: number; limit: number; search?: string}
export function collection(raw: unknown, path: string, singleton = false, completeKey?: string) {
  const value = field(raw, path)
  const wrapped = object(value)
  const rows: unknown[] | undefined = Array.isArray(value) ? value
    : Array.isArray(wrapped.data) ? wrapped.data
    : singleton && value !== null && typeof value === 'object' ? [value] : undefined
  const available = !!rows && object(raw).available !== false && wrapped.available !== false && !(wrapped.error && !rows.length)
  const marker = completeKey ? field(raw, completeKey) : wrapped.complete ?? object(raw).complete
  const incomplete = Array.isArray(object(raw).warnings) && (object(raw).warnings as unknown[]).length > 0
  return {rows: rows ?? [], available, complete: available && (typeof marker === 'boolean' ? marker : !incomplete)}
}

export function page<T extends Record<string,unknown>>(records: unknown[], args: PageArgs, select: (r:unknown)=>T, matches: (r:unknown)=>boolean = ()=>true) {
  const items: T[] = []
  const search = args.search?.trim().toLowerCase()
  let total = 0
  let characters = 0
  let full = false
  for (const record of records) {
    if (!matches(record)) continue
    const searchable = search ? select(record) : undefined
    if (searchable && search && !Object.values(searchable).some(value=>typeof value === 'string' && value.toLowerCase().includes(search))) continue
    const position = total++
    if (position < args.offset || full || items.length >= args.limit) continue
    const row = searchable ?? select(record)
    const size = JSON.stringify(row).length
    if (items.length && characters + size > 40000) { full = true; continue }
    items.push(row)
    characters += size
  }
  const next = args.offset + items.length
  return {items, matchingLoaded: total, offset: args.offset, nextOffset: next < total ? next : null}
}
