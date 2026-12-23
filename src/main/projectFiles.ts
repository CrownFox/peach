import { nativeImage } from 'electron'
import fs from 'fs/promises'
import path from 'path'
import {
  assetDocument,
  assetFiles,
  createAsset,
  mapAssetFiles,
  entryClearedByDelete,
  globalScriptsAfterDelete,
  parseAsset,
  parseMeta,
  planDuplicate,
  retargetAssetFiles
} from '@shared/assets'
import { headerImageSize } from '@shared/imageSize'
import { assetFileName, joinPath, parentPath, sanitizeFileStem, stemOfAssetFile, uniqueName } from '@shared/paths'
import { planTreeMove, remapMovedPaths } from '@shared/tree'
import type { Asset, MutationResult, ProjectSnapshot } from '@shared/types'
import { FORMAT_VERSION } from '@shared/types'
import { reconcileTabs } from '@shared/editorShortcuts'
import { defaultWorkspace, GAME_PROPERTIES_WINDOW, INPUT_STYLE_WINDOW, parseWorkspace } from '@shared/workspace'

const SKIP_DIRS = new Set(['node_modules', 'out', 'dist', '.git'])

function pageTabAlive(tab: string, assets: Asset[]): boolean {
  const slash = tab.indexOf('/')
  if (slash <= 0) return false
  const book = assets.find((asset) => asset.id === tab.slice(0, slash))
  if (book?.type !== 'book') return false
  const pageId = tab.slice(slash + 1)
  return book.chapters.some((chapter) => chapter.pages.some((page) => page.id === pageId))
}

export async function createProject(parentDir: string, name: string): Promise<ProjectSnapshot> {
  const stem = sanitizeFileStem(name)
  const dir = path.join(parentDir, stem)
  try {
    await fs.mkdir(dir)
  } catch (error) {
    if (isErrno(error) && error.code === 'EEXIST') {
      throw new Error('A folder with that name already exists.')
    }
    throw error
  }
  const meta = { formatVersion: FORMAT_VERSION, name: stem, author: '', icon: null, entryMenuId: null, globalScriptIds: [] }
  await writeJson(path.join(dir, 'project.json'), meta)
  await writeJson(path.join(dir, 'workspace.json'), defaultWorkspace())
  return readProject(dir)
}

export async function readProject(projectDir: string): Promise<ProjectSnapshot> {
  const metaPath = path.join(projectDir, 'project.json')
  let metaRaw: unknown
  try {
    metaRaw = JSON.parse(await fs.readFile(metaPath, 'utf8'))
  } catch {
    throw new Error('This folder is not a Peach project.')
  }
  const meta = parseMeta(metaRaw, path.basename(projectDir))
  const warnings: string[] = []
  if (meta.formatVersion > FORMAT_VERSION) {
    warnings.push('This project was saved by a newer version of Peach. Some data may be ignored.')
  }
  const folders: string[] = []
  const assets: Asset[] = []
  await walk(projectDir, '', folders, assets, warnings)
  let workspace = defaultWorkspace()
  try {
    workspace = parseWorkspace(JSON.parse(await fs.readFile(path.join(projectDir, 'workspace.json'), 'utf8')))
  } catch {
    warnings.push('The editor workspace was reset.')
  }
  const known = new Set(assets.map((asset) => asset.id))
  workspace = {
    ...workspace,
    windows: workspace.windows.filter((window) => window.assetId === GAME_PROPERTIES_WINDOW || window.assetId === INPUT_STYLE_WINDOW || known.has(window.assetId)),
    openMenuIds: workspace.openMenuIds.filter((id) => assets.some((asset) => asset.id === id && asset.type === 'menu')),
    openCompositeIds: workspace.openCompositeIds.filter((id) => assets.some((asset) => asset.id === id && asset.type === 'composite')),
    openSceneIds: workspace.openSceneIds.filter((id) => assets.some((asset) => asset.id === id && asset.type === 'scene')),
    openCollectionIds: workspace.openCollectionIds.filter((id) => known.has(id)),
    openSpriteIds: workspace.openSpriteIds.filter((id) => assets.some((asset) => asset.id === id && asset.type === 'sprite')),
    openBookIds: [...new Set([...workspace.openBookIds, ...workspace.openPageTabs.filter((tab) => pageTabAlive(tab, assets)).map((tab) => tab.slice(0, tab.indexOf('/')))])].filter(
      (id) => assets.some((asset) => asset.id === id && asset.type === 'book')
    ),
    openPageTabs: [],
    expanded: workspace.expanded.length > 0 ? workspace.expanded : ['']
  }
  if (workspace.activeTab.startsWith('page:')) {
    const bookId = workspace.activeTab.slice('page:'.length).split('/')[0] ?? ''
    workspace.activeTab = bookId && workspace.openBookIds.includes(bookId) ? `book:${bookId}` : 'editor'
  }
  reconcileTabs(workspace)
  if (meta.entryMenuId && !known.has(meta.entryMenuId)) meta.entryMenuId = null
  return { projectDir, meta, folders, assets, workspace, warnings }
}

