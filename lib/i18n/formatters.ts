// Open Backup UI v1.4.0
import type { Locale } from './model'

function optionsKey(options?: object): string | null {
  if (options === undefined) return '[]'
  // The Intl constructors also accept inherited options and accessor properties.
  // Let Intl evaluate those directly; reading them for a key could change their value.
  if (!options || ![Object.prototype,null].includes(Object.getPrototypeOf(options))) return null
  const pairs: [string,string | number | boolean][] = []
  for (const key of Object.getOwnPropertyNames(options).sort()) {
    const property = Object.getOwnPropertyDescriptor(options,key)!
    if (!('value' in property)) return null
    const value:unknown = property.value
    if (value === undefined) continue
    if (typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' || typeof value === 'boolean') pairs.push([key,value])
    else return null
  }
  return JSON.stringify(pairs)
}

function cacheFormatter<O extends object,F extends object>(create:(options?:O)=>F) {
  const recent = new Map<string,F>()
  return (options?:O) => {
    const key = optionsKey(options)
    if (key === null) return create(options)
    const cached = recent.get(key)
    if (cached) recent.delete(key)
    const formatter = cached ?? create(options)
    if (recent.size === 40) recent.delete(recent.keys().next().value!)
    recent.set(key,formatter)
    return formatter
  }
}

export function createLocaleFormatters(locale:Locale) {
  const number = cacheFormatter((options?:Intl.NumberFormatOptions) => new Intl.NumberFormat(locale,options))
  const date = cacheFormatter((options?:Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale,options))
  return {
    formatNumber:(value:number,options?:Intl.NumberFormatOptions) => number(options).format(value),
    formatDate:(value:Date|string|number,options?:Intl.DateTimeFormatOptions) => date(options).format(new Date(value)),
  }
}
