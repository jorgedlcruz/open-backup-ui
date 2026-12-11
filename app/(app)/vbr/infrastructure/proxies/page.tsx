// Open Backup UI v1.5.0
import { ProxyOperations } from '@/components/proxies/proxy-operations'

export const metadata = { title: 'Proxies & workers', description: 'Backup proxy availability, transport policy, and Proxmox VE worker deployment and testing.' }
export default function BackupProxiesPage() {
  return <ProxyOperations />
}