export async function saveMeta(projectDir: string, meta: ProjectSnapshot['meta']): Promise<void> {
  await writeJson(path.join(projectDir, 'project.json'), meta)
}

export async function saveWorkspace(projectDir: string, workspace: ProjectSnapshot['workspace']): Promise<void> {
  await writeJson(path.join(projectDir, 'workspace.json'), workspace)
}

export async function saveAsset(projectDir: string, asset: Asset): Promise<void> {
  await writeJson(resolveInside(projectDir, asset.relativePath), assetDocument(asset))
}

/** Saves an edit from the editor, and removes sprite pictures the edit dropped. */
export async function saveEditedAsset(projectDir: string, asset: Asset): Promise<void> {
  const dropped = asset.type === 'sprite' ? await droppedPictures(projectDir, asset) : []
  await saveAsset(projectDir, asset)
  if (dropped.length === 0) return
  const { assets } = await readProject(projectDir)
  for (const file of dropped) await deleteFileIfUnused(projectDir, assets, file, '')
}

async function droppedPictures(projectDir: string, asset: Asset): Promise<string[]> {
  try {
    const previous = parseAsset(JSON.parse(await fs.readFile(resolveInside(projectDir, asset.relativePath), 'utf8')), asset.relativePath)
    const kept = new Set(assetFiles(asset))
    return assetFiles(previous).filter((file) => !kept.has(file))
  } catch {
    return []
  }
}

export async function createFolder(projectDir: string, parentRelative: string): Promise<MutationResult> {
  const parentAbs = resolveInside(projectDir, parentRelative)
  const stem = uniqueName(await siblingStems(parentAbs), 'Folder')
  const relative = joinPath(parentRelative, stem)
  await fs.mkdir(resolveInside(projectDir, relative))
  return { snapshot: await readProject(projectDir), createdPath: relative }
}

export async function createAssetFile(
  projectDir: string,
  parentRelative: string,
  type: Asset['type'],
  name?: string
): Promise<MutationResult> {
  const parentAbs = resolveInside(projectDir, parentRelative)
  const label =
    type === 'menu'
      ? 'Menu'
      : type === 'button'
        ? 'Button'
        : type === 'script'
          ? 'Script'
          : type === 'panel'
            ? 'Panel'
            : type === 'collection'
              ? 'Collection'
              : type === 'book'
                ? 'Book'
                : type === 'mixin'
                  ? 'Mixin'
                  : type === 'audio'
                    ? 'Audio'
                    : type === 'scene'
                      ? 'Scene'
                      : type === 'composite'
                        ? 'Composite'
                        : type === 'tileset'
                          ? 'Tileset'
                          : type === 'sprite'
                            ? 'Sprite'
                            : 'Image'
  const stem = uniqueName(await siblingStems(parentAbs), name ? sanitizeFileStem(name) : label)
  const relative = joinPath(parentRelative, assetFileName(stem, type))
  const asset = createAsset(type, stem, relative)
  await writeJson(resolveInside(projectDir, relative), assetDocument(asset))
  if (type === 'sprite') await raiseFormatVersion(projectDir)
  return { snapshot: await readProject(projectDir), createdPath: relative, createdId: asset.id }
}

