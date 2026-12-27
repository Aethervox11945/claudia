import { marked } from 'marked'
import type { Token, Tokens } from 'marked'
import type { ComponentChildren } from 'preact'
import { memo } from 'preact/compat'
import { Code, Snippet } from './copy'
import { FileLink } from './files'

// Markdown becomes elements, never HTML text, so nothing in a chat can add
// markup or scripts to the page. Raw HTML shows as the text it is.

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0', '#39': "'" }
const decode = (text: string) => text.replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, name: string) => ENTITIES[name]!)

const isSafe = (href: string) => /^(https?:|mailto:)/i.test(href.trim())

function Link({ href, children }: { href: string; children: ComponentChildren }) {
  return isSafe(href) ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <FileLink href={href}>{children}</FileLink>
}

const inline = (tokens: Token[] | undefined): ComponentChildren => tokens?.map(one)

function one(token: Token): ComponentChildren {
  switch (token.type) {
    case 'strong': return <strong>{inline(token.tokens)}</strong>
    case 'em': return <em>{inline(token.tokens)}</em>
    case 'del': return <del>{inline(token.tokens)}</del>
    case 'codespan': return <Snippet text={token.text} />
    case 'br': return <br />
    case 'link': return <Link href={token.href}>{inline(token.tokens)}</Link>
    case 'image': return <Link href={token.href}>{token.text || 'Image'}</Link>
    case 'text': return token.tokens ? inline(token.tokens) : decode(token.text)
    case 'escape': return token.text
    case 'checkbox': return null
    default: return token.raw
  }
}

function block(token: Token): ComponentChildren {
  switch (token.type) {
    case 'space':
    case 'def': return null
    case 'hr': return <hr />
    case 'heading': {
      const Tag = `h${Math.min(token.depth + 1, 6)}` as 'h2'
      return <Tag>{inline(token.tokens)}</Tag>
    }
    case 'paragraph': return <p>{inline(token.tokens)}</p>
    case 'code': return <Code text={token.text} language={/^[\w+#.-]{1,20}/.exec(token.lang ?? '')?.[0]} />
    case 'blockquote': return <blockquote>{token.tokens?.map(block)}</blockquote>
    case 'list': {
      const list = token as Tokens.List
      const items = list.items.map(item => (
        <li class={item.task ? 'task' : undefined}>
          {item.task && <span class="tick" role="img" aria-label={item.checked ? 'Done' : 'Not done'}>{item.checked ? '✓' : '○'}</span>}
          {item.tokens.map(block)}
        </li>
      ))
      return list.ordered ? <ol start={Number(list.start) || 1}>{items}</ol> : <ul>{items}</ul>
    }
    case 'table': {
      const table = token as Tokens.Table
      const cell = (c: Tokens.TableCell) => (c.align ? `to-${c.align}` : undefined)
      return (
        <div class="table" tabIndex={0}>
          <table>
            <thead><tr>{table.header.map(c => <th class={cell(c)}>{inline(c.tokens)}</th>)}</tr></thead>
            <tbody>{table.rows.map(row => <tr>{row.map(c => <td class={cell(c)}>{inline(c.tokens)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )
    }
    case 'text': return token.tokens ? <>{inline(token.tokens)}</> : decode(token.text)
    default: return <p>{token.raw}</p>
  }
}

// In a chat a new line is one, as in the Claude app. Files are often wrapped by hand.
export const Markdown = memo(function Markdown({ text, isFile = false }: { text: string; isFile?: boolean }) {
  let tokens: Token[]
  try {
    tokens = marked.lexer(text, { gfm: true, breaks: !isFile })
  } catch {
    return <div class="md"><p class="plain">{text}</p></div>
  }

  return <div class="md">{tokens.map(block)}</div>
})
