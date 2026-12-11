// Open Backup UI v1.5.0
import { promises as fs, readFileSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { cacheSettingsSchema, DEFAULT_CACHE_MINUTES, type CacheSettings } from '../cache/settings'
import { replaceFile } from './atomic-file'

export class CacheSettingsStore {
  private cached?: { inode: number; modified: number; size: number; minutes: number }

  constructor(private readonly file = path.join(process.cwd(), 'data', 'cache-settings.json')) {}

  read(): CacheSettings {
    const stat = statSync(this.file, { throwIfNoEntry: false })
    if (!stat) {
      this.cached = undefined
      return { refreshMinutes: DEFAULT_CACHE_MINUTES }
    }
    const cached = this.cached
    if (cached && cached.inode === stat.ino && cached.modified === stat.mtimeMs && cached.size === stat.size) {
      return { refreshMinutes: cached.minutes }
    }
    const data = cacheSettingsSchema.parse(JSON.parse(readFileSync(this.file, 'utf8')))
    this.cached = { inode: stat.ino, modified: stat.mtimeMs, size: stat.size, minutes: data.refreshMinutes }
    return data
  }

  async save(input: CacheSettings): Promise<CacheSettings> {
    const settings = cacheSettingsSchema.parse(input)
    await fs.mkdir(path.dirname(this.file), { recursive: true })
    const temporary = this.file + '.' + randomUUID() + '.tmp'
    try {
      await fs.writeFile(temporary, JSON.stringify(settings) + '\n', { flag: 'wx', mode: 0o600 })
      await replaceFile(temporary, this.file)
      this.cached = undefined
      return settings
    } finally {
      await fs.rm(temporary, { force: true })
    }
  }
}

export const cacheSettingsStore = new CacheSettingsStore()

export function cacheRefreshMs(): number {
  try { return cacheSettingsStore.read().refreshMinutes * 60000 }
  catch { return DEFAULT_CACHE_MINUTES * 60000 }
}
