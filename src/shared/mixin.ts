import { parentPath } from './paths'

export type MixinMenuNode =
  | { kind: 'mixin'; id: string; name: string }
  | { kind: 'folder'; name: string; children: MixinMenuNode[] }

type Bucket = {
  folders: Map<string, Bucket>
  mixins: { id: string; name: string }[]
}

export function mixinMenu(assets: readonly { id: string; type: string; name: string; relativePath: string }[]): MixinMenuNode[] {
  const root: Bucket = { folders: new Map(), mixins: [] }
  for (const asset of assets) {
    if (asset.type !== 'mixin') continue
    const parts = parentPath(asset.relativePath).split('/').filter(Boolean)
    const nested = parts[0]?.toLowerCase() === 'mixins' ? parts.slice(1) : []
    place(root, nested, { id: asset.id, name: asset.name })
  }
  return nodesOf(root)
}

function place(bucket: Bucket, parts: string[], mixin: { id: string; name: string }): void {
  const [head, ...rest] = parts
  if (!head) {
    bucket.mixins.push(mixin)
    return
  }
  let child = bucket.folders.get(head)
  if (!child) {
    child = { folders: new Map(), mixins: [] }
    bucket.folders.set(head, child)
  }
  place(child, rest, mixin)
}

function nodesOf(bucket: Bucket): MixinMenuNode[] {
  const folders = [...bucket.folders].sort((left, right) => left[0].localeCompare(right[0])).map(([name, child]) => ({
    kind: 'folder' as const,
    name,
    children: nodesOf(child)
  }))
  const mixins = bucket.mixins
    .slice()
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((item) => ({ kind: 'mixin' as const, id: item.id, name: item.name }))
  return [...folders, ...mixins]
}
