// Open Backup UI v1.4.0
import type { ReactNode } from 'react'
import { VbrRouteGate } from '@/components/vbr-compatibility/revision-gate'

export default function IdentityLayout({ children }: {children: ReactNode}) {
  return <VbrRouteGate>{children}</VbrRouteGate>
}
