// Open Backup UI v1.6.0
import { useI18n } from '@/components/providers/i18n-provider'
import { useState } from "react"
import { veeamApi } from "@/lib/api/veeam-client"
import { Button } from "@/components/ui/button"
import { Loader2, CheckCircle2, XCircle } from "lucide-react"
import { StorageConfig } from "./storage-selector"
import { ScheduleConfig } from "./schedule-selector"
import { VeeamInventoryItem } from "@/lib/types/veeam"

interface ReviewStepProps {
    platform?: string
    formData: {
        name: string;
        description: string;
        selectedVMs: VeeamInventoryItem[];
        storage: StorageConfig;
        schedule: ScheduleConfig;
    }
    onSuccess: () => void
}

export function ReviewStep({ platform, formData, onSuccess }: ReviewStepProps) {
  const { t } = useI18n()

    const [isSubmitting, setIsSubmitting] = useState(false)
    const [submitStatus, setSubmitStatus] = useState<'idle' | 'success' | 'error'>('idle')
    const [errorMessage, setErrorMessage] = useState<string | null>(null)

    const handleSubmit = async () => {
        setIsSubmitting(true)
        setSubmitStatus('idle')
        setErrorMessage(null)

        try {
            const isHyperV = platform === 'hyperv'
            const payload = {
                name: formData.name,
                description: formData.description,
                type: isHyperV ? "HyperVBackup" : "VSphereBackup",
                isHighPriority: false,
                virtualMachines: {
                    includes: formData.selectedVMs.map(vm => ({
                        type: vm.type,
                        hostName: vm.hostName,
                        name: vm.name,
                        objectId: vm.objectId,
                        platform: vm.platform || (isHyperV ? "HyperV" : "Vmware")
                    }))
                },
                storage: {
                    backupRepositoryId: formData.storage.repositoryId,
                    backupProxies: {
                        automaticSelection: formData.storage.proxyId === 'auto',
                        selectedProxyIds: formData.storage.proxyId !== 'auto' ? [formData.storage.proxyId] : []
                    },
                    retentionPolicy: {
                        type: "Days",
                        quantity: formData.storage.retentionDays
                    },
                    advancedSettings: {
                        backupModeType: formData.storage.activeFullsEnabled ? "ReverseIncremental" : "Incremental",
                        syntheticFulls: {
                            isEnabled: formData.storage.syntheticFullsEnabled,
                            weeklySchedule: {
                                days: formData.storage.syntheticFullsDays
                            }
                        },
                        activeFulls: {
                            isEnabled: formData.storage.activeFullsEnabled,
                            weeklySchedule: {
                                days: formData.storage.activeFullsDays
                            }
                        },
                        storageOptimization: "LocalTarget",
                        ...(isHyperV ? {
                            hyperV: {
                                guestQuiescence: { isEnabled: false, crashConsistentBackup: false },
                                changedBlockTracking: true,
                                volumeSnapshots: true
                            }
                        } : {})
                    }
                },
                guestProcessing: {
                    appAwareProcessing: {
                        isEnabled: formData.schedule.applicationAwareProcessing
                    },
                    guestFSIndexing: {
                        isEnabled: false
                    }
                },
                schedule: {
                    runAutomatically: formData.schedule.enableSchedule,
                    daily: formData.schedule.enableSchedule ? {
                        type: formData.schedule.dailyType,
                        times: [formData.schedule.dailyTime]
                    } : undefined
                }
            }

            const response = await veeamApi.createBackupJob(payload) as { error?: string }

            if (response && response.error) {
                throw new Error(String(response.error))
            }

            setSubmitStatus('success')
            onSuccess() // Callback to maybe redirect or show success UI

        } catch (error: unknown) {
            console.error("Job Creation Error:", error)
            setSubmitStatus('error')
            const err = error as { message?: string }
            setErrorMessage(err.message || t("Failed to create backup job"))
        } finally {
            setIsSubmitting(false)
        }
    }

    return (
        <div className="space-y-6">
            <h3 className="text-lg font-medium border-b pb-2">{t("Review Summary")}</h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-4">
                    <div>
                        <span className="font-semibold block text-muted-foreground">{t("Job Name")}</span>
                        {formData.name}
                    </div>
                    <div>
                        <span className="font-semibold block text-muted-foreground">{t("Description")}</span>
                        {formData.description || <span className="italic text-muted-foreground">{t("None")}</span>}
                    </div>
                    <div>
                        <span className="font-semibold block text-muted-foreground">{t("Virtual machines")} ({formData.selectedVMs.length})</span>
                        <ul className="list-disc pl-5 mt-1 text-muted-foreground">
                            {formData.selectedVMs.slice(0, 3).map(vm => (
                                <li key={vm.objectId}>{vm.name}</li>
                            ))}
                            {formData.selectedVMs.length > 3 && (
                                <li>{t("…and {count} more", { count: formData.selectedVMs.length - 3 })}</li>
                            )}
                            {formData.selectedVMs.length === 0 && (
                                <li className="text-ops-danger font-medium list-none -ml-5">{t("Warning: No VMs selected")}</li>
                            )}
                        </ul>
                    </div>
                </div>

                <div className="space-y-4">
                    <div>
                        <span className="font-semibold block text-muted-foreground">{t("Storage")}</span>
                        <div>{t("Repository:")} {formData.storage.repositoryId ? t("Configured") : <span className="text-ops-danger font-medium">{t("Missing")}</span>}</div>
                        <div>{t("Proxy:")} {formData.storage.proxyId === 'auto' ? t("Automatic") : t("Specific Selection")}</div>
                        <div>{t("Retention:")} {formData.storage.retentionDays} {t("Days")}</div>
                    </div>
                    <div>
                        <span className="font-semibold block text-muted-foreground">{t("Schedule")}</span>
                        <div>{t("Enabled:")} {formData.schedule.enableSchedule ? t("Yes") : t("No")}</div>
                        {formData.schedule.enableSchedule && (
                            <div>{t("{frequency} at {time}", { frequency: formData.schedule.dailyType === "Everyday" ? t("Everyday") : formData.schedule.dailyType === "Workdays" ? t("Workdays (Mon-Fri)") : t("Weekends (Sat-Sun)"), time: formData.schedule.dailyTime })}</div>
                        )}
                        <div>{t("App-Aware Processing:")} {formData.schedule.applicationAwareProcessing ? t("Yes") : t("No")}</div>
                    </div>
                </div>
            </div>

            {submitStatus === 'error' && (
                <div className="p-4 bg-ops-danger/10 text-ops-danger rounded-md flex items-start border border-ops-danger/30">
                    <XCircle className="h-5 w-5 mr-2 shrink-0 mt-0.5" />
                    <div>
                        <p className="font-medium">{t("Job Creation Failed")}</p>
                        <p className="text-sm mt-1">{errorMessage}</p>
                    </div>
                </div>
            )}

            {submitStatus === 'success' && (
                <div className="p-4 bg-ops-success/10 text-ops-success rounded-md flex items-start border border-ops-success/30">
                    <CheckCircle2 className="h-5 w-5 mr-2 shrink-0 mt-0.5" />
                    <div>
                        <p className="font-medium">{t("Job Created Successfully")}</p>
                        <p className="text-sm mt-1">{t("The backup job “{name}” has been created and will appear in the console shortly.", { name: formData.name })}</p>
                    </div>
                </div>
            )}

            <div className="flex justify-end pt-4 border-t">
                <Button
                    onClick={handleSubmit}
                    disabled={isSubmitting || submitStatus === 'success' || !formData.name || formData.selectedVMs.length === 0 || !formData.storage.repositoryId}
                    className="w-full sm:w-auto"
                >
                    {isSubmitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    {submitStatus === 'success' ? t("Job Created") : t("Create Job")}
                </Button>
            </div>
        </div>
    )
}
