// Open Backup UI v1.6.0
import { useI18n } from '@/components/providers/i18n-provider'
import { useState, useEffect } from "react"
import { VeeamProxy, VeeamRepository } from "@/lib/types/veeam"
import { veeamApi } from "@/lib/api/veeam-client"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Loader2, HardDrive, Network } from "lucide-react"

export interface StorageConfig {
    repositoryId: string
    proxyId: string // 'auto' or specific GUID
    retentionDays: number
    syntheticFullsEnabled: boolean
    syntheticFullsDays: string[]
    activeFullsEnabled: boolean
    activeFullsDays: string[]
}

interface StorageSelectorProps {
    value: StorageConfig
    onChange: (config: StorageConfig) => void
}

export function StorageSelector({ value, onChange }: StorageSelectorProps) {
  const { t, formatDate } = useI18n()

    const [repositories, setRepositories] = useState<VeeamRepository[]>([])
    const [proxies, setProxies] = useState<VeeamProxy[]>([])
    const [loadingRepos, setLoadingRepos] = useState(true)
    const [loadingProxies, setLoadingProxies] = useState(true)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        const fetchInfrastructure = async () => {
            try {
                // Fetch Repositories
                const repos = await veeamApi.getRepositories()
                setRepositories(repos)
                // Auto-select first repo if none selected
                if (repos.length > 0 && !value.repositoryId) {
                    onChange({ ...value, repositoryId: repos[0].id })
                }
                setLoadingRepos(false)

                // Fetch Proxies
                const proxies = await veeamApi.getBackupProxies()
                setProxies(proxies)
                setLoadingProxies(false)
            } catch (err) {
                console.error("Failed to load infrastructure", err)
                setError("Failed to load backup infrastructure map.")
                setLoadingRepos(false)
                setLoadingProxies(false)
            }
        }

        fetchInfrastructure()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const daysOfWeek = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

    const toggleDay = (target: 'synthetic' | 'active', day: string) => {
        if (target === 'synthetic') {
            const days = value.syntheticFullsDays.includes(day)
                ? value.syntheticFullsDays.filter(d => d !== day)
                : [...value.syntheticFullsDays, day]
            onChange({ ...value, syntheticFullsDays: days })
        } else {
            const days = value.activeFullsDays.includes(day)
                ? value.activeFullsDays.filter(d => d !== day)
                : [...value.activeFullsDays, day]
            onChange({ ...value, activeFullsDays: days })
        }
    }

    if (error) {
        return <div className="p-4 text-center text-ops-danger bg-ops-danger/10 rounded-md border border-ops-danger/30">{t(error)}</div>
    }

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

                {/* Infrastructure Selection */}
                <div className="space-y-4">
                    <h3 className="text-lg font-medium border-b pb-2">{t("Infrastructure")}</h3>

                    <div className="space-y-2">
                        <Label htmlFor="repository" className="flex items-center">
                            <HardDrive className="h-4 w-4 mr-2" />
                            {t("Backup Repository")} <span className="text-ops-danger ml-1">*</span>
                        </Label>
                        {loadingRepos ? (
                            <div className="flex items-center h-10 px-3 border rounded-md bg-muted/50 text-muted-foreground">
                                <Loader2 className="h-4 w-4 animate-spin mr-2" /> {t("Loading repositories...")}
                            </div>
                        ) : (
                            <Select value={value.repositoryId} onValueChange={(val) => onChange({ ...value, repositoryId: val })}>
                                <SelectTrigger id="repository">
                                    <SelectValue placeholder={t("Select Backup Repository")} />
                                </SelectTrigger>
                                <SelectContent>
                                    {repositories.map(repo => (
                                        <SelectItem key={repo.id} value={repo.id}>
                                            {repo.name} ({repo.type})
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor="proxy" className="flex items-center">
                            <Network className="h-4 w-4 mr-2" />
                            {t("Backup Proxy")}
                        </Label>
                        {loadingProxies ? (
                            <div className="flex items-center h-10 px-3 border rounded-md bg-muted/50 text-muted-foreground">
                                <Loader2 className="h-4 w-4 animate-spin mr-2" /> {t("Loading proxies...")}
                            </div>
                        ) : (
                            <Select value={value.proxyId} onValueChange={(val) => onChange({ ...value, proxyId: val })}>
                                <SelectTrigger id="proxy">
                                    <SelectValue placeholder={t("Automatic Selection")} />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="auto">{t("Automatic Selection")}</SelectItem>
                                    {proxies.map(proxy => (
                                        <SelectItem key={proxy.id} value={proxy.id}>
                                            {proxy.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                    </div>
                </div>

                {/* Retention and Advanced */}
                <div className="space-y-4">
                    <h3 className="text-lg font-medium border-b pb-2">{t("Retention Policy")}</h3>

                    <div className="space-y-2">
                        <Label htmlFor="retention">{t("Keep restore points (Days)")} <span className="text-ops-danger ml-1">*</span></Label>
                        <Input
                            id="retention"
                            type="number"
                            min={1}
                            max={999}
                            value={value.retentionDays}
                            onChange={(e) => onChange({ ...value, retentionDays: parseInt(e.target.value) || 7 })}
                        />
                    </div>

                    <div className="space-y-4 pt-4">
                        <h4 className="font-medium text-sm text-muted-foreground">{t("Advanced Settings")}</h4>

                        <div className="space-y-3 p-4 border rounded-md bg-card">
                            <div className="flex items-center justify-between">
                                <div className="space-y-0.5">
                                    <Label>{t("Create synthetic full backups")}</Label>
                                    <p className="text-xs text-muted-foreground">{t("Periodically synthesize full backups from increments")}</p>
                                </div>
                                <Switch
                                    checked={value.syntheticFullsEnabled}
                                    onCheckedChange={(checked) => onChange({ ...value, syntheticFullsEnabled: checked })}
                                />
                            </div>

                            {value.syntheticFullsEnabled && (
                                <div className="flex flex-wrap gap-2 pt-2">
                                    {daysOfWeek.map((day, index) => (
                                        <div
                                            key={`synth-${day}`}
                                            onClick={() => toggleDay('synthetic', day)}
                                            className={`text-xs px-2 py-1 rounded-md cursor-pointer capitalize border transition-colors ${value.syntheticFullsDays.includes(day) ? 'bg-primary text-primary-foreground border-primary' : 'bg-muted hover:bg-muted/80'}`}
                                        >
                                            {formatDate(Date.UTC(2024, 0, 7 + index), { weekday: "short", timeZone: "UTC" })}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="space-y-3 p-4 border rounded-md bg-card">
                            <div className="flex items-center justify-between">
                                <div className="space-y-0.5">
                                    <Label>{t("Create active full backups")}</Label>
                                    <p className="text-xs text-muted-foreground">{t("Periodically run a full backup")}</p>
                                </div>
                                <Switch
                                    checked={value.activeFullsEnabled}
                                    onCheckedChange={(checked) => onChange({ ...value, activeFullsEnabled: checked })}
                                />
                            </div>

                            {value.activeFullsEnabled && (
                                <div className="flex flex-wrap gap-2 pt-2">
                                    {daysOfWeek.map((day, index) => (
                                        <div
                                            key={`active-${day}`}
                                            onClick={() => toggleDay('active', day)}
                                            className={`text-xs px-2 py-1 rounded-md cursor-pointer capitalize border transition-colors ${value.activeFullsDays.includes(day) ? 'bg-primary text-primary-foreground border-primary' : 'bg-muted hover:bg-muted/80'}`}
                                        >
                                            {formatDate(Date.UTC(2024, 0, 7 + index), { weekday: "short", timeZone: "UTC" })}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                    </div>
                </div>
            </div>
        </div>
    )
}
