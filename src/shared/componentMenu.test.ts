import { describe, expect, it } from 'vitest'
import { componentMenu } from './componentMenu'

describe('component menu', () => {
  it('groups the canvas add menu', () => {
    const menu = componentMenu({ scene: false, insideField: false, insideFrame: false })
    expect(menu.map((group) => group.category)).toEqual(['Graphics', 'Input', 'Layout', 'Physics'])
    expect(menu[0]?.items.map((item) => item.label)).toContain('Text Block')
    expect(menu[2]?.items.map((item) => item.label)).toEqual([
      'Composite',
      'Scene viewer',
      'Page viewer',
      'Z field',
      'Vertical Frame',
      'Horizontal Frame',
      'Grid Frame'
    ])
    expect(menu[3]?.items.map((item) => item.label)).toEqual(['Collider'])
  })

  it('hides a scene viewer on a scene and a z field inside a frame', () => {
    const scene = componentMenu({ scene: true, insideField: false, insideFrame: false })
    expect(scene.flatMap((group) => group.items.map((item) => item.type))).not.toContain('sceneViewer')
    const frame = componentMenu({ scene: false, insideField: false, insideFrame: true })
    expect(frame.flatMap((group) => group.items.map((item) => item.type))).not.toContain('zField')
    const field = componentMenu({ scene: true, insideField: true, insideFrame: false })
    const types = field.flatMap((group) => group.items.map((item) => item.type))
    expect(types).not.toContain('zField')
    expect(types).not.toContain('sceneViewer')
  })
})
