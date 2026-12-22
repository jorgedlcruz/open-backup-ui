"use client"
// Open Backup UI v1.6.0
import { useI18n } from "@/components/providers/i18n-provider"
import { useEffect, useState } from "react"
import { useTheme } from "next-themes"
import { AppearanceOptions } from "./appearance-options"
export function ColorModeSelector() {
    const { t } = useI18n()
    const { theme, setTheme } = useTheme()
    const [mounted, setMounted] = useState(false)
    useEffect(() => setMounted(true), [])
    if (!mounted) return <div className="h-9 rounded-md bg-muted" aria-label={t("Loading color mode")} />
    return <AppearanceOptions label={t("Color mode")} value={theme || "system"} onChange={setTheme} options={[{ value: "light", label: t("Light") }, { value: "dark", label: t("Dark") }, { value: "system", label: t("System") }]} />
}
