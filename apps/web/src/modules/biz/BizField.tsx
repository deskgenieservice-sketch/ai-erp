// 按字段定义渲染输入控件 / 只读文本(表头与明细共用)
import { DownloadOutlined } from '@ant-design/icons';
import { Button, DatePicker, Form, Input, InputNumber, Select, Switch, Tooltip } from 'antd';
import { download } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import i18n from '../../i18n';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import { money, pickName } from '../../utils/format';
import { Masterdata, memoRefName, refLabel, userLabel, vehicleLabel } from '../../utils/masterdata';
import { CatalogPicker, CatalogItem } from '../../components/CatalogPicker';
import { expenseAccountItems, itemItems, partnerItems, projectItems } from '../../utils/catalog';
import type { FieldMeta } from './types';
import { BankCardSelect, BankCardText } from '../../components/BankCards';

/** 选项多的引用改用目录弹窗(会计科目、往来单位、物料、项目) */
const CATALOG_REFS: Record<string, { title: string; items: (md: Masterdata | undefined, f: FieldMeta) => CatalogItem[] }> = {
  expenseAccount: { title: 'catalog.expenseAccount', items: (md) => expenseAccountItems(md) },
  partner: { title: 'catalog.partner', items: (md, f) => partnerItems(md, f.refFilter?.kind) },
  item: { title: 'catalog.item', items: (md) => itemItems(md) },
  project: { title: 'catalog.project', items: (md) => projectItems(md) },
};

function taxCodeEffectiveOn(c: { effectiveFrom?: string | null; effectiveTo?: string | null }, day: string) {
  return (!c.effectiveFrom || day >= c.effectiveFrom.slice(0, 10)) && (!c.effectiveTo || day <= c.effectiveTo.slice(0, 10));
}

/** 引用字段的下拉选项(按 refFilter 过滤,如只列客户) */
export function refOptions(md: Masterdata | undefined, f: FieldMeta, docDate?: string) {
  if (!md) return [];
  const label = (x: { code?: string } & { nameZh: string; nameEn: string }) => `${x.code ? `${x.code} ` : ''}${pickName(x)}`;
  switch (f.ref) {
    case 'partner': return md.partners.filter((p) => !f.refFilter?.kind || p.kinds.includes(f.refFilter.kind)).map((p) => ({ value: p.id, label: label(p) }));
    case 'item': return md.items.map((i) => ({ value: i.id, label: `${label(i)}${i.spec ? ` / ${i.spec}` : ''}` }));
    case 'project': return md.projects.map((p) => ({ value: p.id, label: label(p) }));
    case 'warehouse': return md.warehouses.map((w) => ({ value: w.id, label: label(w) }));
    case 'laborTeam': return md.laborTeams.map((x) => ({ value: x.id, label: label(x) }));
    case 'equipment': return md.equipments.map((x) => ({ value: x.id, label: `${label(x)}${x.model ? ` / ${x.model}` : ''}` }));
    case 'store': return md.stores.map((x) => ({ value: x.id, label: label(x) }));
    case 'paymentChannel': return md.paymentChannels.map((x) => ({ value: x.id, label: label(x) }));
    case 'member': return md.members.map((x) => ({ value: x.id, label: `${label(x)}${x.phone ? ` · ${x.phone}` : ''} · ${x.currency} ${Number(x.balance).toFixed(2)}` }));
    case 'roomType': return md.roomTypes.map((x) => ({ value: x.id, label: `${pickName(md.stores.find((s) => s.id === x.storeId))} · ${label(x)}` }));
    case 'dormRoom': return md.dormRooms.map((x) => ({ value: x.id, label: `${x.building} ${x.roomNo} · ${x.beds}` }));
    case 'contractType': return md.contractTypes.map((x) => ({ value: x.code, label: pickName(x) }));
    case 'contractTemplate': return md.contractTemplates.map((x) => ({ value: x.id, label: `${pickName(x)} ${x.version}` }));
    case 'vehicle': return md.vehicles.map((x) => ({ value: x.id, label: `${vehicleLabel(x)}${x.capacity ? ` · ${Number(x.capacity)}t` : ''}` }));
    // 税码按单据日期过滤生效期(不传日期 = 当天);服务端保存 / 提交时仍会校验
    case 'taxCode': return md.taxCodes.filter((c) => (!f.refFilter?.kind || c.kind === f.refFilter.kind) && taxCodeEffectiveOn(c, docDate ?? dayjs().format('YYYY-MM-DD'))).map((c) => ({ value: c.code, label: `${c.code} ${pickName(c)}` }));
    case 'bankAccount': return md.bankAccounts.filter((b) => b.kind === 'bank').map((b) => ({ value: b.id, label: `${label(b)} · ${b.currency}${b.accountNo ? ` · ${b.accountNo}` : ''}` }));
    case 'position': return md.positions.map((p) => ({ value: p.id, label: `${pickName(p)} · ${pickName(md.orgs.find((o) => o.id === p.deptId))}` }));
    case 'dept': return md.orgs.filter((o) => o.type === 'dept').map((o) => ({ value: o.id, label: pickName(o) }));
    case 'company': return md.orgs.filter((o) => o.type === 'company').map((o) => ({ value: o.id, label: pickName(o) }));
    case 'user': return md.users.map((u) => ({ value: u.id, label: userLabel(u, md) }));
    case 'currency': return md.currencies.map((c) => ({ value: c.code, label: `${c.code}-${pickName(c)}` }));
    case 'expenseAccount': return md.expenseAccounts.filter((a) => a.isLeaf).map((a) => ({ value: a.code, label: `${a.code} ${pickName(a)}` }));
    // 部门费用预算明细:含上级科目(可按大类编预算)
    case 'budgetAccount': return md.expenseAccounts.map((a) => ({ value: a.code, label: `${a.code} ${pickName(a)}` }));
    default: return [];
  }
}