/** Marks a project that holds newer data, so an older editor warns when it opens it. */
async function raiseFormatVersion(projectDir: string): Promise<void> {
  const file = path.join(projectDir, 'project.json')
  const meta = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>
  if (typeof meta.formatVersion === 'number' && meta.formatVersion >= FORMAT_VERSION) return
  await writeJson(file, { ...meta, formatVersion: FORMAT_VERSION })
}

export async function renameNode(projectDir: string, relativePath: string, nextName: string): Promise<ProjectSnapshot> {
  if (!relativePath) throw new Error('Root cannot be renamed.')
  const snapshot = await readProject(projectDir)
  const stem = sanitizeFileStem(nextName)
  const parent = parentPath(relativePath)
  const siblings = (await siblingStems(resolveInside(projectDir, parent))).filter(
    (name) => name.toLowerCase() !== currentStem(relativePath).toLowerCase()
  )
  if (siblings.some((name) => name.toLowerCase() === stem.toLowerCase())) {
    throw new Error('That name is already used in this folder.')
  }
  const abs = resolveInside(projectDir, relativePath)
  const stat = await fs.stat(abs)
  if (stat.isDirectory()) {
    const destination = joinPath(parent, stem)
    for (const owner of retargetAssetFiles(snapshot.assets, relativePath, destination)) {
      await saveAsset(projectDir, owner)
    }
    await renamePath(abs, resolveInside(projectDir, destination))
    return readProject(projectDir)
  }
  const asset = snapshot.assets.find((item) => item.relativePath === relativePath)
  if (!asset) throw new Error('That file is not a project asset.')
  const destination = joinPath(parent, assetFileName(stem, asset.type))
  const sameFile = destination.toLowerCase() === relativePath.toLowerCase()
  const next = { ...asset, name: stem, relativePath: sameFile ? relativePath : destination }
  await writeJson(resolveInside(projectDir, next.relativePath), assetDocument(next))
  if (!sameFile) await fs.rm(abs)
  else await renamePath(abs, resolveInside(projectDir, destination))
  return readProject(projectDir)
}

export async function moveNode(projectDir: string, relativePath: string, destFolder: string): Promise<ProjectSnapshot> {
  if (!relativePath) throw new Error('Root cannot be moved.')
  const snapshot = await readProject(projectDir)
  const abs = resolveInside(projectDir, relativePath)
  const stat = await fs.stat(abs)
  const sourceIsFolder = stat.isDirectory()
  const plan = planTreeMove({
    sourcePath: relativePath,
    sourceIsFolder,
    destFolder,
    folders: snapshot.folders,
    assetPaths: snapshot.assets.map((asset) => asset.relativePath)
  })
  if (!plan) return snapshot
  if (sourceIsFolder) {
    for (const owner of retargetAssetFiles(snapshot.assets, relativePath, plan.destination)) {
      await saveAsset(projectDir, owner)
    }
    await fs.mkdir(resolveInside(projectDir, destFolder), { recursive: true })
    await renamePath(abs, resolveInside(projectDir, plan.destination))
  } else {
    const asset = snapshot.assets.find((item) => item.relativePath === relativePath)
    if (!asset) throw new Error('That file is not a project asset.')
    const moves = new Map<string, string>()
    for (const file of assetFiles(asset)) {
      if (parentPath(file) !== parentPath(relativePath) || snapshot.assets.some((item) => item.id !== asset.id && assetFiles(item).includes(file))) continue
      const extension = path.extname(file)
      await fs.mkdir(resolveInside(projectDir, destFolder), { recursive: true })
      const taken = [...moves.values()].map((item) => item.split('/').pop() ?? '')
      const filename = await uniqueFilename(resolveInside(projectDir, destFolder), path.basename(file, extension), extension, taken)
      const target = joinPath(destFolder, filename)
      if (target !== file) moves.set(file, target)
    }
    const next: Asset = { ...mapAssetFiles(asset, (file) => moves.get(file) ?? file), relativePath: plan.destination }
    await writeJson(resolveInside(projectDir, next.relativePath), assetDocument(next))
    const moved: [string, string][] = []
    try {
      for (const [from, to] of moves) {
        await renamePath(resolveInside(projectDir, from), resolveInside(projectDir, to))
        moved.push([from, to])
      }
    } catch (error) {
      for (const [from, to] of moved) await renamePath(resolveInside(projectDir, to), resolveInside(projectDir, from))
      await fs.rm(resolveInside(projectDir, next.relativePath), { force: true })
      throw error
    }
    await fs.rm(abs)
  }
  await saveWorkspace(projectDir, {
    ...snapshot.workspace,
    expanded: remapMovedPaths(snapshot.workspace.expanded, relativePath, plan.destination, sourceIsFolder)
  })
  return readProject(projectDir)
}

