// 国家包参数:库里没有就按包默认值懒创建(待确认);改值打回待确认,确认是单独动作;全部写审计
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BizException } from '../../../common/http';
import { PrismaService } from '../../../common/prisma';
import { AuditService } from '../../../core/core.module';
import { countryPack } from './registry';
import type { CountryPack, ParamDef, ParamMap, ParamValue } from './types';

export interface ParamRow {
  key: string; group: string; nameZh: string; nameEn: string; type: ParamDef['type']; unit: string | null;
  value: ParamValue; default: ParamValue; status: 'pending' | 'confirmed';
  source: string; sourceNote: string | null; note: string | null;
  confirmedBy: string | null; confirmedAt: Date | null; updatedBy: string | null; updatedAt: Date;
}

/** 按参数类型校验并规整取值;不合法抛 finance.countryParamInvalid */
export function normalizeParam(def: ParamDef, raw: unknown): ParamValue {
  const bad = () => new BizException('finance.countryParamInvalid', 400, { key: def.key });
  switch (def.type) {
    case 'bool':
      if (typeof raw !== 'boolean') throw bad();
      return raw;
    case 'text': {
      if (typeof raw !== 'string') throw bad();
      const v = raw.trim();
      if (!v || v.length > 200 || (def.pattern && !new RegExp(def.pattern).test(v))) throw bad();
      return v;
    }
    default: {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) throw bad();
      if (def.type === 'int' && !Number.isInteger(raw)) throw bad();
      const min = def.min ?? 0;
      const max = def.max ?? (def.type === 'percent' ? 100 : 1e15);
      if (raw < min || raw > max) throw bad();
      return raw;
    }
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

@Injectable()
export class CountryParamService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  pack(country: string): CountryPack {
    const p = countryPack(country);
    if (!p) throw new BizException('finance.countryNoPack', 404, { country });
    return p;
  }

  private def(pack: CountryPack, key: string) {
    const d = pack.params.find((x) => x.key === key);
    if (!d) throw new BizException('finance.countryParamUnknown', 404, { key });
    return d;
  }

  /** 懒创建:包里有而库里没有的参数按默认值建成待确认(skipDuplicates 兜并发) */
  private async ensure(pack: CountryPack) {
    const have = await this.prisma.countryParam.findMany({ where: { country: pack.code }, select: { key: true } });
    const miss = pack.params.filter((d) => !have.some((h) => h.key === d.key));
    if (miss.length) {
      await this.prisma.countryParam.createMany({
        data: miss.map((d) => ({ country: pack.code, key: d.key, value: d.default as Prisma.InputJsonValue, status: 'pending', source: d.source })),
        skipDuplicates: true,
      });
    }
    return this.prisma.countryParam.findMany({ where: { country: pack.code } });
  }

  async list(country: string): Promise<ParamRow[]> {
    const pack = this.pack(country);
    const rows = new Map((await this.ensure(pack)).map((r) => [r.key, r]));
    return pack.params.map((d) => {
      const r = rows.get(d.key)!;
      return {
        key: d.key, group: d.group, nameZh: d.nameZh, nameEn: d.nameEn, type: d.type, unit: d.unit ?? null,
        value: r.value as ParamValue, default: d.default, status: r.status as 'pending' | 'confirmed',
        source: d.source, sourceNote: d.sourceNote ?? null, note: r.note,
        confirmedBy: r.confirmedBy, confirmedAt: r.confirmedAt, updatedBy: r.updatedBy, updatedAt: r.updatedAt,
      };
    });
  }

  /** 取值表(含确认状态),给日历 / 档案判断用 */
  async values(country: string): Promise<{ values: ParamMap; status: Record<string, 'pending' | 'confirmed'> }> {
    const rows = await this.list(country);
    return { values: Object.fromEntries(rows.map((r) => [r.key, r.value])), status: Object.fromEntries(rows.map((r) => [r.key, r.status])) };
  }

  /** 改值:不合法拒绝;值有变化则状态打回待确认并清确认人;值不变原样返回 */
  async update(userId: string, country: string, key: string, raw: unknown, note?: string) {
    const pack = this.pack(country);
    const def = this.def(pack, key);
    const value = normalizeParam(def, raw);
    await this.ensure(pack);
    const old = await this.prisma.countryParam.findUniqueOrThrow({ where: { country_key: { country: pack.code, key } } });
    const noteChanged = note !== undefined && (note || null) !== old.note;
    if (same(old.value, value) && !noteChanged) return this.one(pack, key);
    const changed = !same(old.value, value);
    await this.prisma.countryParam.update({
      where: { id: old.id },
      data: {
        value: value as Prisma.InputJsonValue, updatedBy: userId,
        ...(note !== undefined ? { note: note || null } : {}),
        ...(changed ? { status: 'pending', confirmedBy: null, confirmedAt: null } : {}),
      },
    });
    await this.audit.log(userId, 'finance.country.param.update', `country:${pack.code}:${key}`, { country: pack.code, key, from: old.value, to: value, fromStatus: old.status, note });
    return this.one(pack, key);
  }

  /** 确认当前取值(会计师核对出处后点确认);已确认的重复确认 = 无变化 */
  async confirm(userId: string, country: string, key: string) {
    const pack = this.pack(country);
    this.def(pack, key);
    await this.ensure(pack);
    const old = await this.prisma.countryParam.findUniqueOrThrow({ where: { country_key: { country: pack.code, key } } });
    if (old.status !== 'confirmed') {
      await this.prisma.countryParam.update({ where: { id: old.id }, data: { status: 'confirmed', confirmedBy: userId, confirmedAt: new Date() } });
      await this.audit.log(userId, 'finance.country.param.confirm', `country:${pack.code}:${key}`, { country: pack.code, key, value: old.value });
    }
    return this.one(pack, key);
  }

  private async one(pack: CountryPack, key: string) {
    return (await this.list(pack.code)).find((r) => r.key === key)!;
  }
}
