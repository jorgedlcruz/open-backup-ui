// Open Backup UI v1.5.0
import { readdir, lstat, readFile } from 'node:fs/promises'
import path from 'node:path'
import { inventoryTypes } from './model'
import { pluginPlatforms } from './platforms'

const supported = new Set<string>([...inventoryTypes, ...pluginPlatforms.map(platform => platform.key)])
const directory = () => path.join(process.cwd(), 'data', 'inventory-icons')
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

// Optional installation-local artwork. Only known catalog keys are addressable.
export async function availableInventoryIcons(): Promise<string[]> {
  try {
    const files = await readdir(directory(), { withFileTypes: true })
    return files.filter(file => file.isFile() && file.name.endsWith('.png'))
      .map(file => file.name.slice(0, -4)).filter(key => supported.has(key))
  } catch { return [] }
}
export async function readInventoryIcon(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!supported.has(key)) return null
  const file = path.join(directory(), key + '.png')
  try {
    const stat = await lstat(file)
    if (!stat.isFile() || stat.size < 33 || stat.size > 128 * 1024) return null
    const bytes = await readFile(file)
    if (!bytes.subarray(0, 8).equals(pngSignature) || bytes.toString('ascii', 12, 16) !== 'IHDR') return null
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
    if (width < 1 || height < 1 || width > 256 || height > 256) return null
    return new Uint8Array(bytes)
  } catch { return null }
}
