// Open Backup UI v1.5.0
import { createHash } from 'node:crypto'

// Configured credentials identify the principal across OAuth renewals. Legacy sessions
// have no trusted configured identity, so they remain isolated by their bearer token.
export function readCacheScope(destination: string, token: string, source?: { id: string; username?: string; password?: string; authMethod?: string }) {
  return createHash('sha256').update(JSON.stringify([destination, source
    ? [source.authMethod === 'application' ? 'application' : 'source', source.id, source.username, source.password]
    : ['session', token]])).digest('hex')
}