/**
 * 单据部门下拉:本人部门(主部门在前、兼职部门标「(兼职)」)排最前,其余部门随后。
 * 无兼职部门时保持原顺序;服务端仍会校验所选部门是否允许
 */
export function deptSelectOptions(md: Masterdata | undefined, ownDeptIds: string[] | undefined) {
  const all = (md?.orgs ?? []).filter((o) => o.type === 'dept').map((o) => ({ value: o.id, label: pickName(o) }));
  if (!ownDeptIds || ownDeptIds.length < 2) return all;
  const own = ownDeptIds.map((id, i) => {
    const o = all.find((x) => x.value === id);
    return o && { value: o.value, label: i === 0 ? o.label : `${o.label}${i18n.t('iam.partTimeTag')}` };
  }).filter((x): x is { value: string; label: string } => Boolean(x));
  return [...own, ...all.filter((o) => !ownDeptIds.includes(o.value))];
}

/** 当前值不在选项里(已停用的仓库、人员等)时补一个选项,显示名称而不是内部 id;仍不能新选 */
function withCurrent(options: { value: string; label: string }[], value: unknown) {
  if (!value || options.some((o) => o.value === value)) return options;
  return [...options, { value: String(value), label: memoRefName(value) ?? String(value) }];
}

/** 只读显示 */
export function FieldText({ f, value, md, refDoc }: { f: FieldMeta; value: unknown; md?: Masterdata; refDoc?: { docNo: string } }) {
  if (value === null || value === undefined || value === '') return null;
  if (f.ref?.startsWith('doc:')) return <span>{refDoc?.docNo ?? String(value)}</span>;
  if (f.ref === 'userBankCard') return <BankCardText id={String(value)} />;
  if (f.ref) return <span>{refLabel(md, f.ref, value)}</span>;
  if (f.type === 'boolean') return <span>{value ? i18n.t('common.yes') : i18n.t('common.no')}</span>;
  if (f.type === 'datetime') return <span>{dayjs(String(value)).isValid() ? dayjs(String(value)).format('YYYY-MM-DD HH:mm') : String(value)}</span>;
  if (f.type === 'money') return <span>{money(value)}</span>;
  if (f.type === 'number') return <span>{Number(value).toLocaleString('en-US', { maximumFractionDigits: f.precision ?? 4 })}</span>;
  if (f.type === 'select') {
    const opt = f.options?.find((o) => o.value === value);
    return <span>{opt ? pickName({ nameZh: opt.labelZh, nameEn: opt.labelEn }) : String(value)}</span>;
  }
  return <span>{String(value)}</span>;
}

