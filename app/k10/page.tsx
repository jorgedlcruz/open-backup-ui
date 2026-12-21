// Open Backup UI v1.6.0
import { AppStatusFooter } from '@/components/app-status-footer'

import { getRequestI18n } from '@/lib/i18n/server'

export default async function K10Page() {
  const { t } = await getRequestI18n()
  return (
    <div className="flex min-h-svh flex-col">
      <div className="container mx-auto py-8 px-4">
        <div className="flex flex-col items-center justify-center min-h-[60vh] text-center">
          <h1 className="text-4xl font-bold tracking-tight mb-4">Kasten K10</h1>
          <p className="text-xl text-muted-foreground mb-8">
            {t('Feature will be added soon')}
          </p>
          <div className="text-sm text-muted-foreground">
            {t('Kasten K10 integration is currently under development')}
          </div>
        </div>
      </div>
      <AppStatusFooter />
    </div>
  )
}
