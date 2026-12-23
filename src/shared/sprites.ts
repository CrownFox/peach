/**
 * Sprite asset editing: canvas sizes, frame placement, sheet cutting, and timeline changes.
 * Every function returns a new value and leaves its arguments alone.
 */
import { createId } from './ids'
import { uniqueName } from './paths'
import { tileGrid } from './tiles'
import type { SpriteAnimation, SpriteAsset, SpriteFrame, SpritePicture } from './types'

export const DEFAULT_SPRITE_FPS = 8

/** The part of a picture that a new frame shows. */
export type FrameSource = { pictureId: string; x: number; y: number; width: number; height: number }

/** What to do with a frame that is wider or taller than the canvas. */
export type FitChoice = { mode: 'resize' } | { mode: 'clip'; x: number; y: number }

/** Choices by frame size, so each size is asked about once. */
export type FitChoices = Record<string, FitChoice>

export type SheetCell = { column: number; row: number; x: number; y: number; width: number; height: number }

export type SheetGrouping = 'one' | 'rows'

export function createSpriteAnimation(name: string, id = createId()): SpriteAnimation {
  return { id, name, width: 0, height: 0, originX: 0, originY: 0, fps: DEFAULT_SPRITE_FPS, loop: true, frames: [] }
}

export function nextAnimationName(existing: readonly string[]): string {
  const used = new Set(existing.map((name) => name.toLowerCase()))
  let index = 1
  while (used.has(`animation ${index}`)) index += 1
  return `Animation ${index}`
}

export function animationById(sprite: SpriteAsset, id: string | null): SpriteAnimation | null {
  return (id ? sprite.animations.find((item) => item.id === id) : undefined) ?? null
}

export function animationByName(sprite: SpriteAsset, name: string): SpriteAnimation | null {
  return sprite.animations.find((item) => item.name === name) ?? null
}

/** The wanted animation, or the default one, or the first one. */
export function startingAnimation(sprite: SpriteAsset, wantedId: string | null = null): SpriteAnimation | null {
  return animationById(sprite, wantedId) ?? animationById(sprite, sprite.defaultAnimationId) ?? sprite.animations[0] ?? null
}

export function addAnimation(sprite: SpriteAsset, animation: SpriteAnimation): SpriteAsset {
  return {
    ...sprite,
    animations: [...sprite.animations, animation],
    defaultAnimationId: animationById(sprite, sprite.defaultAnimationId) ? sprite.defaultAnimationId : (sprite.animations[0]?.id ?? animation.id)
  }
}

export function removeAnimation(sprite: SpriteAsset, id: string): SpriteAsset {
  const animations = sprite.animations.filter((item) => item.id !== id)
  const kept = animations.some((item) => item.id === sprite.defaultAnimationId)
  return pruneSpritePictures({ ...sprite, animations, defaultAnimationId: kept ? sprite.defaultAnimationId : (animations[0]?.id ?? null) })
}

export function duplicateAnimation(sprite: SpriteAsset, id: string, ids: () => string = createId): { sprite: SpriteAsset; id: string } | null {
  const source = animationById(sprite, id)
  if (!source) return null
  const copy: SpriteAnimation = {
    ...source,
    id: ids(),
    name: uniqueName(
      sprite.animations.map((item) => item.name),
      `${source.name} copy`
    ),
    frames: source.frames.map((frame) => ({ ...frame, id: ids() }))
  }
  const animations = [...sprite.animations]
  animations.splice(animations.indexOf(source) + 1, 0, copy)
  return { sprite: { ...sprite, animations }, id: copy.id }
}

export function replaceAnimation(sprite: SpriteAsset, next: SpriteAnimation): SpriteAsset {
  return { ...sprite, animations: sprite.animations.map((item) => (item.id === next.id ? next : item)) }
}

export function fitKey(width: number, height: number): string {
  return `${width}x${height}`
}

function hasCanvas(animation: SpriteAnimation): boolean {
  return animation.width > 0 && animation.height > 0
}

/** Changes the canvas. Frames stay centered and the origin stays on the same pixel of the art. */
export function resizeCanvas(animation: SpriteAnimation, width: number, height: number): SpriteAnimation {
  const nextWidth = Math.max(1, Math.round(width))
  const nextHeight = Math.max(1, Math.round(height))
  if (!hasCanvas(animation)) return { ...animation, width: nextWidth, height: nextHeight }
  const dx = Math.trunc((nextWidth - animation.width) / 2)
  const dy = Math.trunc((nextHeight - animation.height) / 2)
  return {
    ...animation,
    width: nextWidth,
    height: nextHeight,
    originX: animation.originX + dx,
    originY: animation.originY + dy,
    frames: animation.frames.map((frame) => ({ ...frame, offsetX: frame.offsetX + dx, offsetY: frame.offsetY + dy }))
  }
}

