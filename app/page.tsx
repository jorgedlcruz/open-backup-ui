// Open Backup UI v1.6.0
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { workspaceConnections } from '@/lib/data-sources/model'
import { configStore } from '@/lib/server/config-store'

// Check if user has configured data sources and valid sessions
// If yes, redirect to dashboard
// If no, show landing page
export default async function Home() {
  const connections = workspaceConnections(await cookies(), process.env, configStore.getAll().filter(source => source.platform === 'vbazure' && source.hasCredentials))
  if (Object.values(connections).some(Boolean)) {
    redirect('/dashboard')
  }

  // Otherwise, redirect to landing page
  redirect('/connect')
}
