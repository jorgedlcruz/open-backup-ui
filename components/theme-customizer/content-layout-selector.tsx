"use client"
// Open Backup UI v1.6.0
import { useI18n } from "@/components/providers/i18n-provider"
import { useThemeConfig } from "@/components/active-theme"
import { AppearanceOptions } from "./appearance-options"
export function ContentLayoutSelector() {
    const { t } = useI18n()
    const { theme, setTheme } = useThemeConfig()
    return <AppearanceOptions label={t("Content width")} value={theme.contentLayout} onChange={contentLayout => setTheme({ ...theme, contentLayout })} options={[{ value: "full", label: t("Full") }, { value: "centered", label: t("Centered") }]} />
}
