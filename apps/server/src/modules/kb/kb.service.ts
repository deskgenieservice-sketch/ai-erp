// ============================================================
// 知识库服务
//  - 文档(Markdown)按标题切块存 KbChunk
//  - 配置了嵌入模型(EMBED_MODEL)时写入向量,检索走 pgvector 余弦相似度;
//    未配置时走关键词打分兜底(中文按二字词切分),保证不接 AI 也能用
//  - 所有检索先按可见范围过滤:全员 / 指定角色 / 指定部门
// ============================================================
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { AuthUser } from '../../common/auth';
import { PrismaService } from '../../common/prisma';
import { LlmService, setAiTag } from '../ai/llm.service';

export interface KbSource {
  n: number;
  docId: string;
  title: string;
  heading: string;
  snippet: string;
  score: number;
}

const MAX_CHUNK = 800;
const MANUAL_DIR = resolve(__dirname, '../../../../../docs/manual');
/** 关键词检索时忽略的常见虚词 */
const STOPWORDS = new Set(['怎么', '如何', '什么', '为什么', '可以', '能否', '是否', '哪里', '哪个', '请问', '一下', '我们', '你们', '这个', '那个']);

@Injectable()
export class KbService {
  private readonly logger = new Logger('KB');

  constructor(private readonly prisma: PrismaService, private readonly llm: LlmService) {}

  // ---------------- 可见范围 ----------------

  visibleWhere(user: AuthUser): Prisma.KbDocWhereInput {
    return {
      OR: [
        { visibility: 'all' },
        { visibility: 'roles', visibleRoles: { hasSome: user.roles } },
        ...(user.deptIds.length ? [{ visibility: 'depts', visibleDepts: { hasSome: user.deptIds } }] : []),
      ],
    };
  }

  private visibleSql(user: AuthUser) {
    return Prisma.sql`(d.visibility = 'all'
      OR (d.visibility = 'roles' AND d."visibleRoles" && ${user.roles}::text[])
      OR (d.visibility = 'depts' AND d."visibleDepts" && ${user.deptIds}::text[]))`;
  }

  // ---------------- 切块与向量 ----------------

