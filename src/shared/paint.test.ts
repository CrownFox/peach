import { describe, expect, it } from 'vitest'
import { pageScrollAnchor } from './paint'

describe('page scroll', () => {
  it('opens a page at the top', () => {
    expect(pageScrollAnchor({ pageKey: '', scrollTop: 0, scrollHeight: 0, clientHeight: 0 }, 'book\nChapter/Page', true)).toEqual({
      scrollTop: 0,
      follow: false
    })
    expect(pageScrollAnchor({ pageKey: 'book\nOne', scrollTop: 400, scrollHeight: 500, clientHeight: 80 }, 'book\nTwo', true)).toEqual({
      scrollTop: 0,
      follow: false
    })
  })

  it('keeps a reader who is already at the end of the same page', () => {
    expect(pageScrollAnchor({ pageKey: 'book\nChapter/Page', scrollTop: 0, scrollHeight: 400, clientHeight: 80 }, 'book\nChapter/Page', true)).toEqual({
      scrollTop: 0,
      follow: false
    })
    expect(pageScrollAnchor({ pageKey: 'book\nChapter/Page', scrollTop: 320, scrollHeight: 400, clientHeight: 80 }, 'book\nChapter/Page', true)).toEqual({
      scrollTop: 320,
      follow: true
    })
    expect(pageScrollAnchor({ pageKey: 'book\nChapter/Page', scrollTop: 40, scrollHeight: 400, clientHeight: 80 }, 'book\nChapter/Page', true)).toEqual({
      scrollTop: 40,
      follow: false
    })
  })

  it('returns to the top when scrolling is off', () => {
    expect(pageScrollAnchor({ pageKey: 'book\nChapter/Page', scrollTop: 320, scrollHeight: 400, clientHeight: 80 }, 'book\nChapter/Page', false)).toEqual({
      scrollTop: 0,
      follow: false
    })
  })
})
