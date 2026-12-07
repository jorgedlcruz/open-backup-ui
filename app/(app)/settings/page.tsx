// Open Backup UI v1.4.0
import { SettingsConsole } from '@/components/settings/settings-console'
import { redirect } from 'next/navigation'

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  if ((await searchParams).tab === 'labs') redirect('/overview/kiosk-builder')
  return <SettingsConsole />
}
