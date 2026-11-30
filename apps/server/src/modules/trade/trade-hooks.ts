// 贸易核心的注册接口:外贸等行业包在加载时注册,核心不反向 import 行业目录。
//   registerExtraPush:给核心单据追加「生成下游单据」下推目标(外贸:发货单 → 出口退税申报)
//   registerDeliveryCustomsLock:发货单报关单号是否已被行业单据占用(外贸:有效出口退税申报单引用时不能改)
import { Prisma } from '@prisma/client';
import type { PushTarget } from '../docengine/doc-def';

type Db = Prisma.TransactionClient;

const extraPush = new Map<string, PushTarget[]>();
const customsLocks: ((db: Db, deliveryId: string) => Promise<boolean>)[] = [];

/** 给单据追加下推目标(排在核心自带目标之后) */
export function registerExtraPush(docCode: string, target: PushTarget) {
  extraPush.set(docCode, [...(extraPush.get(docCode) ?? []), target]);
}

/** 某单据的行业追加下推目标(单据注册时合并) */
export function extraPushOf(docCode: string): PushTarget[] {
  return extraPush.get(docCode) ?? [];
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