  /** 按 Markdown 标题切块;过长的段落再按空行拆分 */
  chunk(title: string, markdown: string): { heading: string; content: string }[] {
    const sections: { heading: string; lines: string[] }[] = [{ heading: title, lines: [] }];
    const path: string[] = [];
    for (const line of markdown.split('\n')) {
      const m = /^(#{1,4})\s+(.*)$/.exec(line);
      if (m) {
        const level = m[1].length;
        path.length = Math.max(0, level - 1);
        path[level - 1] = m[2].trim();
        sections.push({ heading: [title, ...path.filter(Boolean).filter((h) => h !== title)].join(' > '), lines: [] });
      } else {
        sections[sections.length - 1].lines.push(line);
      }
    }
    const out: { heading: string; content: string }[] = [];
    for (const s of sections) {
      const text = s.lines.join('\n').trim();
      if (!text) continue;
      if (text.length <= MAX_CHUNK) {
        out.push({ heading: s.heading, content: text });
        continue;
      }
      let buf = '';
      for (const para of text.split(/\n\s*\n/)) {
        if (buf && buf.length + para.length > MAX_CHUNK) {
          out.push({ heading: s.heading, content: buf.trim() });
          buf = '';
        }
        buf += para + '\n\n';
      }
      if (buf.trim()) out.push({ heading: s.heading, content: buf.trim() });
    }
    return out;
  }

  private embedConfig() {
    return {
      baseUrl: (process.env.EMBED_BASE_URL || process.env.AI_BASE_URL || '').replace(/\/+$/, ''),
      model: process.env.EMBED_MODEL || '',
      apiKey: process.env.EMBED_API_KEY || process.env.AI_API_KEY || '',
    };
  }

  embeddingEnabled() {
    const c = this.embedConfig();
    return Boolean(c.baseUrl && c.model);
  }

  /** 调用兼容 OpenAI 的 /embeddings 接口;失败返回 null,由调用方降级 */
  private async embed(texts: string[]): Promise<number[][] | null> {
    const c = this.embedConfig();
    if (!c.baseUrl || !c.model || !texts.length) return null;
    try {
      const res = await fetch(`${c.baseUrl}/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}) },
        body: JSON.stringify({ model: c.model, input: texts }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { data: { embedding: number[]; index: number }[] };
      return data.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
    } catch (e) {
      this.logger.warn(`embedding failed: ${e}`);
      return null;
    }
  }

  /** 重建单篇文档的切块与向量 */
  async indexDoc(docId: string) {
    const doc = await this.prisma.kbDoc.findUnique({ where: { id: docId } });
    if (!doc) return { chunks: 0, embedded: 0 };
    const chunks = this.chunk(doc.title, doc.content);
    await this.prisma.$transaction([
      this.prisma.kbChunk.deleteMany({ where: { docId } }),
      this.prisma.kbChunk.createMany({ data: chunks.map((c, idx) => ({ docId, idx, heading: c.heading, content: c.content })) }),
    ]);
    let embedded = 0;
    const vectors = await this.embed(chunks.map((c) => `${c.heading}\n${c.content}`));
    if (vectors) {
      const rows = await this.prisma.kbChunk.findMany({ where: { docId }, orderBy: { idx: 'asc' }, select: { id: true } });
      for (let i = 0; i < rows.length; i++) {
        await this.prisma.$executeRaw`UPDATE "KbChunk" SET embedding = ${`[${vectors[i].join(',')}]`}::vector WHERE id = ${rows[i].id}`;
        embedded++;
      }
    }
    return { chunks: chunks.length, embedded };
  }

  async reindexAll() {
    const docs = await this.prisma.kbDoc.findMany({ select: { id: true } });
    let chunks = 0;
    let embedded = 0;
    for (const d of docs) {
      const r = await this.indexDoc(d.id);
      chunks += r.chunks;
      embedded += r.embedded;
    }
    return { docs: docs.length, chunks, embedded };
  }

  // ---------------- 检索 ----------------

  /** 关键词切分:英文按单词;中文按连续二字(无分词库时的常用折中) */
  private terms(q: string): string[] {
    const out = new Set<string>();
    for (const w of q.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []) out.add(w);
    for (const seg of q.match(/[一-龥]+/g) ?? []) {
      if (seg.length <= 2) out.add(seg);
      for (let i = 0; i < seg.length - 1; i++) out.add(seg.slice(i, i + 2));
    }
    return [...out].filter((t) => !STOPWORDS.has(t)).slice(0, 20);
  }

  async retrieve(user: AuthUser, question: string, k = 5, opts: { category?: string; lang?: string } = {}): Promise<KbSource[]> {
    const filters = [this.visibleSql(user)];
    if (opts.category) filters.push(Prisma.sql`d.category = ${opts.category}`);
    if (opts.lang) filters.push(Prisma.sql`d.lang = ${opts.lang}`);
    const where = Prisma.join(filters, ' AND ');

    type Row = { docId: string; title: string; heading: string; content: string; score: number };
    let rows: Row[] = [];

    const [qv] = (await this.embed([question])) ?? [];
    if (qv) {
      rows = await this.prisma.$queryRaw<Row[]>`
        SELECT c."docId", d.title, c.heading, c.content, 1 - (c.embedding <=> ${`[${qv.join(',')}]`}::vector) AS score
        FROM "KbChunk" c JOIN "KbDoc" d ON d.id = c."docId"
        WHERE c.embedding IS NOT NULL AND ${where}
        ORDER BY c.embedding <=> ${`[${qv.join(',')}]`}::vector
        LIMIT ${k}`;
    }

    if (!rows.length) {
      // 关键词兜底:先用 ILIKE 粗筛候选,再按命中词数与位置打分
      const terms = this.terms(question);
      if (!terms.length) return [];
      const likes = Prisma.join(terms.map((t) => Prisma.sql`(c.heading ILIKE ${`%${t}%`} OR c.content ILIKE ${`%${t}%`})`), ' OR ');
      const candidates = await this.prisma.$queryRaw<Row[]>`
        SELECT c."docId", d.title, c.heading, c.content, 0::float AS score
        FROM "KbChunk" c JOIN "KbDoc" d ON d.id = c."docId"
        WHERE ${where} AND (${likes})
        LIMIT 300`;
      rows = candidates
        .map((r) => {
          const h = r.heading.toLowerCase();
          const c = r.content.toLowerCase();
          const score = terms.reduce((s, t) => s + (h.includes(t) ? 3 : 0) + (c.includes(t) ? 1 : 0), 0);
          return { ...r, score: score / (terms.length * 4) };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, k);
    }

    return rows.map((r, i) => ({
      n: i + 1, docId: r.docId, title: r.title, heading: r.heading,
      snippet: r.content.slice(0, 600), score: Number(Number(r.score).toFixed(3)),
    }));
  }

  /** 知识库问答:检索 → 交给大模型并要求标注出处;未配置大模型时只返回检索结果 */
  async ask(user: AuthUser, question: string, lang: 'zh-CN' | 'en-US', opts: { category?: string; lang?: string } = {}) {
    const sources = await this.retrieve(user, question, 5, opts);
    const status = await this.llm.status();
    if (!status.configured || !sources.length) return { answer: null, sources };
    const context = sources.map((s) => `[${s.n}] ${s.heading}\n${s.snippet}`).join('\n\n');
    setAiTag({ kind: 'kb' });
    const answer = await this.llm.chat([
      {
        role: 'system',
        content: lang === 'en-US'
          ? 'Answer using ONLY the numbered reference passages. Cite sources like [1][2] after each statement. If the passages do not contain the answer, say so plainly. Answer in English, concisely, with steps where helpful.'
          : '只依据给出的编号资料回答,每个要点后用 [1][2] 标注出处;资料里没有的内容要明确说"知识库中没有相关说明",不要编造。用简体中文,简洁,能分步骤就分步骤。',
      },
      { role: 'user', content: `资料 / References:\n${context}\n\n问题 / Question: ${question}` },
    ], { temperature: 0.1 });
    return { answer, sources };
  }

  // ---------------- 导入系统使用说明 ----------------

  /** 从 docs/manual/<lang>/*.md 导入(按 slug 幂等更新) */
  async importManual(userId?: string) {
    let count = 0;
    for (const lang of ['zh-CN', 'en-US']) {
      const dir = join(MANUAL_DIR, lang);
      const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.md')).sort();
      for (const file of files) {
        const raw = await readFile(join(dir, file), 'utf8');
        const fm = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
        const meta = Object.fromEntries((fm?.[1] ?? '').split('\n').map((l) => l.split(/:\s*/, 2)).filter((x) => x.length === 2));
        const content = fm ? raw.slice(fm[0].length).trim() : raw.trim();
        const slug = `${lang}/${file.replace(/\.md$/, '')}`;
        const data = {
          title: meta.title ?? file, category: 'manual', lang, content,
          sort: Number(meta.order ?? 0), visibility: 'all', updatedById: userId,
        };
        const doc = await this.prisma.kbDoc.upsert({ where: { slug }, create: { ...data, slug, createdById: userId }, update: data });
        await this.indexDoc(doc.id);
        count++;
      }
    }
    return { count, embedding: this.embeddingEnabled() };
  }
}
