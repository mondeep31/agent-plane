// Agent replies → safe HTML. marked parses; we escape all raw HTML and allow only http(s)/mailto links.
import { Marked, type Tokens } from 'marked';
import { memo, useMemo } from 'react';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) { return esc(text); },
    link({ href, title, tokens }: Tokens.Link) {
      const inner = this.parser.parseInline(tokens);
      if (!/^(https?:|mailto:)/i.test(href)) return inner;
      return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer"${title ? ` title="${esc(title)}"` : ''}>${inner}</a>`;
    },
    image({ href, text }: Tokens.Image) {
      // No remote image loads; show as a link instead.
      if (!/^https?:/i.test(href)) return esc(text);
      return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text || href)}</a>`;
    },
    code({ text, lang }: Tokens.Code) {
      const label = lang ? `<div class="code-lang">${esc(lang.split(/\s/)[0])}</div>` : '';
      return `<div class="code-block">${label}<pre><code>${esc(text)}</code></pre></div>`;
    },
    table(token: Tokens.Table) {
      const head = token.header.map((c) => `<th${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</th>`).join('');
      const body = token.rows.map((r) => `<tr>${r.map((c) => `<td${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</td>`).join('')}</tr>`).join('');
      return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
    },
  },
});

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = useMemo(() => md.parse(text, { async: false }) as string, [text]);
  return <div className="md min-w-0 max-w-full" dangerouslySetInnerHTML={{ __html: html }} />;
});
