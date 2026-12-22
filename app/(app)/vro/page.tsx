"use client"
// Open Backup UI v1.6.0
import { useI18n } from '@/components/providers/i18n-provider'

export const dynamic = 'force-dynamic'

import { useState, useEffect } from "react"
import { RecoveryPlansTable } from "@/components/recovery-plans-table"
import { veeamApi } from "@/lib/api/veeam-client"
import { VRORecoveryPlan } from "@/lib/types/veeam"

export default function VROPage() {
  const { t } = useI18n()
  const [plans, setPlans] = useState<VRORecoveryPlan[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // const { searchQuery } = useSearch() // Global search removed

  useEffect(() => {
    const fetchPlans = async () => {
      try {
        setLoading(true)
        setError(null)
        const data = await veeamApi.getRecoveryPlans()
        setPlans(data)
      } catch (err) {
        console.error('Failed to fetch recovery plans:', err)
        setError(err instanceof Error ? err.message : 'Failed to fetch recovery plans')
      } finally {
        setLoading(false)
      }
    }

    fetchPlans()

    // Refresh data every 30 seconds
    const interval = setInterval(fetchPlans, 30000)
    return () => clearInterval(interval)
  }, [])

  return (
    <div className="flex-1 overflow-auto">
      <div className="container mx-auto py-8 px-4">
        <div className="mb-6">
          <h1 className="text-3xl font-bold tracking-tight">Veeam Recovery Orchestrator</h1>
          <p className="text-muted-foreground mt-2">
            {t("Monitor and manage your recovery orchestration plans")}
          </p>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-ops-danger/10 border border-ops-danger/30 rounded-lg">
            <p className="text-ops-danger font-medium">{t("Error:")} {t(error)}</p>
            <p className="text-ops-danger text-sm mt-1">
              {t("Please check your VRO API configuration and credentials")}
            </p>
          </div>
        )}

        <RecoveryPlansTable data={plans} loading={loading} />
      </div>
    </div>
  )
}
