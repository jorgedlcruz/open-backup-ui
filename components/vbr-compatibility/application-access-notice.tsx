'use client'
// Open Backup UI v1.5.0

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Info, X } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'

export function VbrApplicationAccessNotice() {
  const pathname = usePathname()
  const usesVbr = /^\/(vbr|overview|settings\/identity)(\/|$)/.test(pathname) || pathname === '/settings/licensing'
  return usesVbr ? <AccessNotice key={pathname} /> : null
}

function AccessNotice() {
  const { t } = useI18n()
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    const timeout = window.setTimeout(() => setVisible(false), 5000)
    return () => window.clearTimeout(timeout)
  }, [])

  if (!visible) return null

  return (
    <aside className="fixed right-3 top-3 z-50 flex w-96 max-w-[calc(100vw-1.5rem)] items-start gap-3 rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg sm:right-5 sm:top-5">
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
      <div role="status" aria-atomic="true" className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{t('VBR application sign-in')}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {t('Some VBR data and actions may be unavailable. For broader access, use a username and password for an account with the required VBR permissions.')}
        </p>
      </div>
      <Button type="button" size="icon-sm" variant="ghost" className="-mr-1 -mt-1" aria-label={t('Close')} onClick={() => setVisible(false)}>
        <X aria-hidden="true" />
      </Button>
    </aside>
  )
}
