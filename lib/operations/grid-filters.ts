// Open Backup UI v1.4.0
/** Count individual selections, including a nonempty search. Sorting and view preferences are separate. */
export function activeGridFilters(filters: Record<string, string | string[] | boolean>) {
  return Object.entries(filters).reduce((count, [key, value]) => {
    if (Array.isArray(value)) return count + value.length
    if (typeof value === 'boolean') return count + Number(value)
    return count + Number(Boolean(value.trim()) && (key === 'query' || value !== 'all'))
  }, 0)
}
