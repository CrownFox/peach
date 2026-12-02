import { isFrame, isGrid, nextCell } from './frameLayout'
import { parseSceneNodeId } from './sceneCamera'
import type { FrameComponent, MenuComponent, ZFieldComponent } from './types'

export function readZ(component: MenuComponent, override: { z?: number } | undefined): number {
  const value = typeof override?.z === 'number' ? override.z : component.z
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function orderZChildren(
  children: readonly MenuComponent[],
  parent: string,
  overrides: Record<string, { z?: number } | undefined> | undefined
): MenuComponent[] {
  return children
    .map((child, index) => ({ child, index }))
    .filter((item) => item.child.type !== 'zField')
    .sort((left, right) => {
      const leftKey = parent ? `${parent}/${left.child.id}` : left.child.id
      const rightKey = parent ? `${parent}/${right.child.id}` : right.child.id
      const delta = readZ(left.child, overrides?.[leftKey]) - readZ(right.child, overrides?.[rightKey])
      return delta === 0 ? left.index - right.index : delta
    })
    .map((item) => item.child)
}

export function frontOrder(components: readonly MenuComponent[]): MenuComponent[] {
  const result: MenuComponent[] = []
  for (let index = components.length - 1; index >= 0; index -= 1) {
    const component = components[index]
    if (!component) continue
    if (component.type !== 'zField') {
      result.push(component)
      continue
    }
    const children = component.children
      .map((child, childIndex) => ({ child, childIndex }))
      .filter((item) => item.child.type !== 'zField')
      .sort((left, right) => {
        const delta = readZ(right.child, undefined) - readZ(left.child, undefined)
        return delta === 0 ? right.childIndex - left.childIndex : delta
      })
    for (const item of children) result.push(item.child)
  }
  return result
}

export function findInList(
  components: readonly MenuComponent[],
  id: string
): { component: MenuComponent; field: ZFieldComponent | null } | null {
  for (const component of components) {
    if (component.id === id) return { component, field: null }
    if (component.type === 'zField') {
      const child = component.children.find((item) => item.id === id && item.type !== 'zField')
      if (child) return { component: child, field: component }
      const nested = findInList(component.children, id)
      if (nested) return nested
    }
    if (isFrame(component)) {
      const nested = findInList(component.children, id)
      if (nested) return nested
    }
  }
  return null
}

export function eachComponent(components: readonly MenuComponent[], visit: (component: MenuComponent) => void): void {
  for (const component of components) {
    visit(component)
    if (component.type === 'zField' || isFrame(component)) eachComponent(component.children, visit)
  }
}

export function enclosingFrame(components: readonly MenuComponent[], id: string): FrameComponent | null {
  for (const component of components) {
    if (isFrame(component)) {
      if (component.children.some((child) => child.id === id)) return component
      const nested = enclosingFrame(component.children, id)
      if (nested) return nested
    }
    if (component.type === 'zField') {
      const nested = enclosingFrame(component.children, id)
      if (nested) return nested
    }
  }
  return null
}

export function findComponent(components: readonly MenuComponent[], id: string): MenuComponent | null {
  return findInList(components, id)?.component ?? null
}

export function hitComponent(components: readonly MenuComponent[], nodeId: string): MenuComponent | null {
  const scene = parseSceneNodeId(nodeId)
  if (scene) return hitComponent(components, scene.viewerId)
  const parts = nodeId.split('/').filter((part) => part.length > 0)
  let list: readonly MenuComponent[] = components
  let found: MenuComponent | null = null
  for (const part of parts) {
    const next = findInList(list, part)?.component ?? null
    if (!next) return found
    found = next
    list = isFrame(next) || next.type === 'zField' ? next.children : []
  }
  return found
}

export function enclosingField(components: readonly MenuComponent[], id: string): ZFieldComponent | null {
  return findInList(components, id)?.field ?? null
}

export function canvasComponents(components: readonly MenuComponent[]): MenuComponent[] {
  return components.flatMap((component) =>
    component.type === 'zField' ? [component, ...component.children.filter((child) => child.type !== 'zField')] : [component]
  )
}

export function directPieces(components: readonly MenuComponent[]): MenuComponent[] {
  return canvasComponents(components)
}

export function findByHandle(components: readonly MenuComponent[], handle: string): MenuComponent | null {
  if (!handle) return null
  return canvasComponents(components).find((item) => item.handle === handle) ?? null
}

export function handleTaken(components: readonly MenuComponent[], handle: string, exceptId: string): boolean {
  if (!handle) return false
  return canvasComponents(components).some((item) => item.handle === handle && item.id !== exceptId)
}

export type LayerPlace = 'above' | 'below' | 'inside'

export function placeInCanvas(components: MenuComponent[], componentId: string, targetId: string, place: LayerPlace): boolean {
  if (!componentId || componentId === targetId) return false
  const source = slotOf(components, componentId)
  const target = slotOf(components, targetId)
  if (!source || !target) return false
  const moving = source.list[source.index]
  if (!moving) return false
  if (moving.type === 'zField' && (place === 'inside' || target.field)) return false
  if (place === 'inside') {
    const host = target.list[target.index]
    if (!host || host.id === moving.id) return false
    if (host.type === 'zField') {
      if (source.list === host.children && source.index === host.children.length - 1) return false
      const [item] = source.list.splice(source.index, 1)
      if (!item || item.type === 'zField') return false
      if (typeof item.z !== 'number') item.z = 0
      host.children.push(item)
      return true
    }
    if (isFrame(host)) {
      if (moving.type === 'zField') return false
      const [item] = source.list.splice(source.index, 1)
      if (!item || item.type === 'zField') return false
      delete item.z
      if (isGrid(host)) {
        const cell = nextCell(
          host.children.map((child) => ({ id: child.id, row: child.row ?? 0, column: child.column ?? 0 })),
          host.flow
        )
        item.row = cell.row
        item.column = cell.column
      }
      host.children.push(item)
      return true
    }
    return false
  }
  let insertAt = place === 'above' ? target.index + 1 : target.index
  const sameList = source.list === target.list
  if (sameList && source.index < insertAt) insertAt -= 1
  if (sameList && source.index === insertAt) return false
  const [item] = source.list.splice(source.index, 1)
  if (!item) return false
  if (target.field) {
    if (typeof item.z !== 'number') item.z = 0
  } else {
    delete item.z
  }
  target.list.splice(insertAt, 0, item)
  return true
}

function slotOf(
  components: MenuComponent[],
  id: string,
  field: ZFieldComponent | null = null
): { list: MenuComponent[]; index: number; field: ZFieldComponent | null } | null {
  const index = components.findIndex((component) => component.id === id)
  if (index >= 0) return { list: components, index, field }
  for (const component of components) {
    if (component.type === 'zField') {
      const nested = slotOf(component.children, id, component)
      if (nested) return nested
    }
    if (isFrame(component)) {
      const nested = slotOf(component.children, id, field)
      if (nested) return nested
    }
  }
  return null
}
