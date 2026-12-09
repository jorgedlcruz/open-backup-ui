"use client"
// Open Backup UI v1.5.0

import { GlobalSearch, type GlobalSearchProps } from "@/components/global-search"
import { ModeToggle } from "@/components/mode-toggle"
import { ItalyRadio } from '@/components/italy-radio'
import { ReleaseNotification } from '@/components/settings/release-notification'

export function AppHeader(props: GlobalSearchProps) {
  return (
    <div data-slot="app-header" className="md:sticky top-0 z-40 bg-background border-b">
      <div className="flex items-center gap-3 px-3 py-3 md:gap-4 md:px-6">
        <div className="min-w-0 flex-1 max-w-md">
          <GlobalSearch {...props} />
        </div>
        <ModeToggle />
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <ReleaseNotification />
          <ItalyRadio />
        </div>
      </div>
    </div>
  )
}
