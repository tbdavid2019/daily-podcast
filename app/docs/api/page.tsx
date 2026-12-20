import { buildApiDocMarkdown, getBaseUrl } from '@/lib/discovery'
import { renderArticleMarkdownHtml } from '@/lib/markdown'

export const metadata = {
  title: 'API Documentation',
  description: 'Public discovery endpoints for DAVID888 Daily.',
}

export default function ApiDocsPage() {
  const html = renderArticleMarkdownHtml(buildApiDocMarkdown(getBaseUrl()))

  return (
    <article
      className="glass rounded-2xl p-6 sm:p-8 prose prose-zinc max-w-none prose-headings:scroll-mt-20 prose-a:text-[#0F4C81] prose-a:underline-offset-4 prose-code:before:content-none prose-code:after:content-none prose-code:bg-zinc-100 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded"
      // eslint-disable-next-line react/dom-no-dangerously-set-innerhtml
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
