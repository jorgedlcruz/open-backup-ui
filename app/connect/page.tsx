// Open Backup UI v1.6.0

import { LandingPage } from "@/components/landing/landing-page"
import { DataSourcesProvider } from "@/lib/context/data-sources-context"
import { headers } from 'next/headers'
import { viewerOrigin } from '@/lib/vbr-viewer/access.cjs'
import { ConsoleSourceSettings } from '@/components/data-sources/console-source-settings'

export default async function ConnectPage({searchParams}: {searchParams: Promise<{platform?:string}>}) {
    if(process.env.OPEN_BACKUP_UI_CONSOLE_AUTH==='true') return <ConsoleSourceSettings entry/>
    const incoming=await headers()
    let hasViewer=false
    try { hasViewer=!!viewerOrigin(new URL('http://'+incoming.get('host')),process.env.VBR_APPLICATION_VIEWER_ORIGIN) } catch { /* No usable viewer origin. */ }
    return (
        <DataSourcesProvider>
            <LandingPage hasViewer={hasViewer} connectAzure={(await searchParams).platform === 'vbazure'} />
        </DataSourcesProvider>
    )
}
