'use client'
// Open Backup UI v1.4.0

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { englishMessages, loadLocaleMessages } from '@/lib/i18n/catalogs'
import { createLocaleFormatters } from '@/lib/i18n/formatters'
import { detectLocale, LOCALE_COOKIE, normalizePreference, translate, type Locale, type LocalePreference, type Messages, type MessageValues } from '@/lib/i18n/model'

type I18nContextValue = {
  locale: Locale
  preference: LocalePreference
  languageLoadError: boolean
  setLocale: (preference: LocalePreference) => void
  t: (source: string, values?: MessageValues) => string
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string
  formatDate: (value: Date | string | number, options?: Intl.DateTimeFormatOptions) => string
}

const defaultValue: I18nContextValue = {
  locale: 'en', preference: 'auto', languageLoadError:false, setLocale: () => {},
  t: (source, values) => translate(englishMessages, source, values),
  ...createLocaleFormatters('en'),
}
const I18nContext = createContext<I18nContextValue>(defaultValue)

export function I18nProvider({ children, initialLocale = 'en', initialPreference = 'auto', initialMessages = englishMessages }: {
  children: ReactNode; initialLocale?: Locale; initialPreference?: LocalePreference; initialMessages?: Messages
}) {
  const [{locale,messages}, setLanguage] = useState({locale:initialLocale,messages:initialMessages})
  const [preference, setPreference] = useState<LocalePreference>(initialPreference)
  const [languageLoadError,setLanguageLoadError] = useState(false)
  const sequence = useRef(0)
  const requested = useRef(initialPreference)

  const apply = useCallback((next:LocalePreference) => {
    const turn = ++sequence.current
    requested.current = next
    setPreference(next)
    setLanguageLoadError(false)
    const target = next === 'auto' ? detectLocale(navigator.languages) : next
    if (target === initialLocale || target === 'en') {
      setLanguage({locale:target, messages:target === initialLocale ? initialMessages : englishMessages})
      return
    }
    loadLocaleMessages(target).then(messages => {
      if (turn === sequence.current) setLanguage({locale:target,messages})
    }).catch(() => { if (turn === sequence.current) setLanguageLoadError(true) })
  },[initialLocale,initialMessages])

  const setLocale = useCallback((selection: LocalePreference) => {
    const next = normalizePreference(selection)
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${window.location.protocol === 'https:' ? '; Secure' : ''}`
    try { localStorage.setItem(LOCALE_COOKIE, next) } catch { /* Cookies still persist when local storage is unavailable. */ }
    apply(next)
  }, [apply])

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== LOCALE_COOKIE) return
      apply(normalizePreference(event.newValue))
    }
    const onLanguageChange = () => {
      if (requested.current === 'auto') apply('auto')
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('languagechange', onLanguageChange)
    return () => { window.removeEventListener('storage', onStorage); window.removeEventListener('languagechange', onLanguageChange) }
  }, [apply])

  const formatters = useMemo(() => createLocaleFormatters(locale),[locale])
  const value = useMemo<I18nContextValue>(() => ({
    locale, preference, languageLoadError, setLocale,
    t: (source, values) => translate(messages, source, values),
    ...formatters,
  }), [locale, preference, languageLoadError, setLocale, messages, formatters])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n() { return useContext(I18nContext) }

/** Explicit UI copy only; never pass workload names, server messages, or other API data. */
export function Trans({ children, values }: { children: string; values?: MessageValues }) {
  const { t } = useI18n()
  const source = children.trim()
  if (!source) return <>{children}</>
  return <>{children.slice(0, children.indexOf(source))}{t(source, values)}{children.slice(children.indexOf(source) + source.length)}</>
}
