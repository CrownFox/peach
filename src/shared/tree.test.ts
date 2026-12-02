import { describe, expect, it } from 'vitest'
import type { TreeNode } from './types'
import { treeArrow, visibleTreeNodes } from './tree'

function node(kind: TreeNode['kind'], relativePath: string, children: TreeNode[] = []): TreeNode {
  return { kind, name: relativePath.split('/').pop() || 'Root', relativePath, children }
}

const rooms = node('folder', 'Rooms', [node('asset', 'Rooms/Main.menu.json')])
const root = node('folder', '', [rooms, node('asset', 'Hero.image.json')])

describe('tree arrows', () => {
  it('lists the open folders in tree order', () => {
    expect(visibleTreeNodes(root, []).map((item) => item.relativePath)).toEqual(['Rooms', 'Hero.image.json'])
    expect(visibleTreeNodes(root, ['Rooms']).map((item) => item.relativePath)).toEqual([
      'Rooms',
      'Rooms/Main.menu.json',
      'Hero.image.json'
    ])
  })

  it('moves through the visible rows and opens or closes a folder', () => {
    expect(treeArrow(root, ['Rooms'], '', 'ArrowDown')).toEqual({ action: 'select', path: 'Rooms' })
    expect(treeArrow(root, ['Rooms'], 'Rooms', 'ArrowDown')).toEqual({ action: 'select', path: 'Rooms/Main.menu.json' })
    expect(treeArrow(root, ['Rooms'], 'Hero.image.json', 'ArrowDown')).toBeNull()
    expect(treeArrow(root, ['Rooms'], 'Hero.image.json', 'ArrowUp')).toEqual({ action: 'select', path: 'Rooms/Main.menu.json' })
    expect(treeArrow(root, [], 'Rooms', 'ArrowRight')).toEqual({ action: 'expand', path: 'Rooms' })
    expect(treeArrow(root, ['Rooms'], 'Rooms', 'ArrowRight')).toEqual({ action: 'select', path: 'Rooms/Main.menu.json' })
    expect(treeArrow(root, ['Rooms'], 'Rooms', 'ArrowLeft')).toEqual({ action: 'collapse', path: 'Rooms' })
    expect(treeArrow(root, ['Rooms'], 'Rooms/Main.menu.json', 'ArrowLeft')).toEqual({ action: 'select', path: 'Rooms' })
    expect(treeArrow(root, [], 'Rooms', 'ArrowLeft')).toBeNull()
    expect(treeArrow(root, ['Rooms'], 'Hero.image.json', 'ArrowRight')).toBeNull()
  })
})
