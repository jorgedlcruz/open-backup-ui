// Open Backup UI v1.6.0
import type { ReactNode } from 'react'
import { cookies } from 'next/headers'
import { AzureLensPreferences } from '@/components/lens/lens-preferences'
import { azureLensCookie, defaultAzureLens } from '@/lib/vbazure/navigation'

export default async function AzureLayout({children}:{children:ReactNode}) {
  const value = (await cookies()).get(azureLensCookie)?.value
  return <AzureLensPreferences initialDefault={defaultAzureLens(value)}>{children}</AzureLensPreferences>
}
