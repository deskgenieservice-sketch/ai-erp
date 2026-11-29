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

export interface KbSearchOpts {
  category?: string;
  /** 只查这个语言的文档 */
  lang?: string;
  /** 使用手册只查这个语言那份,其他资料不限语言(AI 助手用) */
  manualLang?: string;
}

const MAX_CHUNK = 800;
const MANUAL_DIR = resolve(__dirname, '../../../../../docs/manual');
/** 关键词检索时忽略的常见虚词 / 口语词(分词后整词比对) */
const STOPWORDS = new Set([
  '怎么', '如何', '什么', '为什么', '可以', '能否', '是否', '哪里', '哪个', '请问', '一下', '我们', '你们', '这个', '那个',
  '我有', '一张', '一个', '一笔', '一份', '应该', '需要', '还是', '没有', '怎样', '现在', '要不要', '是不是', '能不能', '可不可以',
  '系统', '时候', '已经', '自己', '他们', '帮我', '告诉', '知道', '的话', '这样', '那样', '这些', '那些', '然后', '还有', '想要',
  'the', 'and', 'for', 'how', 'what', 'where', 'can', 'do', 'does', 'is', 'are', 'to', 'of', 'in', 'on', 'my', 'it', 'an', 'or', 'should', 'with', 'system',
]);
/** 连续单字拼词时视为分隔的虚字(「的住」「要报」这类跨词组合不再当关键词) */
const STOP_CHARS = new Set([...'的了和与及或在是要到把被给将对从向也都就还又呢吗吧啊么怎去来我你他她它这那有个张些一二三四五六七八九十两几']);
/**
 * 「有关」门槛,用 scripts/fixtures/ai-questions.json 口语题库实测标定(2026-11-29,70 道相关题 + 3 道无关题),改打分 / 换嵌入模型必须重跑再定。
 * 混合检索(正常):余弦相似度 + KW_WEIGHT × 关键词严格分。0.5 时相关题 69/70、无关题 0 误给;0.45 起开始误给
 */
const VEC_MIN_SCORE = 0.5;
/**
 * 纯关键词(嵌入模型不可用时的降级):分不开相关与无关(「推荐一部电影」靠「推荐」就满分),只能召回优先——
 * 0.2 时相关题 52/70(0.3 时只剩 33/70);多给一段无关资料的代价远小于模型没资料时自己编
 */
const KW_MIN_SCORE = 0.2;
/** 混合检索里关键词得分的权重 */
const KW_WEIGHT = 0.3;
/** 每篇文档最多取几段:避免一篇文档的多个小节占满名额(问「A 还是 B」时两边资料都要有) */
const PER_DOC = 2;
/** AI 助手每轮最多拿几段资料(诊断接口同值,保证测的就是实际喂给模型的)。4 段时「账龄」「业务支付申请」常排第 5 被挡掉 */
export const CHAT_SOURCES = 6;
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });

type KbRow = { id: string; docId: string; title: string; heading: string; content: string; score: number };

/** 按得分顺序取前 k 段,每篇文档最多 PER_DOC 段 */
function capPerDoc(rows: KbRow[], k: number): KbRow[] {
  const perDoc = new Map<string, number>();
  const out: KbRow[] = [];
  for (const r of rows) {
    const n = perDoc.get(r.docId) ?? 0;
    if (n >= PER_DOC) continue;
    perDoc.set(r.docId, n + 1);
    out.push(r);
    if (out.length >= k) break;
  }
  return out;
}

@Injectable()
export class KbService {
  private readonly logger = new Logger('KB');
  /** 提问向量缓存:AI 助手同一句话先取链接候选(/ai/related)再对话,各检索一次,只算一次向量 */
  private readonly qvCache = new Map<string, { v: number[]; at: number }>();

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

