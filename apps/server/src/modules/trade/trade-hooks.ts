// 贸易核心的注册接口:外贸等行业包在加载时注册,核心不反向 import 行业目录。
//   registerExtraPush:给核心单据追加「生成下游单据」下推目标(外贸:发货单 → 出口退税申报;工程:合同审批单 → 主合同 / 分包合同)
//   registerExtraFields:给核心单据追加表头字段与校验(零售:调拨单 → 来源门店要货单)
//   registerDeliveryCustomsLock:发货单报关单号是否已被行业单据占用(外贸:有效出口退税申报单引用时不能改)
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import type { DocDef, FieldMeta, PushTarget } from '../docengine/doc-def';

type Db = Prisma.TransactionClient;

const extraPush = new Map<string, { target: PushTarget; before?: string }[]>();
const extraFields = new Map<string, { fields: FieldMeta[]; schema: z.ZodRawShape }[]>();
const customsLocks: ((db: Db, deliveryId: string) => Promise<boolean>)[] = [];

/** 给单据追加下推目标(默认排在核心自带目标之后;before = 排在该核心目标之前,保持原有顺序) */
export function registerExtraPush(docCode: string, target: PushTarget, opts?: { before?: string }) {
  extraPush.set(docCode, [...(extraPush.get(docCode) ?? []), { target, before: opts?.before }]);
}

/** 某单据的行业追加下推目标(单据注册时合并) */
export function extraPushOf(docCode: string): PushTarget[] {
  return (extraPush.get(docCode) ?? []).map((x) => x.target);
}

/** 给单据追加表头字段(排在核心字段之后)与对应的表头校验;表头列已在核心表里时不改表结构 */
export function registerExtraFields(docCode: string, fields: FieldMeta[], schema: z.ZodRawShape) {
  extraFields.set(docCode, [...(extraFields.get(docCode) ?? []), { fields, schema }]);
}

/** 合并行业追加的下推目标与表头字段后的单据定义(核心模块注册单据时调用) */
export function withExtras<T extends DocDef>(d: T): T {
  const push = extraPush.get(d.code) ?? [];
  const extra = extraFields.get(d.code) ?? [];
  if (!push.length && !extra.length) return d;
  let pushTo = [...(d.pushTo ?? [])];
  for (const { target, before } of push) {
    const at = before ? pushTo.findIndex((p) => p.target === before) : -1;
    pushTo.splice(at < 0 ? pushTo.length : at, 0, target);
  }
  return {
    ...d,
    ...(push.length ? { pushTo } : {}),
    ...(extra.length ? {
      fields: [...d.fields, ...extra.flatMap((x) => x.fields)],
      headerSchema: extra.reduce((h, x) => h.extend(x.schema), d.headerSchema),
    } : {}),
  };
}

/** 注册「发货单报关单号已被占用」判断 */
export function registerDeliveryCustomsLock(fn: (db: Db, deliveryId: string) => Promise<boolean>) {
  customsLocks.push(fn);
}

/** 发货单报关单号是否已被行业单据占用;没有注册时视为未占用 */
export async function deliveryCustomsLocked(db: Db, deliveryId: string): Promise<boolean> {
  for (const fn of customsLocks) if (await fn(db, deliveryId)) return true;
  return false;
}