/** How far the clip window can slide along each axis. */
export function clipRange(canvas: { width: number; height: number }, size: { width: number; height: number }): { x: number; y: number } {
  return { x: Math.max(0, size.width - canvas.width), y: Math.max(0, size.height - canvas.height) }
}

function placeSource(animation: SpriteAnimation, source: FrameSource, choices: FitChoices, id: string): { animation: SpriteAnimation; frame: SpriteFrame } | null {
  let target = animation
  let rect = { ...source }
  if (!hasCanvas(target)) target = resizeCanvas(target, source.width, source.height)
  if (source.width > target.width || source.height > target.height) {
    const choice = choices[fitKey(source.width, source.height)]
    if (!choice) return null
    if (choice.mode === 'resize') {
      target = resizeCanvas(target, Math.max(target.width, source.width), Math.max(target.height, source.height))
    } else {
      const range = clipRange(target, source)
      rect = {
        ...source,
        x: source.x + Math.min(range.x, Math.max(0, Math.round(choice.x))),
        y: source.y + Math.min(range.y, Math.max(0, Math.round(choice.y))),
        width: Math.min(source.width, target.width),
        height: Math.min(source.height, target.height)
      }
    }
  }
  return {
    animation: target,
    frame: {
      id,
      pictureId: rect.pictureId,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      offsetX: Math.trunc((target.width - rect.width) / 2),
      offsetY: Math.trunc((target.height - rect.height) / 2)
    }
  }
}

/**
 * The first frame size that needs a choice, with the canvas as it will be at that point.
 * Null means `insertFrames` can place every frame.
 */
export function pendingFit(
  animation: SpriteAnimation,
  sources: readonly FrameSource[],
  choices: FitChoices
): { width: number; height: number; canvasWidth: number; canvasHeight: number; index: number } | null {
  let current = animation
  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index]
    if (!source || source.width <= 0 || source.height <= 0) continue
    const placed = placeSource(current, source, choices, '')
    if (!placed) {
      const canvas = hasCanvas(current) ? current : source
      return { width: source.width, height: source.height, canvasWidth: canvas.width, canvasHeight: canvas.height, index }
    }
    current = placed.animation
  }
  return null
}

/** Adds frames at `at`, or at the end. A source that still needs a choice is left out. */
export function insertFrames(
  animation: SpriteAnimation,
  sources: readonly FrameSource[],
  choices: FitChoices = {},
  at?: number,
  ids: () => string = createId
): SpriteAnimation {
  let current = animation
  const added: string[] = []
  for (const source of sources) {
    if (source.width <= 0 || source.height <= 0) continue
    const placed = placeSource(current, source, choices, ids())
    if (!placed) continue
    current = { ...placed.animation, frames: [...placed.animation.frames, placed.frame] }
    added.push(placed.frame.id)
  }
  if (at === undefined || at >= current.frames.length - added.length) return current
  const fresh = current.frames.filter((frame) => added.includes(frame.id))
  const rest = current.frames.filter((frame) => !added.includes(frame.id))
  rest.splice(Math.max(0, at), 0, ...fresh)
  return { ...current, frames: rest }
}

export function reorderList<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list]
  if (from < 0 || from >= next.length) return next
  const [moved] = next.splice(from, 1)
  if (moved !== undefined) next.splice(Math.min(next.length, Math.max(0, to)), 0, moved)
  return next
}

export function duplicateFrame(animation: SpriteAnimation, frameId: string, id = createId()): SpriteAnimation {
  const index = animation.frames.findIndex((frame) => frame.id === frameId)
  const source = animation.frames[index]
  if (!source) return animation
  const frames = [...animation.frames]
  frames.splice(index + 1, 0, { ...source, id })
  return { ...animation, frames }
}

/** Names the event a frame sends. A blank name removes it. */
export function setFrameEvent(animation: SpriteAnimation, frameId: string, event: string): SpriteAnimation {
  const name = event.trim()
  return {
    ...animation,
    frames: animation.frames.map((frame) => {
      if (frame.id !== frameId) return frame
      const { event: _previous, ...rest } = frame
      return name ? { ...rest, event: name } : rest
    })
  }
}

export function removeFrame(sprite: SpriteAsset, animationId: string, frameId: string): SpriteAsset {
  const animation = animationById(sprite, animationId)
  if (!animation) return sprite
  return pruneSpritePictures(replaceAnimation(sprite, { ...animation, frames: animation.frames.filter((frame) => frame.id !== frameId) }))
}

