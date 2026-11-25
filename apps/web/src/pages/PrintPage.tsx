// 通用单据打印页:A4 纵向,不套主框架;数据加载完成后自动调起浏览器打印
// 版式:抬头 → 表头字段(按分组,4 列) → 明细表 + 合计 → 金额大写 → 审批记录 → 审批意见(含签名图)→ 办理记录 → 签字栏
import { CloseOutlined, PrinterOutlined } from '@ant-design/icons';
import { Alert, Button, Spin } from 'antd';
import { Fragment, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { api, fetchBlobUrl } from '../api/client';
import { useTheme } from '../theme/ThemeProvider';
import type { Milestone } from '../components/wf';
import { dateTime, money, Named, pickName } from '../utils/format';
import { Masterdata, RefName, refLabel, rememberRefNames, useMasterdata } from '../utils/masterdata';
import { toChineseAmount } from '../utils/rmb';
import { useApi } from '../utils/useApi';

interface FieldMeta {
  key: string; labelZh: string; labelEn: string; section?: string;
  type: 'text' | 'textarea' | 'number' | 'money' | 'date' | 'select' | 'ref';
  ref?: string; options?: { value: string; labelZh: string; labelEn: string }[]; precision?: number;
}
interface Meta extends Named {
  linesWhen?: { field: string; in: string[] } | null;
  attachmentTypes?: { key: string; labelZh: string; labelEn: string }[];
  sections: { key: string; titleZh: string; titleEn: string }[];
  fields: FieldMeta[]; lineColumns: FieldMeta[]; amountFromHeader: boolean;
  stages?: { fields?: FieldMeta[] }[];
}
type Doc = Record<string, unknown> & {
  docNo: string; docDate: string; status: string; currency: string; totalAmount: string | number | null;
  lines?: Record<string, unknown>[]; refDocs?: Record<string, { docType: string; id: string; docNo: string }>;
  milestones?: Milestone[];
};
interface PrintTpl {
  title: string | null; orientation: 'portrait' | 'landscape'; showApprovals: boolean; showAmountInWords: boolean;
  hiddenFields: string[]; hiddenColumns: string[]; signatures: string[]; headerNote: string | null; footerNote: string | null;
}
interface History {
  tasks: { id: string; stepNameZh: string; stepNameEn: string; status: string; comment: string | null; actedAt: string | null; assignee?: Named & { id?: string } }[];
}

const DASH = '—';
const label = (f: FieldMeta) => pickName({ nameZh: f.labelZh, nameEn: f.labelEn });

/** 按字段类型把值转成打印文本;被字段权限隐藏的值(null)显示「—」 */
function formatValue(f: FieldMeta, v: unknown, md: Masterdata, refDocs?: Doc['refDocs']): string {
  if (v === null || v === undefined || v === '') return DASH;
  switch (f.type) {
    case 'ref':
      if (f.ref?.startsWith('doc:')) return refDocs?.[f.key]?.docNo ?? String(v);
      return refLabel(md, f.ref, v) || DASH;
    case 'select': {
      const o = f.options?.find((x) => String(x.value) === String(v));
      return o ? pickName({ nameZh: o.labelZh, nameEn: o.labelEn }) : String(v);
    }
    case 'money': return money(v, f.precision ?? 2);
    case 'number': {
      const d = f.precision;
      return Number(v).toLocaleString('en-US', d === undefined ? { maximumFractionDigits: 6 } : { minimumFractionDigits: d, maximumFractionDigits: d });
    }
    case 'date': return String(v).slice(0, 10);
    default: return String(v);
  }
}

/** 把字段排成 4 列(标签+值 ×2);textarea 独占一行 */
function packRows(fields: FieldMeta[]): FieldMeta[][] {
  const rows: FieldMeta[][] = [];
  let cur: FieldMeta[] = [];
  const flush = () => { if (cur.length) rows.push(cur); cur = []; };
  for (const f of fields) {
    if (f.type === 'textarea') { flush(); rows.push([f]); continue; }
    cur.push(f);
    if (cur.length === 2) flush();
  }
  flush();
  return rows;
}

const PRINT_CSS = `
@page { size: A4; margin: 12mm; }
.print-screen { background: #f0f0f0; min-height: 100vh; }
.print-paper { width: 186mm; margin: 0 auto; padding: 12mm; box-sizing: content-box; background: #fff; color: #000; font-size: 12px; line-height: 1.5; }
.print-paper table { width: 100%; border-collapse: collapse; }
.print-paper th, .print-paper td { border: 1px solid #333; padding: 3px 6px; vertical-align: top; word-break: break-all; }
.print-paper th { background: #f5f5f5; font-weight: 600; }
.print-paper tr { page-break-inside: avoid; }
.print-label { width: 15%; background: #f5f5f5; font-weight: 600; white-space: nowrap; }
.print-h { font-weight: 700; margin: 12px 0 4px; font-size: 13px; }
.print-sign-img { height: 80px; max-width: 100%; object-fit: contain; display: block; }
@media print {
  .print-hide { display: none !important; }
  .print-screen { background: #fff; }
  .print-paper { width: auto; margin: 0; padding: 0; }
  /* 黑白打印:签名图转灰度并加对比度,保证清晰 */
  .print-sign-img { filter: grayscale(1) contrast(1.4); }
}
`;

/** 取一批用户的个人签名图(各取最新一张);返回 userId → 预览地址,loading 表示还没取完 */
function useSignatures(userIds: string[]) {
  const key = userIds.join(',');
  const [loaded, setLoaded] = useState<{ key: string; map: Record<string, string> }>();
  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    (async () => {
      const map: Record<string, string> = {};
      await Promise.all(userIds.map(async (uid) => {
        try {
          const list = await api<{ id: string; createdAt: string }[]>('/attachments', { query: { docType: 'user_signature', docId: uid } });
          const latest = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
          if (latest) { const u = await fetchBlobUrl(`/attachments/${latest.id}/download`); urls.push(u); map[uid] = u; }
        } catch { /* 取不到签名就显示姓名 */ }
      }));
      if (alive) setLoaded({ key, map });
    })();
    return () => { alive = false; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { map: loaded?.key === key ? loaded.map : {}, loading: loaded?.key !== key };
}

export default function PrintPage() {
  const { t } = useTranslation();
  const { docType = '', id = '' } = useParams();
  const navigate = useNavigate();
  const { companyName } = useTheme();
  const md = useMasterdata();
  const meta = useApi(() => api<Meta>(`/biz/${docType}/meta`), [docType]);
  const doc = useApi(() => api<Doc & { refNames?: Record<string, RefName> }>(`/biz/${docType}/${id}`).then((r) => { rememberRefNames(r.refNames); return r; }), [docType, id]);
  // 打印模板(系统管理 → 打印模板);取不到时按默认版式
  const tplApi = useApi(() => api<PrintTpl>(`/print-templates/${docType}`).catch(() => null), [docType]);
  // 审批记录取不到(如未走流程)时按空处理,不影响打印
  const history = useApi(() => api<History | null>(`/workflow/history/${docType}/${id}`).catch(() => null), [docType, id]);
  // 附件清单:打印时列出文件名(明细附件在明细下方,其余按分类列在审批记录前)
  const files = useApi(() => api<{ fileName: string; category?: string | null }[]>('/attachments', { query: { docType: docType!, docId: id! } }).catch(() => []), [docType, id]);

  // 审批意见处的签名图:处理人有签名就显示图,没有显示姓名
  const sigUserIds = [...new Set((history.data?.tasks ?? []).map((k) => k.assignee?.id).filter((x): x is string => !!x))].sort();
  const sigs = useSignatures(history.loading ? [] : sigUserIds);
  const ready = !!(md && meta.data && doc.data) && !history.loading && !tplApi.loading && !sigs.loading && !files.loading;
  const printed = useRef(false);
  // 数据加载完成后稍等一下让页面渲染完,再自动调起打印
  useEffect(() => {
    if (!ready || printed.current) return;
    printed.current = true;
    const timer = setTimeout(() => window.print(), 300);
    return () => { clearTimeout(timer); printed.current = false; };
  }, [ready]);

  const close = () => {
    window.close();
    // 不是脚本打开的窗口无法关闭,回到单据页
    if (!window.opener) navigate(`/biz/${docType}/${id}`);
  };

  const error = meta.error ?? doc.error;
  if (error) return <Alert type="error" showIcon className="m-6" title={error.message} />;
  if (!ready || !meta.data || !doc.data || !md) return <div className="p-10 text-center"><Spin /></div>;

  const tpl = tplApi.data;
  const hiddenF = new Set(tpl?.hiddenFields ?? []);
  const m = { ...meta.data, fields: meta.data.fields.filter((f) => !hiddenF.has(f.key)), lineColumns: meta.data.lineColumns.filter((c) => !(tpl?.hiddenColumns ?? []).includes(c.key)) };
  const d = doc.data;
  const lines = d.lines ?? [];
  // 自定义明细列(合同清单等)
  const extraCols = (Array.isArray(d.extraColumns) ? d.extraColumns : []) as { key: string; label: string }[];
  const allFiles = files.data ?? [];
  const fileNames = (cat: string | null) => allFiles.filter((f) => (f.category ?? null) === cat).map((f) => f.fileName).join('、');
  const typeLabel = (k: string) => { const x = (m.attachmentTypes ?? []).find((a) => a.key === k); return x ? pickName({ nameZh: x.labelZh, nameEn: x.labelEn }) : k; };
  const attachGroups: [string, string][] = [
    ...[...new Set(allFiles.map((f) => f.category ?? null))].filter((c): c is string => !!c && (c !== 'lines_detail' || !m.lineColumns.length)).map((c) => [typeLabel(c), fileNames(c)] as [string, string]),
    ...(fileNames(null) ? [[t('p2.otherAttach'), fileNames(null)] as [string, string]] : []),
  ];
  const tasks = tpl?.showApprovals === false ? [] : history.data?.tasks ?? [];
  // 办理记录:里程碑里除「提交」以外的事件;data 的键显示名取各办理阶段的字段定义
  const handleRecords = (d.milestones ?? []).filter((m) => m.event !== 'submitted');
  const dataLabels = Object.fromEntries((meta.data.stages ?? []).flatMap((x) => (x.fields ?? []).map((f) => [f.key, label(f)])));
  const landscape = tpl?.orientation === 'landscape';
  const signatures = tpl?.signatures?.length ? tpl.signatures : [t('print.maker'), t('print.reviewer'), t('print.sigApprove'), t('print.date')];

  // 内置表头字段放在「基本信息」最前面
  const builtin: FieldMeta[] = [
    { key: 'deptId', labelZh: t('biz.dept'), labelEn: t('biz.dept'), type: 'ref', ref: 'dept' },
    { key: 'ownerId', labelZh: t('biz.owner'), labelEn: t('biz.owner'), type: 'ref', ref: 'user' },
    { key: 'currency', labelZh: t('biz.currency'), labelEn: t('biz.currency'), type: 'ref', ref: 'currency' },
    { key: 'rate', labelZh: t('biz.rate'), labelEn: t('biz.rate'), type: 'number', precision: 6 },
    { key: 'totalAmount', labelZh: t('biz.totalAmount'), labelEn: t('biz.totalAmount'), type: 'money' },
    { key: 'baseAmount', labelZh: t('biz.baseAmount'), labelEn: t('biz.baseAmount'), type: 'money' },
    { key: 'remark', labelZh: t('biz.remark'), labelEn: t('biz.remark'), type: 'textarea' },
  ];
  const firstSection = m.sections.find((s) => s.key === 'basic')?.key ?? m.sections[0]?.key ?? 'basic';
  const sections = (m.sections.length ? m.sections : [{ key: 'basic', titleZh: t('doc.basicInfo'), titleEn: t('doc.basicInfo') }]).map((s) => ({
    ...s,
    fields: [
      ...(s.key === firstSection ? builtin.filter((f) => f.key !== 'remark' && !hiddenF.has(f.key)) : []),
      ...m.fields.filter((f) => (f.section ?? 'basic') === s.key),
      ...(s.key === firstSection ? builtin.filter((f) => f.key === 'remark' && !hiddenF.has(f.key)) : []),
    ],
  }));

  // 明细合计:金额列求和
  const sums = Object.fromEntries(m.lineColumns.filter((c) => c.type === 'money').map((c) => [c.key, lines.reduce((a, l) => a + Number(l[c.key] ?? 0), 0)]));
  const total = d.totalAmount === null || d.totalAmount === undefined ? null : Number(d.totalAmount);

  return (
    <div className="print-screen">
      <style>{PRINT_CSS}</style>
      {landscape && <style>{'@page { size: A4 landscape; margin: 12mm; } .print-paper { width: 273mm; }'}</style>}
      <div className="print-hide flex items-center gap-2 px-4 py-2 bg-white" style={{ position: 'sticky', top: 0, zIndex: 10, borderBottom: '1px solid #f0f0f0' }}>
        <Button type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>{t('print.print')}</Button>
        <Button icon={<CloseOutlined />} onClick={close}>{t('common.close')}</Button>
      </div>

      <div className="print-paper">
        {/* 抬头:公司名居中,编号/日期/状态在右上 */}
        <div style={{ position: 'relative', minHeight: 64, textAlign: 'center' }}>
          <div style={{ fontSize: 22, fontWeight: 700 }}>{companyName}</div>
          <div style={{ fontSize: 16, fontWeight: 600, marginTop: 4 }}>{tpl?.title || pickName(m)}</div>
          {tpl?.headerNote && <div style={{ fontSize: 12, marginTop: 2 }}>{tpl.headerNote}</div>}
          <div style={{ position: 'absolute', right: 0, top: 0, textAlign: 'left', fontSize: 12 }}>
            <div>{t('biz.docNo')}:{d.docNo}</div>
            <div>{t('biz.docDate')}:{String(d.docDate ?? '').slice(0, 10)}</div>
            <div>{t('biz.status')}:{t(`doc.status.${d.status}`)}</div>
          </div>
        </div>

        {sections.map((s) => (
          <div key={s.key}>
            <div className="print-h">{pickName({ nameZh: s.titleZh, nameEn: s.titleEn })}</div>
            <table>
              <tbody>
                {packRows(s.fields).map((row) => (
                  <tr key={row[0].key}>
                    {row.map((f) => (
                      <Fragment key={f.key}>
                        <td className="print-label">{label(f)}</td>
                        <td colSpan={f.type === 'textarea' ? 3 : 1} style={{ width: '35%' }}>{formatValue(f, d[f.key], md, d.refDocs)}</td>
                      </Fragment>
                    ))}
                    {/* 最后一行只有一个字段(非独占行)时补空格保持 4 列 */}
                    {row.length === 1 && row[0].type !== 'textarea' && <><td className="print-label" /><td /></>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

        {m.lineColumns.length > 0 && (lines.length > 0 || !m.linesWhen) && (
          <>
            <div className="print-h">{t('biz.lines')}</div>
            <table>
              <thead>
                <tr>
                  <th style={{ width: 32 }}>{t('common.seq')}</th>
                  {m.lineColumns.map((c) => <th key={c.key}>{label(c)}</th>)}
                  {extraCols.map((x) => <th key={x.key}>{x.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td style={{ textAlign: 'center' }}>{i + 1}</td>
                    {m.lineColumns.map((c) => (
                      <td key={c.key} style={{ textAlign: c.type === 'money' || c.type === 'number' ? 'right' : undefined }}>{formatValue(c, l[c.key], md)}</td>
                    ))}
                    {extraCols.map((x) => <td key={x.key}>{String((l.extra as Record<string, string> | undefined)?.[x.key] ?? '')}</td>)}
                  </tr>
                ))}
                <tr style={{ fontWeight: 600 }}>
                  <td style={{ textAlign: 'center' }}>{t('common.total')}</td>
                  {m.lineColumns.map((c) => (
                    <td key={c.key} style={{ textAlign: 'right' }}>{c.key in sums ? money(sums[c.key], c.precision ?? 2) : ''}</td>
                  ))}
                  {extraCols.map((x) => <td key={x.key} />)}
                </tr>
              </tbody>
            </table>
            {fileNames('lines_detail') && <div style={{ marginTop: 4 }}>{t('dp.linesDetail')}:{fileNames('lines_detail')}</div>}
          </>
        )}

        {tpl?.showAmountInWords !== false && !hiddenF.has('totalAmount') && total !== null && Number.isFinite(total) && (
          <div style={{ marginTop: 8, fontWeight: 600 }}>
            {t('print.amountCn')}{d.currency} {toChineseAmount(total)}
          </div>
        )}

        {attachGroups.length > 0 && (
          <>
            <div className="print-h">{t('p2.tabAttach')}</div>
            <table>
              <tbody>
                {attachGroups.map(([label, names]) => (
                  <tr key={label}><td style={{ width: '18%' }}>{label}</td><td>{names}</td></tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {tasks.length > 0 && (
          <>
            <div className="print-h">{t('print.approvals')}</div>
            <table>
              <thead>
                <tr>
                  <th style={{ width: '18%' }}>{t('print.step')}</th>
                  <th style={{ width: '14%' }}>{t('print.approver')}</th>
                  <th style={{ width: '12%' }}>{t('print.result')}</th>
                  <th>{t('common.comment')}</th>
                  <th style={{ width: '22%' }}>{t('common.time')}</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((k) => (
                  <tr key={k.id}>
                    <td>{pickName({ nameZh: k.stepNameZh, nameEn: k.stepNameEn })}</td>
                    <td>{pickName(k.assignee)}</td>
                    <td>{t(`print.st.${k.status}`, { defaultValue: k.status })}</td>
                    <td>{k.comment || ''}</td>
                    <td>{dateTime(k.actedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {tasks.length > 0 && (
          <>
            <div className="print-h">{t('p2.printOpinions')}</div>
            <table>
              <thead>
                <tr>
                  <th style={{ width: '18%' }}>{t('p2.printNode')}</th>
                  <th style={{ width: '16%' }}>{t('p2.printPerson')}</th>
                  <th>{t('common.comment')}</th>
                  <th style={{ width: '22%' }}>{t('common.time')}</th>
                  <th style={{ width: '20%' }}>{t('p2.printSign')}</th>
                </tr>
              </thead>
              <tbody>
                {tasks.filter((k) => k.actedAt).map((k) => {
                  const sig = k.assignee?.id ? sigs.map[k.assignee.id] : undefined;
                  return (
                    <tr key={k.id}>
                      <td>{pickName({ nameZh: k.stepNameZh, nameEn: k.stepNameEn })}</td>
                      <td>{pickName(k.assignee)}</td>
                      <td>{k.comment || ''}</td>
                      <td>{dateTime(k.actedAt)}</td>
                      <td>{sig ? <img className="print-sign-img" src={sig} alt={pickName(k.assignee)} /> : pickName(k.assignee)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}

        {handleRecords.length > 0 && (
          <>
            <div className="print-h">{t('p2.printHandle')}</div>
            <table>
              <thead>
                <tr>
                  <th style={{ width: '16%' }}>{t('p2.printEvent')}</th>
                  <th style={{ width: '16%' }}>{t('p2.printPerson')}</th>
                  <th style={{ width: '22%' }}>{t('common.time')}</th>
                  <th>{t('p2.printDetail')}</th>
                </tr>
              </thead>
              <tbody>
                {handleRecords.map((m, i) => (
                  <tr key={i}>
                    <td>{t(`p2.ms.${m.event}`, { defaultValue: m.event })}</td>
                    <td>{pickName(md.users.find((u) => u.id === m.userId))}</td>
                    <td>{dateTime(m.at)}</td>
                    <td>
                      {m.amount !== null && m.amount !== undefined && m.amount !== '' && <div>{t('common.amount')}:{money(m.amount)} {m.currency ?? ''}</div>}
                      {Object.entries(m.data ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => (
                        <div key={k}>{dataLabels[k] ?? k}:{typeof v === 'object' ? JSON.stringify(v) : String(v)}</div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {/* 签字栏:留空线手写 */}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 36, gap: 16 }}>
          {signatures.map((x) => (
            <div key={x} style={{ flex: 1, whiteSpace: 'nowrap' }}>{x}:<span style={{ display: 'inline-block', width: '65%', borderBottom: '1px solid #333' }}>&nbsp;</span></div>
          ))}
        </div>
        {tpl?.footerNote && <div style={{ marginTop: 16, fontSize: 11, whiteSpace: 'pre-wrap' }}>{tpl.footerNote}</div>}
      </div>
    </div>
  );
}