export async function duplicateNode(projectDir: string, relativePath: string): Promise<ProjectSnapshot> {
  if (!relativePath) throw new Error('Root cannot be duplicated.')
  const snapshot = await readProject(projectDir)
  const parent = parentPath(relativePath)
  const plan = planDuplicate({
    assets: snapshot.assets,
    folders: snapshot.folders,
    targetPath: relativePath,
    siblingStems: await siblingStems(resolveInside(projectDir, parent))
  })
  for (const folder of plan.folders) {
    await fs.mkdir(resolveInside(projectDir, folder), { recursive: true })
  }
  const renamed = new Map<string, string>()
  for (const copy of plan.copies) {
    const from = resolveInside(projectDir, copy.fromRelative)
    const folder = parentPath(copy.toRelative)
    await fs.mkdir(resolveInside(projectDir, folder), { recursive: true })
    const extension = path.extname(copy.toRelative)
    const filename = await uniqueFilename(resolveInside(projectDir, folder), path.basename(copy.toRelative, extension), extension)
    const target = joinPath(folder, filename)
    if (target !== copy.toRelative) renamed.set(copy.toRelative, target)
    await fs.copyFile(from, resolveInside(projectDir, target))
  }
  for (const asset of plan.assets) await saveAsset(projectDir, mapAssetFiles(asset, (file) => renamed.get(file) ?? file))
  return readProject(projectDir)
}

export async function deleteNode(projectDir: string, relativePath: string): Promise<ProjectSnapshot> {
  if (!relativePath) throw new Error('Root cannot be deleted.')
  const snapshot = await readProject(projectDir)
  const abs = resolveInside(projectDir, relativePath)
  const asset = snapshot.assets.find((item) => item.relativePath === relativePath)
  if (asset) {
    for (const file of assetFiles(asset)) await deleteFileIfUnused(projectDir, snapshot.assets, file, asset.id)
  }
  await fs.rm(abs, { recursive: true, force: true })
  const globalScriptIds = globalScriptsAfterDelete(snapshot.meta.globalScriptIds, snapshot.assets, relativePath)
  const clearEntry = entryClearedByDelete(snapshot.meta.entryMenuId, snapshot.assets, relativePath)
  if (clearEntry || globalScriptIds.length !== snapshot.meta.globalScriptIds.length) {
    await saveMeta(projectDir, {
      ...snapshot.meta,
      entryMenuId: clearEntry ? null : snapshot.meta.entryMenuId,
      globalScriptIds
    })
  }
  return readProject(projectDir)
}

const ICON_STEM = 'game-icon'
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
const AUDIO_EXTENSIONS = new Set(['.wav', '.ogg', '.mp3'])

export async function importGameIcon(projectDir: string, sourcePath: string): Promise<ProjectSnapshot> {
  const snapshot = await readProject(projectDir)
  const extension = path.extname(sourcePath).toLowerCase()
  if (!IMAGE_EXTENSIONS.has(extension)) throw new Error('Import a PNG, JPEG, WebP, or GIF file.')
  const preferred = `${ICON_STEM}${extension}`
  const ownedByAsset = snapshot.assets.some((asset) => assetFiles(asset).includes(preferred))
  const file = ownedByAsset ? await uniqueFilename(projectDir, ICON_STEM, extension) : preferred
  await fs.copyFile(sourcePath, resolveInside(projectDir, file))
  if (snapshot.meta.icon && snapshot.meta.icon !== file) await deleteFileIfUnused(projectDir, snapshot.assets, snapshot.meta.icon, '')
  await saveMeta(projectDir, { ...snapshot.meta, icon: file })
  return readProject(projectDir)
}

