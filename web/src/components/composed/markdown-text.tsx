import { createElement, memo, type ComponentProps, type JSX } from 'react'
import Markdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'

type Tag = keyof JSX.IntrinsicElements

function styled<T extends Tag>(tag: T, className: string, extra: Partial<ComponentProps<T>> = {}) {
  return function Styled(props: ComponentProps<T> & ExtraProps) {
    const domProps: Partial<ComponentProps<T> & ExtraProps> = { ...props }
    delete domProps.node
    return createElement(tag, { ...extra, ...domProps, className: cn(className, props.className as string | undefined) })
  }
}

const LINK = { target: '_blank', rel: 'noopener noreferrer' }
const LINK_CLASS = 'underline underline-offset-4'
const MINOR_HEADING = 'mt-2 text-sm font-medium first:mt-0'
const StyledTable = styled('table', 'w-full border-collapse text-xs')

const COMPONENTS: Components = {
  h1: styled('h3', 'mt-3 text-base font-semibold first:mt-0'),
  h2: styled('h3', 'mt-3 text-sm font-semibold first:mt-0'),
  h3: styled('h4', 'mt-3 text-sm font-semibold first:mt-0'),
  h4: styled('h5', MINOR_HEADING),
  h5: styled('h6', MINOR_HEADING),
  h6: styled('h6', MINOR_HEADING),
  p: styled('p', 'my-2 first:mt-0 last:mb-0'),
  ul: styled('ul', 'my-2 list-disc space-y-1 pl-5 first:mt-0 last:mb-0'),
  ol: styled('ol', 'my-2 list-decimal space-y-1 pl-5 first:mt-0 last:mb-0'),
  blockquote: styled('blockquote', 'my-2 border-l-2 pl-3 text-muted-foreground'),
  a: styled('a', LINK_CLASS, LINK),
  img: ({ src, alt }) => (
    <a className={LINK_CLASS} href={typeof src === 'string' ? src : undefined} {...LINK}>{alt || 'Image'}</a>
  ),
  code: styled('code', 'rounded bg-background/60 px-1 py-0.5 font-mono text-xs'),
  pre: styled('pre', 'my-2 overflow-x-auto rounded-md bg-background/60 p-2 text-xs [&>code]:bg-transparent [&>code]:p-0'),
  table: (props) => (
    <div className="my-2 overflow-x-auto">
      <StyledTable {...props} />
    </div>
  ),
  th: styled('th', 'border px-2 py-1 text-left font-medium'),
  td: styled('td', 'border px-2 py-1'),
  hr: styled('hr', 'my-3 border-border'),
}

const PLUGINS = [remarkGfm]

export const MarkdownText = memo(function MarkdownText({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn('min-w-0 break-words', className)}>
      <Markdown remarkPlugins={PLUGINS} components={COMPONENTS} skipHtml>
        {text}
      </Markdown>
    </div>
  )
})
