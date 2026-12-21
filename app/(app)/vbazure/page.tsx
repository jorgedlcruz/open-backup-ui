// Open Backup UI v1.6.0
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { azureLensCookie, azureLensHref } from '@/lib/vbazure/navigation'

export const dynamic = 'force-dynamic'

export default async function AzureLandingPage() {
  redirect(azureLensHref((await cookies()).get(azureLensCookie)?.value))
}
