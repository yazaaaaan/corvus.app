// Tags: ui
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Linkify } from '@/components/ui/linkify'

const html = (text: string) => renderToStaticMarkup(createElement(Linkify, { text, className: 'l' }))
const a = (href: string, label = href) => `<a href="${href}" target="_blank" rel="noopener noreferrer nofollow" class="l">${label}</a>`

describe('Linkify', () => {
  it('leaves plain text alone', () => {
    expect(html('no links here')).toBe('no links here')
  })
  it('links http(s) and www addresses', () => {
    expect(html('see https://example.com/a?b=1 now')).toBe(`see ${a('https://example.com/a?b=1')} now`)
    expect(html('go www.figma.com/file')).toBe(`go ${a('https://www.figma.com/file', 'www.figma.com/file')}`)
  })
  it('drops sentence punctuation after the address', () => {
    expect(html('Done: https://x.io/doc.')).toBe(`Done: ${a('https://x.io/doc')}.`)
    expect(html('(https://x.io/doc)')).toBe(`(${a('https://x.io/doc')})`)
    expect(html('https://en.wikipedia.org/wiki/Foo_(bar)')).toBe(a('https://en.wikipedia.org/wiki/Foo_(bar)'))
  })
  it('escapes the surrounding text and never links other schemes', () => {
    expect(html('<b>hi</b> javascript:alert(1)')).toBe('&lt;b&gt;hi&lt;/b&gt; javascript:alert(1)')
  })
})
