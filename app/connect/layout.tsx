// Open Backup UI v1.5.0
import { AppStatusFooter } from '@/components/app-status-footer'

export default function ConnectLayout({
    children,
}: {
    children: React.ReactNode
}) {
    // Connect page has no sidebar - clean minimal layout
    return <>{children}{process.env.OPEN_BACKUP_UI_CONSOLE_AUTH!=='true' && <AppStatusFooter />}</>
}
