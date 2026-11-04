import { describe, expect, it } from 'vitest'
import { assetDocument, createAsset, parseAsset } from './assets'
import { mixinMenu } from './mixin'

describe('mixin menu', () => {
  it('nests folders under a root named Mixins and lists the rest at the top', () => {
    expect(mixinMenu([
      { id: 'a', type: 'mixin', name: 'Quote', relativePath: 'Mixins/Dialogue/Quote.mixin.json' },
      { id: 'b', type: 'mixin', name: 'Aside', relativePath: 'Mixins/Aside.mixin.json' },
      { id: 'c', type: 'mixin', name: 'Loose', relativePath: 'Scripts/Loose.mixin.json' },
      { id: 'd', type: 'script', name: 'Nope', relativePath: 'Mixins/Nope.script.json' },
      { id: 'e', type: 'mixin', name: 'Nested', relativePath: 'rooms/Mixins/Nested.mixin.json' }
    ])).toEqual([
      { kind: 'folder', name: 'Dialogue', children: [{ kind: 'mixin', id: 'a', name: 'Quote' }] },
      { kind: 'mixin', id: 'b', name: 'Aside' },
      { kind: 'mixin', id: 'c', name: 'Loose' },
      { kind: 'mixin', id: 'e', name: 'Nested' }
    ])
  })

  it('saves a mixin and reads it back', () => {
    const asset = createAsset('mixin', 'Quote', 'Mixins/Quote.mixin.json', 'quote')
    if (asset.type !== 'mixin') throw new Error('expected a mixin')
    asset.shape = 'paragraph'
    const parsed = parseAsset(assetDocument(asset), asset.relativePath)
    expect(parsed).toMatchObject({ type: 'mixin', id: 'quote', name: 'Quote', shape: 'paragraph', relativePath: 'Mixins/Quote.mixin.json' })
  })
})
