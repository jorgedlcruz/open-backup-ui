"use client"
// Open Backup UI v1.6.0
import { useI18n } from "@/components/providers/i18n-provider"

import { useSectionNames, SectionKey } from "@/lib/context/section-names-context"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { RotateCcw } from "lucide-react"

const sectionLabels: Record<SectionKey, string> = {
    vbr: "Veeam Backup & Replication",
    vbm: "Veeam Backup for Microsoft 365",
    vbazure: "Veeam Backup for Microsoft Azure",
    vro: "Veeam Recovery Orchestrator",
    analytics: "Veeam ONE",
    k10: "Kasten K10",
    administration: "Administration",
    documentation: "Documentation"
}

const sectionOrder: SectionKey[] = ["vbr", "vbm", "vbazure", "vro", "analytics", "k10", "administration", "documentation"]

export function SectionNamesEditor() {
    const { t } = useI18n()
    const { sectionNames, setSectionName, resetSectionName, resetSectionNames, getDefaultName } = useSectionNames()

    return (
        <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {sectionOrder.map((key) => (
                    <div key={key} className="space-y-1.5">
                        <label htmlFor={`section-name-${key}`} className="text-xs font-medium text-muted-foreground">
                            {t(sectionLabels[key])}
                        </label>
                        <div className="flex gap-1.5">
                            <Input
                                id={`section-name-${key}`}
                                value={sectionNames[key]}
                                onChange={(e) => setSectionName(key, e.target.value)}
                                placeholder={t(getDefaultName(key))}
                                className="h-9"
                            />
                            <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => resetSectionName(key)}
                                title={t("Reset to {label}", { label: t(getDefaultName(key)) })}
                                aria-label={t("Reset {label}", { label: t(sectionLabels[key]) })}
                                className="shrink-0 h-9 w-9"
                            >
                                <RotateCcw className="h-3.5 w-3.5" />
                            </Button>
                        </div>
                    </div>
                ))}
            </div>
            <Button variant="outline" size="sm" onClick={resetSectionNames}>
                <RotateCcw className="h-3.5 w-3.5 mr-2" />
                {t("Reset All")}
            </Button>
        </div>
    )
}
