import { assetLocation } from './paths'
import type { PathCatalog, PathKind, Suggestion } from './scriptSuggest'
import type { Asset } from './types'

const PATH_LABEL: Record<PathKind, string> = {
  menu: 'Menu',
  button: 'Button',
  image: 'Image',
  audio: 'Audio',
  panel: 'Panel',
  collection: 'Collection',
  book: 'Book',
  composite: 'Composite',
  scene: 'Scene',
  tileset: 'Tileset',
  sprite: 'Sprite',
  page: 'Page'
}

const ASSIGN_KIND: Record<string, PathKind> = {
  defaultImage: 'image',
  pressedImage: 'image',
  disabledImage: 'image',
  tileset: 'tileset',
  sprite: 'sprite',
  scene: 'scene',
  button: 'button',
  image: 'image',
  sound: 'audio',
  panel: 'panel',
  book: 'book',
  page: 'page'
}

export type PathMatch = { items: Suggestion[]; from: number }

export function pathCatalog(assets: readonly Asset[]): PathCatalog {
  const catalog: { [Key in PathKind]: string[] } = {
    menu: [],
    button: [],
    image: [],
    audio: [],
    panel: [],
    collection: [],
    book: [],
    composite: [],
    scene: [],
    tileset: [],
    sprite: [],
    page: []
  }
  for (const asset of assets) {
    if (asset.type === 'book') {
      for (const chapter of asset.chapters) {
        for (const page of chapter.pages) catalog.page.push(`${chapter.name}/${page.name}`)
      }
    }
    if (!isPathKind(asset.type)) continue
    const location = assetLocation(asset.relativePath)
    if (location) catalog[asset.type].push(location)
  }
  return catalog
}

export function pathSuggestions(beforeCursor: string, catalog: PathCatalog, next = ''): PathMatch | null {
  const open = openString(beforeCursor)
  if (!open) return null
  const kind = pathKind(beforeCursor.slice(0, open.quoteAt))
  if (!kind) return null
  const typed = beforeCursor.slice(open.quoteAt + 1)
  const slash = typed.lastIndexOf('/')
  const partial = slash < 0 ? typed : typed.slice(slash + 1)
  const parent = slash < 0 ? [] : typed.slice(0, slash).split('/')
  return { items: choices(catalog[kind], parent, partial, PATH_LABEL[kind], next === '/'), from: open.quoteAt + 1 + (slash < 0 ? 0 : slash + 1) }
}

export function pathSegmentEnd(source: string, cursor: number): number {
  let index = cursor
  while (index < source.length) {
    const char = source[index]
    if (char === '/' || char === '"' || char === "'" || char === '\n' || char === '\r') break
    index += 1
  }
  return index
}

function choices(paths: readonly string[], parent: string[], partial: string, detail: string, slashFollows: boolean): Suggestion[] {
  const folders = new Map<string, string>()
  const files = new Map<string, string>()
  const needle = partial.toLowerCase()
  for (const path of paths) {
    const segments = path.split('/').filter((segment) => segment.length > 0)
    if (segments.length <= parent.length) continue
    if (!parent.every((segment, index) => segment.toLowerCase() === (segments[index] ?? '').toLowerCase())) continue
    const next = segments[parent.length] ?? ''
    if (!next.toLowerCase().startsWith(needle)) continue
    const key = next.toLowerCase()
    const bucket = segments.length === parent.length + 1 ? files : folders
    if (!bucket.has(key)) bucket.set(key, next)
  }
  const byName = (left: string, right: string): number => left.localeCompare(right, undefined, { sensitivity: 'base' })
  const folderItems = [...folders.values()].sort(byName).map((name) => ({
    label: `${name}/`,
    insertText: slashFollows ? name : `${name}/`,
    kind: 'folder' as const,
    detail: 'Folder'
  }))
  const fileItems = [...files.values()].sort(byName).map((name) => ({
    label: name,
    insertText: name,
    kind: 'path' as const,
    detail
  }))
  return [...folderItems, ...fileItems]
}

function pathKind(beforeQuote: string): PathKind | null {
  const text = beforeQuote.replace(/\s+$/, '')
  if (callNamed(text, 'openMenu') || callNamed(text, 'openModal')) return 'menu'
  if (callNamed(text, 'playSound')) return 'audio'
  if (callNamed(text, 'loadCollection')) return 'collection'
  if (callNamed(text, 'openPage')) return 'page'
  if (/(?:^|[^\w])load\s*\(\s*[^,()]*,\s*$/.test(text)) return 'page'
  if (/(?:^|[^\w])load\s*\(\s*$/.test(text)) return 'book'
  if (/(?:^|[^\w])saveSlot\s*\(\s*[^,()]*,\s*$/.test(text)) return 'image'
  if (/(?:^|[^\w])setTile\s*\(\s*$/.test(text) || /(?:^|[^\w])setTile\s*\(\s*[^,()]*,\s*[^,()]*,\s*$/.test(text)) return 'tileset'
  const spawned = /\.(composite|image|button|panel|scene|sprite)\s*(?:\(\s*)?$/.exec(text)
  if (spawned?.[1] && isPathKind(spawned[1])) return spawned[1]
  const assigned = /(?:^|[^\w])(defaultImage|pressedImage|disabledImage|tileset|sprite|scene|button|image|panel|book|page|sound)\s*=\s*$/.exec(text)
  return assigned?.[1] ? ASSIGN_KIND[assigned[1]] ?? null : null
}

function callNamed(text: string, name: string): boolean {
  return new RegExp(`(?:^|[^\\w])${name}\\s*(?:\\(\\s*)?$`).test(text)
}

function openString(before: string): { quoteAt: number } | null {
  let quote: '"' | "'" | null = null
  let quoteAt = -1
  for (let index = 0; index < before.length; index += 1) {
    const char = before[index]
    if (quote) {
      if (char === '\\') index += 1
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      quoteAt = index
      continue
    }
    if (char === '-' && before[index + 1] === '-') {
      const line = before.indexOf('\n', index + 2)
      if (line < 0) return null
      index = line
    }
  }
  return quote ? { quoteAt } : null
}

function isPathKind(type: Asset['type'] | string): type is PathKind {
  return type === 'menu' || type === 'button' || type === 'image' || type === 'audio' || type === 'panel' || type === 'collection' || type === 'book' || type === 'composite' || type === 'scene' || type === 'tileset' || type === 'sprite'
}
