// Open Backup UI v1.5.0
import type { Locale, Messages } from './model'

// Source strings are the English fallback. The catalog parity test checks these overrides.
export const englishMessages: Messages = {
  '{count} results': 'Results: {count}',
  'horizon.vbr.inventoryPartial': 'Some VBR backup objects could not be listed.',
  'horizon.vbr.pointsUnknown': 'VBR could not confirm the closest restore point for some workloads.',
}

const loaders = {
  es: () => import('./messages/es.json'),
  de: () => import('./messages/de.json'),
  ru: () => import('./messages/ru.json'),
  fr: () => import('./messages/fr.json'),
  'pt-BR': () => import('./messages/pt-BR.json'),
  'zh-CN': () => import('./messages/zh-CN.json'),
  ja: () => import('./messages/ja.json'),
  it: () => import('./messages/it.json'),
  ko: () => import('./messages/ko.json'),
  hi: () => import('./messages/hi.json'),
} satisfies Record<Exclude<Locale,'en'>, () => Promise<{default:Messages}>>

const loaded = new Map<Locale,Promise<Messages>>()

export function loadLocaleMessages(locale:Locale): Promise<Messages> {
  if (locale === 'en') return Promise.resolve(englishMessages)
  const cached = loaded.get(locale)
  if (cached) return cached
  const pending = loaders[locale]().then(({default:messages}) =>
    Object.fromEntries(Object.entries(messages).filter(([source,translated]) => source !== translated))
  ).catch(error => { loaded.delete(locale); throw error })
  loaded.set(locale,pending)
  return pending
}
