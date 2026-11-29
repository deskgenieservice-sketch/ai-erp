// ============================================================
// 自定义字段(核心能力):管理员给单据加表头字段,不改代码
//   - 定义存 CustomField(docType + key,key 为 cf_1、cf_2…,建好不改,类型不改)
//   - 值存在各单据表的 custom(JSONB)列:{ cf_1: '…', cf_2: 12.5 };停用的字段旧值保留
//   - 单据引擎在表单 / 列表 / 导出 / 打印 / 检索 / AI 描述 / 变更记录里并入;数字 / 金额 / 下拉 / 是否 可作审批条件
//   - 只有表里有 custom 列的单据才开放(启动时按 Prisma 元数据自检,漏加列的单据不会因此保存报错)
// ponytail: 定义缓存在进程内存,改定义后本进程即时刷新;多实例部署时其他实例要等重启或下次 reload(改为数据库通知 / 短 TTL 即可)
// ponytail: 暂不支持字段级权限(隐藏 / 只读)与列表页关键词搜索自定义字段;需要时在 FieldPermsService / list() 里补
// ============================================================
import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BizException } from '../common/http';
import { PrismaService } from '../common/prisma';

export const CF_TYPES = ['text', 'textarea', 'number', 'money', 'date', 'select', 'boolean'] as const;
export type CfType = (typeof CF_TYPES)[number];
/** 可作审批条件的类型(比较大小 / 等于) */
export const CF_CONDITION_TYPES: CfType[] = ['number', 'money', 'select', 'boolean'];
export const CF_SECTION = 'custom';
/** 每种单据最多几个自定义字段(防止表单失控) */
export const CF_MAX_PER_DOC = 30;

export interface CustomFieldDef {
  id: string; docType: string; key: string; labelZh: string; labelEn: string; type: CfType;
  options: string[]; required: boolean; showInList: boolean; sort: number; active: boolean;
  /** 布局:所在区块(单据自带区块 key 或 custom)、排在哪个字段之后(空 = 区块最后)、栅格宽度 6 / 12 / 24 */
  section: string; afterKey: string | null; span: number;
}

export type ShowWhen = { field: string; equals?: unknown; notEquals?: unknown; in?: unknown[] };

/** 条件显示是否成立(与前端 web/src/modules/biz/types.ts 的 fieldShown 同一规则,改一处要同步另一处) */
export function whenHolds(w: ShowWhen | undefined, values: Record<string, unknown>): boolean {
  if (!w) return true;
  const v = values[w.field];
  if (w.equals !== undefined && v !== w.equals) return false;
  if (w.notEquals !== undefined && v === w.notEquals) return false;
  if (w.in && !w.in.includes(v)) return false;
  return true;
}

const empty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

@Injectable()
export class CustomFieldService implements OnModuleInit {
  private cache = new Map<string, CustomFieldDef[]>();
  private customModels: Set<string> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.reload();
  }

  /** 重新加载全部定义(改定义后调用) */
  async reload() {
    const rows = await this.prisma.customField.findMany({ orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] });
    const next = new Map<string, CustomFieldDef[]>();
    for (const r of rows) {
      const list = next.get(r.docType) ?? [];
      list.push({ ...r, type: r.type as CfType });
      next.set(r.docType, list);
    }
    this.cache = next;
  }

  /** 某单据的全部定义(含停用,管理页用) */
  all(docType: string): CustomFieldDef[] {
    return this.cache.get(docType) ?? [];
  }

  /** 某单据启用中的定义(表单 / 列表 / 导出 / 检索用) */
  active(docType: string): CustomFieldDef[] {
    return this.all(docType).filter((f) => f.active);
  }

  /** 该单据表(Prisma 模型名,如 purchaseOrder)是否有 custom 列 */
  supports(model: string): boolean {
    if (!this.customModels) {
      this.customModels = new Set(Prisma.dmmf.datamodel.models.filter((m) => m.fields.some((f) => f.name === 'custom')).map((m) => m.name.toLowerCase()));
    }
    return this.customModels.has(model.toLowerCase());
  }

  /**
   * 保存单据时取自定义字段的值:按定义校验类型 / 必填 / 下拉范围,返回要写入 custom 列的对象。
   * 停用字段的旧值原样保留;body 里不认识的 cf_ 键丢弃;sectionShown 判断字段所在区块当前是否显示(隐藏区块里的字段不校验必填)
   */
  parse(docType: string, body: Record<string, unknown>, oldCustom: unknown, sectionShown: (section: string) => boolean = () => true): Record<string, unknown> {
    const old = (oldCustom && typeof oldCustom === 'object' ? oldCustom : {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const f of this.all(docType)) if (!f.active && f.key in old) out[f.key] = old[f.key];
    const bad = (path: string, message: string) => new BizException('validation.failed', 400, undefined, [{ path, message }]);
    for (const f of this.active(docType)) {
      const raw = body[f.key];
      if (empty(raw)) {
        // 所在区块按条件隐藏时(如合同「不涉及金额」藏起金额区块)看不见就不要求必填
        if (f.required && sectionShown(f.section)) throw bad(f.key, `${f.labelZh} 必填`);
        continue;
      }
      switch (f.type) {
        case 'text':
        case 'textarea': {
          const s = String(raw).trim();
          const max = f.type === 'text' ? 200 : 2000;
          if (s.length > max) throw bad(f.key, `${f.labelZh} 最多 ${max} 字`);
          out[f.key] = s;
          break;
        }
        case 'number':
        case 'money': {
          const n = Number(raw);
          if (!Number.isFinite(n) || Math.abs(n) > 1e13) throw bad(f.key, `${f.labelZh} 须为数字`);
          out[f.key] = f.type === 'money' ? Math.round(n * 100) / 100 : n;
          break;
        }
        case 'date': {
          const s = String(raw).slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw bad(f.key, `${f.labelZh} 日期格式不对`);
          out[f.key] = s;
          break;
        }
        case 'select':
          if (!f.options.includes(String(raw))) throw bad(f.key, `${f.labelZh} 不在可选范围内`);
          out[f.key] = String(raw);
          break;
        case 'boolean':
          out[f.key] = raw === true || raw === 'true' || raw === 1 || raw === '1';
          break;
      }
    }
    return out;
  }

  /** 把 custom 列展开成顶层 cf_ 键(取值、审批条件、检索用);custom 键本身去掉 */
  flatten<T extends Record<string, unknown>>(row: T): T {
    const c = row.custom;
    if (!c || typeof c !== 'object') return row;
    const { custom: _c, ...rest } = row as Record<string, unknown>;
    return { ...rest, ...(c as Record<string, unknown>) } as T;
  }
}
