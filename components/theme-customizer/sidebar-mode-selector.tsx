"use client"
// Open Backup UI v1.6.0
import { useI18n } from "@/components/providers/i18n-provider"
import { useSidebar } from "@/components/ui/sidebar"
import { AppearanceOptions } from "./appearance-options"
export function SidebarModeSelector() {
    const { t } = useI18n()
    const { open, setOpen } = useSidebar()
    return <AppearanceOptions label={t("Desktop sidebar")} value={open ? "full" : "icon"} onChange={value => setOpen(value === "full")} options={[{ value: "full", label: t("Default") }, { value: "icon", label: t("Icon") }]} />
}
