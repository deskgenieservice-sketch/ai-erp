// Markdown 渲染(知识库、帮助中心、AI 回答共用);不渲染原始 HTML,避免 XSS
// streaming:流式输出中把文字按「一个汉字 / 一个英文词」包成 <span class="erp-tk">。
//   已显示的字位置不变,React 不会重建它们;只有新到的字挂载时播放「由浅到深」的显现动画(样式见 index.css)。
//   输出结束后去掉 streaming,恢复为普通 Markdown(不留多余标签)
import { memo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

// 最小的 hast 结构(不为此引入类型依赖)
interface HText { type: 'text'; value: string }
interface HElement { type: 'element'; tagName: string; properties?: Record<string, unknown>; children: HNode[] }
type HNode = HText | HElement | { type: string; children?: HNode[] };

/** 汉字 / 全角标点逐字,英文按词,空白原样保留 */
const TOKEN = /[⺀-鿿豈-﫿＀-￯　-〿]|[^\s⺀-鿿豈-﫿＀-￯　-〿]+|\s+/g;

function splitTokens(nodes: HNode[]): HNode[] {
  const out: HNode[] = [];
  for (const n of nodes) {
    if (n.type === 'text') {
      for (const piece of (n as HText).value.match(TOKEN) ?? []) {
        out.push(/^\s+$/.test(piece)
          ? { type: 'text', value: piece }
          : { type: 'element', tagName: 'span', properties: { className: ['erp-tk'] }, children: [{ type: 'text', value: piece }] });
      }
    } else if (n.type === 'element' && (n as HElement).tagName !== 'pre') {
      const el = n as HElement;
      out.push({ ...el, children: splitTokens(el.children) });
    } else {
      out.push(n);
    }
  }
  return out;
}
const rehypeTokens = () => (tree: { children: HNode[] }) => { tree.children = splitTokens(tree.children); };

/** urlTransform / components 为可选扩展(AI 助手的受控站内链接用);不传时行为与以前完全一致 */
interface MarkdownProps {
  children: string;
  streaming?: boolean;
  urlTransform?: (url: string) => string | null | undefined;
  components?: Components;
}

export const Markdown = memo(function Markdown({ children, streaming, urlTransform, components }: MarkdownProps) {
  return (
    <div className={`erp-markdown${streaming ? ' erp-streaming' : ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={streaming ? [rehypeTokens] : []}
        {...(urlTransform ? { urlTransform } : {})} {...(components ? { components } : {})}>{children}</ReactMarkdown>
    </div>
  );
});