/** 可编辑控件;value/onChange 由 Form.Item 或调用方注入 */
export function FieldInput({ f, md, value, onChange, disabled, size, status, placeholder, ownDeptIds }: {
  f: FieldMeta; md?: Masterdata; ownDeptIds?: string[]; value?: unknown; onChange?: (v: unknown) => void; disabled?: boolean; size?: 'small' | 'middle'; status?: 'error'; placeholder?: string;
}) {
  // 岗位按同表单里的部门字段过滤(refFilter.deptField,如入职部门 → 只列该部门岗位)
  const form = Form.useFormInstance();
  const deptField = f.ref === 'position' ? f.refFilter?.deptField : undefined;
  const deptValue = Form.useWatch(deptField ? [deptField] : ['__noDeptFilter__'], form) as string | undefined;
  // 收款银行卡按同表单里的人(refFilter.userField,如借款人 ownerId)列卡,并按单据币种预选默认卡
  const userField = f.ref === 'userBankCard' ? f.refFilter?.userField : undefined;
  const userValue = Form.useWatch(userField ? [userField] : ['__noUserFilter__'], form) as string | undefined;
  const currencyValue = Form.useWatch(userField ? ['currency'] : ['__noCurrency__'], form) as string | undefined;
  // 税码按同表单的单据日期 / 开票日期过滤生效期
  const taxDay = f.ref === 'taxCode';
  const docDateV = Form.useWatch(taxDay ? ['docDate'] : ['__noDocDate__'], form) as string | undefined;
  const invoiceDateV = Form.useWatch(taxDay ? ['invoiceDate'] : ['__noInvoiceDate__'], form) as string | undefined;
  const taxDate = taxDay ? (invoiceDateV || docDateV) : undefined;
  const taxDayStr = taxDate && dayjs(taxDate).isValid() ? dayjs(taxDate).format('YYYY-MM-DD') : undefined;
  // 合同范本按同表单里的合同类型过滤(refFilter.typeField,只列该类型的现行范本)
  const typeField = f.ref === 'contractTemplate' ? f.refFilter?.typeField : undefined;
  const typeValue = Form.useWatch(typeField ? [typeField] : ['__noTypeFilter__'], form) as string | undefined;
  const { me } = useAuth();
  // 只在需要禁用时传 true;传 false 会覆盖表单整体的只读状态
  const { t } = useTranslation();
  const common = { disabled: disabled || f.readonly ? true : undefined, size, status, className: 'w-full' };
  // 输入框为空时的灰色提示:调用方传入的优先,其次字段定义的提示语
  const hint = placeholder ?? (f.readonly ? undefined : pickName({ nameZh: f.hintZh ?? '', nameEn: f.hintEn ?? f.hintZh ?? '' }) || undefined);
  switch (f.type) {
    case 'ref':
      if (f.ref === 'userBankCard') {
        // 选卡后把户名 / 开户行 / 账号快照字段同步显示(保存时服务端按卡重新抄一遍,以服务端为准)
        const pick = (v: string | null, card?: { accountName: string; bankName: string; bankCode: string | null; accountNo: string }) => {
          onChange?.(v);
          form.setFieldsValue({
            payeeName: card?.accountName ?? null,
            payeeBank: card ? [card.bankName, card.bankCode].filter(Boolean).join(' / ') : null,
            payeeAccount: card?.accountNo ?? null,
          });
        };
        return <BankCardSelect userId={userValue} currency={currencyValue} value={(value as string) ?? null} onChange={pick} disabled={common.disabled} size={size} status={status} />;
      }
      if (f.ref === 'contractType') {
        // 按当前公司开通的模块过滤(通用类型永远显示),按 收入 / 支出 / 无金额 分组;
        // 选定类型后带出「是否涉及金额」与收支方向的默认值,所选范本不属于新类型时清空
        const types = (md?.contractTypes ?? []).filter((x) => !x.module || !me?.modules || me.modules.includes(x.module) || x.code === value);
        const groups = (['income', 'expense', 'none'] as const).map((c) => ({
          label: t(`contract.cat_${c}`),
          options: types.filter((x) => x.category === c).map((x) => ({ value: x.code, label: pickName(x) })),
        })).filter((g) => g.options.length);
        const pickType = (v: string | null) => {
          onChange?.(v);
          const ty = md?.contractTypes.find((x) => x.code === v);
          if (!ty) return;
          form.setFieldsValue({
            // 栏目组决定下面弹出哪些专属栏目(合同要素);服务端保存时按类型再写一遍
            contractProfile: ty.profile,
            hasAmount: ty.hasAmount,
            ...(ty.category === 'income' || ty.category === 'expense' ? { incomeExpense: ty.category } : {}),
          });
          const tpl = form.getFieldValue('templateId') as string | undefined;
          if (tpl && md?.contractTemplates.find((x) => x.id === tpl)?.contractTypeCode !== v) form.setFieldsValue({ templateId: null });
        };
        return <Select {...common} showSearch optionFilterProp="label" placeholder={t('contract.pickType')} value={value ?? undefined} onChange={(v) => pickType((v as string) ?? null)} options={groups} />;
      }
      if (f.ref === 'contractTemplate') {
        // 只列所选类型的现行范本;选中后旁边给下载按钮
        const list = (md?.contractTemplates ?? []).filter((x) => !typeField || x.contractTypeCode === typeValue);
        const cur = md?.contractTemplates.find((x) => x.id === value);
        return (
          <div className="flex gap-2 w-full">
            <Select
              {...common} showSearch allowClear optionFilterProp="label" value={value ?? undefined} onChange={(v) => onChange?.(v ?? null)}
              placeholder={typeValue ? (list.length ? t('contract.pickTemplate') : t('contract.noTemplate')) : t('contract.pickTypeFirst')}
              options={withCurrent(list.map((x) => ({ value: x.id, label: `${pickName(x)} ${x.version}` })), value)}
            />
            {cur?.file && (
              <Tooltip title={cur.file.fileName}>
                <Button size={size} icon={<DownloadOutlined />} onClick={() => void download(`/attachments/${cur.file!.id}/download`, cur.file!.fileName)}>{t('contract.downloadTemplate')}</Button>
              </Tooltip>
            )}
          </div>
        );
      }
      if (f.ref && CATALOG_REFS[f.ref]) {
        const c = CATALOG_REFS[f.ref];
        return (
          <CatalogPicker
            items={c.items(md, f)} title={i18n.t(c.title)} value={(value as string) ?? null} onChange={(v) => onChange?.(v)}
            size={size} status={status} disabled={common.disabled}
          />
        );
      }
      return <Select {...common} showSearch allowClear={!f.required} optionFilterProp="label" placeholder={placeholder} value={value ?? undefined} onChange={(v) => onChange?.(v ?? null)} options={withCurrent(f.ref === 'dept' && ownDeptIds ? deptSelectOptions(md, ownDeptIds) : refOptions(md, f, taxDayStr).filter((o) => !deptField || !deptValue || md?.positions.find((p) => p.id === o.value)?.deptId === deptValue), value)} />;
    case 'select':
      return <Select {...common} allowClear={!f.required} value={value ?? undefined} onChange={(v) => onChange?.(v ?? null)} options={f.options?.map((o) => ({ value: o.value, label: pickName({ nameZh: o.labelZh, nameEn: o.labelEn }) }))} />;
    case 'boolean':
      return <Switch disabled={common.disabled} checked={Boolean(value)} onChange={(v) => onChange?.(v)} checkedChildren={t('common.yes')} unCheckedChildren={t('common.no')} />;
    case 'date':
      return <DatePicker {...common} value={value ? dayjs(String(value)) : null} onChange={(d) => onChange?.(d ? d.format('YYYY-MM-DD') : null)} />;
    case 'datetime':
      // 精确到分钟(半小时一档);只选日期时用字段的默认时刻(如开始 09:00、结束 18:00);提交带时区的 ISO 时间
      return (
        <DatePicker
          {...common} format="YYYY-MM-DD HH:mm" needConfirm={false}
          showTime={{ format: 'HH:mm', minuteStep: 30, defaultOpenValue: dayjs(f.defaultTime ?? '09:00', 'HH:mm') }}
          value={value ? dayjs(String(value)) : null} onChange={(d) => onChange?.(d ? d.second(0).format() : null)}
        />
      );
    case 'number':
    case 'money':
      return (
        <InputNumber
          {...common} min={0} precision={f.type === 'money' ? 2 : f.precision}
          // 金额显示千分位
          formatter={f.type === 'money' ? (v) => (v === undefined || v === null ? '' : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',')) : undefined}
          parser={f.type === 'money' ? (v) => (v ?? '').replace(/,/g, '') as unknown as number : undefined}
          value={value === null || value === undefined || value === '' ? null : Number(value)} onChange={(v) => onChange?.(v)}
        />
      );
    case 'textarea':
      return <Input.TextArea {...common} placeholder={hint} autoSize={{ minRows: 2, maxRows: 8 }} maxLength={1000} value={(value as string) ?? ''} onChange={(e) => onChange?.(e.target.value)} />;
    default:
      return <Input {...common} placeholder={hint} maxLength={200} value={(value as string) ?? ''} onChange={(e) => onChange?.(e.target.value)} />;
  }
}
