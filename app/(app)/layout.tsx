// Open Backup UI v1.6.0
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { AppHeader } from "@/components/app-header";
import { AppStatusFooter } from "@/components/app-status-footer";
import { AppBreadcrumbs } from "@/components/app-breadcrumbs";
import { SectionNamesProvider } from "@/lib/context/section-names-context";
import { catalog } from "@/lib/server/data-sources";
import { workspaceConnections } from "@/lib/data-sources/model";
import { cookies } from "next/headers";
import { searchSources } from "@/lib/server/pulse-sources";
import { usesVbrApplication } from "@/lib/server/selected-vbr-application";
import { VbrApplicationAccessNotice } from "@/components/vbr-compatibility/application-access-notice";

export default async function AppLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const cookieStore = await cookies();
    const sources = catalog(cookieStore);
    const configuredPlatforms = [...new Set(sources.map(source => source.type))];
    const connections = workspaceConnections(cookieStore, process.env);
    const azure = sources.find(source => source.type === 'vbazure' && source.selected);
    const searchScope = JSON.stringify(await searchSources(azure));

    return (
        <SectionNamesProvider>
            <SidebarProvider defaultOpen={cookieStore.get("sidebar_state")?.value !== "false"}>
                <AppSidebar configuredPlatforms={configuredPlatforms} />
                <SidebarInset>
                    <AppHeader
                        key={searchScope}
                        vbrConfigured={connections.vbr || configuredPlatforms.includes('vbr')}
                        vb365Configured={connections.vb365 || configuredPlatforms.includes('vb365')}
                        vbAzureConfigured={!!azure}
                        sourceScope={searchScope} />
                    <div className="app-content"><AppBreadcrumbs />{children}</div>
                    {usesVbrApplication(cookieStore) && <VbrApplicationAccessNotice />}
                    <AppStatusFooter />
                </SidebarInset>
            </SidebarProvider>
        </SectionNamesProvider>
    );
}