export async function clearGameIcon(projectDir: string): Promise<ProjectSnapshot> {
  const snapshot = await readProject(projectDir)
  if (snapshot.meta.icon) await deleteFileIfUnused(projectDir, snapshot.assets, snapshot.meta.icon, '')
  await saveMeta(projectDir, { ...snapshot.meta, icon: null })
  return readProject(projectDir)
}

export async function importImage(projectDir: string, relativePath: string, sourcePath: string): Promise<ProjectSnapshot> {
  const snapshot = await readProject(projectDir)
  const asset = snapshot.assets.find((item) => item.relativePath === relativePath)
  if (!asset || asset.type !== 'image') throw new Error('Choose an image asset before importing.')
  const extension = path.extname(sourcePath).toLowerCase()
  if (!IMAGE_EXTENSIONS.has(extension)) throw new Error('Import a PNG, JPEG, WebP, or GIF file.')
  const parent = parentPath(relativePath)
  const stem = sanitizeFileStem(path.basename(sourcePath, extension))
  const filename = await uniqueFilename(resolveInside(projectDir, parent), stem, extension)
  const file = joinPath(parent, filename)
  const destination = resolveInside(projectDir, file)
  await fs.copyFile(sourcePath, destination)
  const size = await readImageSize(destination)
  if (asset.file && asset.file !== file) await deleteFileIfUnused(projectDir, snapshot.assets, asset.file, asset.id)
  const next: Asset = {
    ...asset,
    file,
    width: size.width,
    height: size.height,
    format: extension.slice(1)
  }
  await saveAsset(projectDir, next)
  return readProject(projectDir)
}

async function readImageSize(file: string): Promise<{ width: number; height: number }> {
  const decoded = nativeImage.createFromPath(file)
  if (!decoded.isEmpty()) return decoded.getSize()
  return headerImageSize(await fs.readFile(file)) ?? { width: 0, height: 0 }
}

/** Copies pictures beside a sprite. Returns their project paths in the order given. */
export async function importSpritePictures(projectDir: string, relativePath: string, sourcePaths: string[]): Promise<string[]> {
  if (!relativePath.toLowerCase().endsWith('.sprite.json')) throw new Error('Choose a sprite before importing.')
  await fs.access(resolveInside(projectDir, relativePath))
  if (sourcePaths.some((source) => !IMAGE_EXTENSIONS.has(path.extname(source).toLowerCase()))) {
    throw new Error('Import a PNG, JPEG, WebP, or GIF file.')
  }
  const parent = parentPath(relativePath)
  const files: string[] = []
  for (const source of sourcePaths) {
    const extension = path.extname(source).toLowerCase()
    const stem = sanitizeFileStem(path.basename(source, path.extname(source)))
    const filename = await uniqueFilename(resolveInside(projectDir, parent), stem, extension)
    const file = joinPath(parent, filename)
    await fs.copyFile(source, resolveInside(projectDir, file))
    files.push(file)
  }
  return files
}

export async function importAudio(projectDir: string, relativePath: string, sourcePath: string): Promise<ProjectSnapshot> {
  const snapshot = await readProject(projectDir)
  const asset = snapshot.assets.find((item) => item.relativePath === relativePath)
  if (!asset || asset.type !== 'audio') throw new Error('Choose an audio asset before importing.')
  const extension = path.extname(sourcePath).toLowerCase()
  if (!AUDIO_EXTENSIONS.has(extension)) throw new Error('Import a WAV, OGG, or MP3 file.')
  const parent = parentPath(relativePath)
  const stem = sanitizeFileStem(path.basename(sourcePath, extension))
  const filename = await uniqueFilename(resolveInside(projectDir, parent), stem, extension)
  const file = joinPath(parent, filename)
  const destination = resolveInside(projectDir, file)
  await fs.copyFile(sourcePath, destination)
  if (asset.file && asset.file !== file) await deleteFileIfUnused(projectDir, snapshot.assets, asset.file, asset.id)
  const next: Asset = {
    ...asset,
    file,
    duration: extension === '.wav' ? wavDuration(await fs.readFile(destination)) : 0,
    format: extension.slice(1)
  }
  await saveAsset(projectDir, next)
  return readProject(projectDir)
}

