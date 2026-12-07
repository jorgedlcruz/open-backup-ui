// Open Backup UI v1.4.0
import { SourcesConsole } from '@/components/data-sources/sources-console'
import { ConsoleSourceSettings } from '@/components/data-sources/console-source-settings'
export default function DataSourcesPage() { return <SourcesConsole account={process.env.OPEN_BACKUP_UI_CONSOLE_AUTH==='true' && <ConsoleSourceSettings/>}/> }
