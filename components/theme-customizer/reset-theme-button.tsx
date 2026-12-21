"use client";
// Open Backup UI v1.6.0
import { useI18n } from "@/components/providers/i18n-provider"

import { useThemeConfig } from "@/components/active-theme";
import { Button } from "@/components/ui/button";
import { DEFAULT_THEME } from "@/lib/themes";
import { RotateCcw } from "lucide-react";

export function ResetThemeButton() {
    const { t } = useI18n()
    const { setTheme } = useThemeConfig();

    const resetThemeHandle = () => {
        setTheme(DEFAULT_THEME);
    };

    return (
        <Button variant="outline" onClick={resetThemeHandle}>
            <RotateCcw size={14} /> {t("Reset to Default")}
        </Button>
    );
}
