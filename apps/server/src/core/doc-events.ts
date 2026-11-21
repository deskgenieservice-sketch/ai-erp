// ============================================================
// 单据里程碑:提交 / 批复 / 驳回 / 撤回 / 经办节点(签订、付款、备案……)/ 完结 / 作废
// 统一写入 DocEvent,数据中心按「某时间段内发生了什么」统计;也用于下推门槛(如合同须已签订)
// ============================================================
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Db } from '../common/prisma';

export interface DocEventInput {
  docType: string;
  docId: string;
  docNo?: string | null;
  event: string;
  amount?: Prisma.Decimal | number | string | null;
  baseAmount?: Prisma.Decimal | number | string | null;
  currency?: string | null;
  deptId?: string | null;
  userId?: string | null;
  data?: Record<string, unknown> | null;
  at?: Date;
}

const dec = (v: unknown) => (v === null || v === undefined || v === '' ? null : new Prisma.Decimal(String(v)));

@Injectable()
export class DocEventService {
  record(db: Db, e: DocEventInput) {
    return db.docEvent.create({
      data: {
        docType: e.docType, docId: e.docId, docNo: e.docNo ?? null, event: e.event, at: e.at ?? new Date(),
        amount: dec(e.amount), baseAmount: dec(e.baseAmount), currency: e.currency ?? null,
        deptId: e.deptId ?? null, userId: e.userId ?? null, data: (e.data ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  /** 某单据是否已到达某里程碑(取最近一次:之后若被作废则视为未到达) */
  async reached(db: Db, docType: string, docId: string, event: string) {
    const last = await db.docEvent.findFirst({ where: { docType, docId, event: { in: [event, 'voided'] } }, orderBy: { at: 'desc' } });
    return last?.event === event;
  }

  /** 单据的全部里程碑(时间顺序) */
  list(db: Db, docType: string, docId: string) {
    return db.docEvent.findMany({ where: { docType, docId }, orderBy: { at: 'asc' } });
  }
}