/** The part of a picture a frame shows, ready to be placed on another canvas. */
export function frameSource(frame: SpriteFrame): FrameSource {
  return { pictureId: frame.pictureId, x: frame.x, y: frame.y, width: frame.width, height: frame.height }
}

/** Moves a frame to the end of another animation. Unchanged when the frame still needs a choice. */
export function moveFrame(sprite: SpriteAsset, fromId: string, frameId: string, toId: string, choices: FitChoices = {}): SpriteAsset {
  const from = animationById(sprite, fromId)
  const to = animationById(sprite, toId)
  const frame = from?.frames.find((item) => item.id === frameId)
  if (!from || !to || !frame || from.id === to.id) return sprite
  if (pendingFit(to, [frameSource(frame)], choices)) return sprite
  const placed = setFrameEvent(insertFrames(to, [frameSource(frame)], choices, undefined, () => frame.id), frame.id, frame.event ?? '')
  return replaceAnimation(replaceAnimation(sprite, placed), { ...from, frames: from.frames.filter((item) => item.id !== frameId) })
}

/** Drops pictures that no frame shows. */
export function pruneSpritePictures(sprite: SpriteAsset): SpriteAsset {
  const used = new Set(sprite.animations.flatMap((animation) => animation.frames.map((frame) => frame.pictureId)))
  const pictures = sprite.pictures.filter((picture) => used.has(picture.id))
  return pictures.length === sprite.pictures.length ? sprite : { ...sprite, pictures }
}

/** Where imported frames go: a new animation per group, or the end of one animation. */
export type SpriteImportTarget = { kind: 'animations' } | { kind: 'frames'; animationId: string }

/**
 * Adds imported pictures and their frames. Each group becomes one new animation with a
 * numbered name, or every group is appended to the target animation.
 * `animationId` is the first animation that received frames.
 */
export function importSpriteFrames(
  sprite: SpriteAsset,
  pictures: readonly SpritePicture[],
  groups: readonly (readonly FrameSource[])[],
  target: SpriteImportTarget,
  choices: FitChoices = {},
  ids: () => string = createId
): { sprite: SpriteAsset; animationId: string | null } {
  let next: SpriteAsset = { ...sprite, pictures: [...sprite.pictures, ...pictures] }
  let animationId: string | null = null
  if (target.kind === 'frames') {
    const animation = animationById(next, target.animationId)
    if (!animation) return { sprite, animationId: null }
    next = replaceAnimation(next, insertFrames(animation, groups.flat(), choices, undefined, ids))
    animationId = animation.id
  } else {
    for (const group of groups) {
      if (group.length === 0) continue
      const name = nextAnimationName(next.animations.map((item) => item.name))
      const animation = insertFrames(createSpriteAnimation(name, ids()), group, choices, undefined, ids)
      next = addAnimation(next, animation)
      animationId ??= animation.id
    }
  }
  return { sprite: pruneSpritePictures(next), animationId }
}

/** Whole cells of a sheet, left to right, then top to bottom. */
export function sheetCells(imageWidth: number, imageHeight: number, cellWidth: number, cellHeight: number): SheetCell[] {
  const grid = tileGrid(cellWidth, cellHeight, imageWidth, imageHeight)
  if (grid.cols * grid.rows > 4096) return []
  const cells: SheetCell[] = []
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column < grid.cols; column += 1) {
      cells.push({ column, row, x: column * cellWidth, y: row * cellHeight, width: cellWidth, height: cellHeight })
    }
  }
  return cells
}

/** Indexes of cells where every pixel is fully transparent. `rgba` covers the whole image. */
export function emptyCells(rgba: ArrayLike<number>, imageWidth: number, cells: readonly SheetCell[]): number[] {
  return cells.flatMap((cell, index) => {
    for (let y = cell.y; y < cell.y + cell.height; y += 1) {
      for (let x = cell.x; x < cell.x + cell.width; x += 1) {
        if ((rgba[(y * imageWidth + x) * 4 + 3] ?? 0) > 0) return []
      }
    }
    return [index]
  })
}

/** The kept cells as one group, or one group per row. Rows with every cell left out are skipped. */
export function sheetGroups(cells: readonly SheetCell[], leftOut: ReadonlySet<number>, grouping: SheetGrouping): SheetCell[][] {
  const kept = cells.filter((_cell, index) => !leftOut.has(index))
  if (kept.length === 0) return []
  if (grouping === 'one') return [kept]
  const rows = new Map<number, SheetCell[]>()
  for (const cell of kept) rows.set(cell.row, [...(rows.get(cell.row) ?? []), cell])
  return [...rows.values()]
}
