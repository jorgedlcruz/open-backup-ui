'use client'
// Open Backup UI v1.5.0

import { useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import styles from './inspection-filter.module.css'

type Option = { value: string; label: string; searchText?: string }
type InspectionFilterProps = {
  title: string
  options: Option[]
  selected: string[]
  onChange: (values: string[]) => void
  searchable?: boolean
  emptyLabel?: string
}

export function InspectionFilter({ title, options, selected, onChange, searchable, emptyLabel }: InspectionFilterProps) {
  const { t, locale, formatNumber } = useI18n()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const count = selected.length
  const selectedText = t('{count} selected', { count: formatNumber(count) })
  const summary = count === 0 ? emptyLabel ?? t('All')
    : count === 1 ? options.find(option => option.value === selected[0])?.label ?? selectedText
    : selectedText
  const needle = query.trim().toLocaleLowerCase(locale)
  const visible = needle ? options.filter(option =>
    [option.label, option.value, option.searchText].some(value => value?.toLocaleLowerCase(locale).includes(needle))
  ) : options

  function changeOpen(next: boolean) {
    setOpen(next)
    if (!next) setQuery('')
  }
  return <Popover open={open} onOpenChange={changeOpen}>
    <PopoverTrigger asChild>
      <button type="button" className={styles.trigger} data-filter-active={count > 0 || undefined} title={title + ' · ' + summary}>
        <span>{title}</span><strong>{summary}</strong><ChevronDown size={13} aria-hidden />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" sideOffset={5} collisionPadding={8} aria-label={title} className={styles.popover}>
      {searchable && <label className={styles.search}>
        <Search size={15} aria-hidden />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)}
          aria-label={t('Search {title} options', { title })} placeholder={t('Find an option…')} />
      </label>}
      <div className={styles.options} role="group" aria-label={title}>
        {visible.map(option => <label key={option.value} className={styles.option} title={option.label}>
          <input type="checkbox" checked={selected.includes(option.value)} onChange={event =>
            onChange(event.target.checked ? [...selected, option.value] : selected.filter(value => value !== option.value))
          } />
          <span>{option.label}</span>
        </label>)}
        {!visible.length && <p className={styles.empty} role="status">{t('No matching options')}</p>}
      </div>
      {count > 0 && <button type="button" className={styles.clear} onClick={() => {
        onChange([])
        changeOpen(false)
      }}>{t('Clear selection')}</button>}
    </PopoverContent>
  </Popover>
}
