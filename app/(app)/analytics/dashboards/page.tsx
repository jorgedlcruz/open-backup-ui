// Open Backup UI v1.6.0

import { getRequestI18n } from '@/lib/i18n/server'
import { LayoutDashboard } from "lucide-react"

export default async function AnalyticsDashboardsPage() {
    const { t } = await getRequestI18n()
    return (
        <div className="flex flex-col items-center justify-center h-[80vh] space-y-6 lg:p-6 p-4 text-center">
            <div className="p-4 bg-muted/50 rounded-full">
                <LayoutDashboard className="h-12 w-12 text-muted-foreground" />
            </div>
            <div>
                <h2 className="text-2xl font-bold tracking-tight">{t('Analytics Dashboards')}</h2>
                <p className="text-muted-foreground mt-2">
                    {t('Customizable analytics dashboards coming soon.')}
                </p>
            </div>
        </div>
    )
}
