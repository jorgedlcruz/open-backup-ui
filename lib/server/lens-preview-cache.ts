// Open Backup UI v1.5.0
import type {LensPreviewGallery} from '../lens/previews'
import {cacheRefreshMs} from './cache-settings'

// Only compact, unfiltered previews are shared between lenses. The scope is
// derived by withVbrRead from the destination and the configured credentials.
const processCache = globalThis as typeof globalThis & {lensPreviewGallery?: Map<string, LensPreviewGallery>}
const galleries = processCache.lensPreviewGallery ??= new Map<string, LensPreviewGallery>()

export function rememberLensPreview<K extends keyof LensPreviewGallery>(
  scope: string, key: K, preview: NonNullable<LensPreviewGallery[K]>,
) {
  const gallery = galleries.get(scope) ?? {}
  if (gallery[key] && Date.parse(gallery[key].asOf) > Date.parse(preview.asOf)) return
  gallery[key] = preview
  galleries.delete(scope)
  galleries.set(scope, gallery)
  if (galleries.size > 32) galleries.delete(galleries.keys().next().value!)
}

export function readLensPreviews(scope: string): LensPreviewGallery {
  const gallery = galleries.get(scope)
  if (!gallery) return {}
  const oldest = Date.now() - cacheRefreshMs()
  return Object.fromEntries(Object.entries(gallery).filter(([, preview]) => Date.parse(preview.asOf) >= oldest))
}