  /**
   * 提问的向量(带 10 分钟缓存,最多 200 条);提问时等嵌入最多 5 秒,GB10 关机时尽快退回关键词,不拖慢 AI 助手。
   * 换嵌入模型后重启服务即清空缓存
   */
  private async queryVector(question: string): Promise<number[] | undefined> {
    const key = `${this.embedConfig().model}|${question}`;
    const hit = this.qvCache.get(key);
    if (hit && Date.now() - hit.at < 600_000) return hit.v;
    const [v] = (await this.embed([question], 5_000)) ?? [];
    if (!v) return undefined;
    if (this.qvCache.size >= 200) this.qvCache.delete(this.qvCache.keys().next().value!);
    this.qvCache.set(key, { v, at: Date.now() });
    return v;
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
  private async embed(texts: string[], timeoutMs = 60_000): Promise<number[][] | null> {
    const c = this.embedConfig();
    if (!c.baseUrl || !c.model || !texts.length) return null;
    try {
      const res = await fetch(`${c.baseUrl}/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}) },
        body: JSON.stringify({ model: c.model, input: texts }),
        signal: AbortSignal.timeout(timeoutMs),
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

  /**
   * 关键词切分:英文按单词;中文用 Node 内置分词(Intl.Segmenter,不加依赖)取 ≥2 字的词,
   * 分词器把业务词拆碎的(分/包、门/店、清/关)把连续单字重新拼起来按二字切,虚字(的 / 要 / 我…)处断开
   */
  terms(q: string): string[] {
    const out = new Set<string>();
    for (const w of q.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []) out.add(w);
    for (const seg of q.match(/[一-龥]+/g) ?? []) {
      let run = '';
      const flush = () => {
        for (let i = 0; i < run.length - 1; i++) out.add(run.slice(i, i + 2));
        run = '';
      };
      for (const { segment: w } of segmenter.segment(seg)) {
        if (w.length >= 2) { flush(); out.add(w); continue; }
        if (STOP_CHARS.has(w)) flush();
        else run += w;
      }
      flush();
    }
    return [...out].filter((t) => !STOPWORDS.has(t)).slice(0, 20);
  }

  async retrieve(user: AuthUser, question: string, k = 5, opts: KbSearchOpts = {}): Promise<KbSource[]> {
    return (await this.search(user, question, k, opts)).sources;
  }

  /** 检索并只留「有关」的段落(按检索方式用各自的门槛):AI 助手、审核引用制度都走这里,门槛只在这里定 */
  async relevant(user: AuthUser, question: string, k = 4, opts: KbSearchOpts = {}): Promise<KbSource[]> {
    const { mode, sources } = await this.search(user, question, k, opts);
    const min = mode === 'vector' ? VEC_MIN_SCORE : KW_MIN_SCORE;
    return sources.filter((s) => s.score >= min).map((s, i) => ({ ...s, n: i + 1 }));
  }

  private async search(user: AuthUser, question: string, k: number, opts: KbSearchOpts): Promise<{ mode: 'vector' | 'keyword'; sources: KbSource[] }> {
    const filters = [this.visibleSql(user)];
    if (opts.category) filters.push(Prisma.sql`d.category = ${opts.category}`);
    if (opts.lang) filters.push(Prisma.sql`d.lang = ${opts.lang}`);
    // 使用手册中英各一份,只取界面语言那份;制度等其他资料不分语言都查
    if (opts.manualLang) filters.push(Prisma.sql`(d.category <> 'manual' OR d.lang = ${opts.manualLang})`);
    const where = Prisma.join(filters, ' AND ');

    const kw = await this.keywordScores(question, where);
    const qv = await this.queryVector(question);
    let mode: 'vector' | 'keyword' = 'keyword';
    let rows: KbRow[] = kw;
    if (qv) {
      // 混合检索:语义相似度(能跨同义词:「挪仓库」≈「调拨」)为主,关键词得分加权补充(专有名词、单据名精确命中)
      // ponytail: 向量候选取前 200 段再与关键词合并;段落上万时给 embedding 建 HNSW 索引
      const vec = await this.prisma.$queryRaw<KbRow[]>`
        SELECT c.id, c."docId", d.title, c.heading, c.content, 1 - (c.embedding <=> ${`[${qv.join(',')}]`}::vector) AS score
        FROM "KbChunk" c JOIN "KbDoc" d ON d.id = c."docId"
        WHERE c.embedding IS NOT NULL AND ${where}
        ORDER BY c.embedding <=> ${`[${qv.join(',')}]`}::vector
        LIMIT 200`;
      if (vec.length) {
        mode = 'vector';
        const kwById = new Map(kw.map((r) => [r.id, r.strict]));
        rows = vec.map((r) => ({ ...r, score: Number(r.score) + KW_WEIGHT * (kwById.get(r.id) ?? 0) })).sort((a, b) => b.score - a.score);
      }
    }

    return {
      mode,
      sources: capPerDoc(rows, k).map((r, i) => ({
        n: i + 1, docId: r.docId, title: r.title, heading: r.heading,
        snippet: r.content.slice(0, 600), score: Number(Number(r.score).toFixed(3)),
      })),
    };
  }

  /**
   * 关键词打分(全部候选,降序):ILIKE 粗筛出含任一关键词的段落,再打分。
   *  - 每个词按稀有度加权(IDF):「差旅」「住宿」这类少见词比「报销」「单据」这类到处都有的词更能说明相关
   *  - 位置:命中本节小标题 3、只命中文档标题 1.5(文档标题挂在每一节上,不能让整篇文档每节都吃满分)、命中正文 +1
   *  - score(纯关键词模式用)= 加权命中 / 资料里出现过的词都命中时的满分(0~1):口语碎词(「下周」「三天」)资料里没有,不进分母
   *  - strict(混合检索的加分用)= 加权命中 / 全部关键词都命中时的满分:资料里没有的词按最稀有算进分母——
   *    问句核心词资料里都没有(「推荐一部电影」的「电影」),这段只是碰巧沾了个泛词(「推荐」),不该加分
   * ponytail: 候选一次全取到内存打分(现 ~600 段);知识库上万段时改用 PostgreSQL 全文检索(zhparser / pg_bigm)
   */
  private async keywordScores(question: string, where: Prisma.Sql): Promise<(KbRow & { strict: number })[]> {
    const terms = this.terms(question);
    if (!terms.length) return [];
    const likes = Prisma.join(terms.map((t) => Prisma.sql`(c.heading ILIKE ${`%${t}%`} OR c.content ILIKE ${`%${t}%`})`), ' OR ');
    const [candidates, [{ n: total }]] = await Promise.all([
      this.prisma.$queryRaw<KbRow[]>`
        SELECT c.id, c."docId", d.title, c.heading, c.content, 0::float AS score
        FROM "KbChunk" c JOIN "KbDoc" d ON d.id = c."docId"
        WHERE ${where} AND (${likes})
        LIMIT 5000`,
      this.prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "KbChunk" c JOIN "KbDoc" d ON d.id = c."docId" WHERE ${where}`,
    ]);
    const docs = candidates.map((r) => {
      const heading = r.heading.toLowerCase();
      const cut = heading.indexOf(' > ');
      return { r, title: cut < 0 ? heading : heading.slice(0, cut), leaf: cut < 0 ? '' : heading.slice(cut + 3), content: r.content.toLowerCase() };
    });
    const idf = new Map<string, number>();
    let missing = 0;
    for (const t of terms) {
      const df = docs.filter((d) => d.title.includes(t) || d.leaf.includes(t) || d.content.includes(t)).length;
      if (df) idf.set(t, Math.log(1 + Math.max(total, df) / df));
      else missing += Math.log(1 + Math.max(total, 1));
    }
    const full = [...idf.values()].reduce((s, w) => s + w * 4, 0);
    if (!full) return [];
    return docs
      .map((d) => {
        let s = 0;
        for (const [t, w] of idf) s += w * ((d.leaf.includes(t) ? 3 : d.title.includes(t) ? 1.5 : 0) + (d.content.includes(t) ? 1 : 0));
        return { ...d.r, score: s / full, strict: s / (full + missing * 4) };
      })
      .sort((a, b) => b.score - a.score);
  }

  /** 知识库问答:检索 → 交给大模型并要求标注出处;未配置大模型时只返回检索结果 */
  async ask(user: AuthUser, question: string, lang: 'zh-CN' | 'en-US', opts: KbSearchOpts = {}) {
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