export function resolveInside(root: string, relative: string): string {
  const full = path.resolve(root, ...relative.split('/').filter(Boolean))
  const rel = path.relative(root, full)
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Path escapes the project.')
  return full
}

async function walk(
  projectDir: string,
  relative: string,
  folders: string[],
  assets: Asset[],
  warnings: string[]
): Promise<void> {
  const abs = resolveInside(projectDir, relative)
  const entries = await fs.readdir(abs, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const child = joinPath(relative, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      folders.push(child)
      await walk(projectDir, child, folders, assets, warnings)
      continue
    }
    if (relative === '' && (entry.name === 'project.json' || entry.name === 'workspace.json')) continue
    if (!stemOfAssetFile(entry.name)) continue
    try {
      const parsed = parseAsset(JSON.parse(await fs.readFile(path.join(abs, entry.name), 'utf8')), child)
      assets.push(parsed)
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : `Could not read ${child}.`)
    }
  }
}

async function siblingStems(directory: string): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  return entries.flatMap((entry) => {
    if (entry.name.startsWith('.')) return []
    if (entry.isDirectory()) return [entry.name]
    return stemOfAssetFile(entry.name)?.stem ?? []
  })
}

function currentStem(relativePath: string): string {
  const base = relativePath.split('/').pop() ?? ''
  return stemOfAssetFile(base)?.stem ?? base
}

async function deleteFileIfUnused(
  projectDir: string,
  assets: Asset[],
  file: string,
  exceptId: string
): Promise<void> {
  if (assets.some((asset) => asset.id !== exceptId && assetFiles(asset).includes(file))) return
  await fs.rm(resolveInside(projectDir, file), { force: true })
}

function wavDuration(buffer: Buffer): number {
  if (buffer.length < 44) return 0
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') return 0
  let offset = 12
  let sampleRate = 0
  let channels = 0
  let bits = 0
  let dataSize = 0
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    if (id === 'fmt ' && size >= 16 && offset + 24 <= buffer.length) {
      channels = buffer.readUInt16LE(offset + 10)
      sampleRate = buffer.readUInt32LE(offset + 12)
      bits = buffer.readUInt16LE(offset + 22)
    } else if (id === 'data') {
      dataSize = size
      break
    }
    offset += 8 + size + (size % 2)
  }
  const bytes = sampleRate * channels * (bits / 8)
  if (!bytes || !dataSize) return 0
  return dataSize / bytes
}

async function renamePath(from: string, to: string): Promise<void> {
  if (from === to) return
  try {
    await fs.rename(from, to)
  } catch (error) {
    if (from.toLowerCase() === to.toLowerCase()) return
    throw error
  }
}

async function uniqueFilename(directory: string, stem: string, extension: string, taken: string[] = []): Promise<string> {
  const entries = new Set([...(await fs.readdir(directory)), ...taken].map((name) => name.toLowerCase()))
  let filename = `${stem}${extension}`
  let index = 2
  while (entries.has(filename.toLowerCase())) {
    filename = `${stem} ${index}${extension}`
    index += 1
  }
  return filename
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  const body = `${JSON.stringify(value, null, 2)}\n`
  await fs.writeFile(tmp, body, 'utf8')
  try {
    await fs.rename(tmp, file)
  } catch (error) {
    if (!isErrno(error) || (error.code !== 'EEXIST' && error.code !== 'EPERM')) {
      await fs.rm(tmp, { force: true })
      throw error
    }
    await fs.rm(file, { force: true })
    await fs.rename(tmp, file)
  }
}

function isErrno(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error
}
