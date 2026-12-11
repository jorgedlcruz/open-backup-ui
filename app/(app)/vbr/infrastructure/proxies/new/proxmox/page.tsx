// Open Backup UI v1.5.0
import { ProxmoxWorkerWizard } from '@/components/proxies/proxmox-worker-wizard'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <div className="flex-1 overflow-auto"><ProxmoxWorkerWizard /></div>
}
