// 文件对比(单据附件页签):选两份附件比对 → 对比记录列表 → 差异抽屉 / 下载报告
// 另导出 SignedCompareNotice:经办 / 备案面板里提示最近一次「签署版 vs 正文」的比对结论
import { DiffOutlined, DownloadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Drawer, Empty, Modal, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, download } from '../api/client';
import { dateTime } from '../utils/format';
import { useApi } from '../utils/useApi';

type CompareKind = 'signed_vs_body' | 'body_vs_template' | 'manual';
type DiffKind = 'critical' | 'wording' | 'missing' | 'added';
interface CompareDiff { kind: DiffKind; anchor: string; a: string; b: string; ctxA?: string; ctxB?: string }
interface CompareFile { id: string; fileName: string; category: string | null }
export interface CompareRecord {
  id: string; kind: CompareKind; status: 'done' | 'failed' | 'unavailable'; similarity: string | null;
  stats: { critical: number; wording: number; missing: number; added: number; total: number } | null;
  diffs: CompareDiff[] | null; reportAttachmentId: string | null; error: string | null; createdAt: string;
  a: CompareFile | null; b: CompareFile | null;
}
interface AttRow { id: string; fileName: string; category?: string | null; createdAt: string }

const DIFF_COLOR: Record<DiffKind, string> = { critical: 'red', missing: 'volcano', wording: 'gold', added: 'blue' };
const DIFF_RANK: Record<DiffKind, number> = { critical: 0, missing: 1, wording: 2, added: 3 };

/** 相似度:0–1 的小数显示成百分比,其余原样 */
const simText = (s: string | null) => {
  if (s === null || s === '') return '';
  const n = Number(s);
  return Number.isFinite(n) && n <= 1 ? `${(n * 100).toFixed(1)}%` : String(s);
};
/** 关键差异数 = 关键 + 缺失条款(与服务端提醒口径一致) */
const criticalCount = (r: CompareRecord) => Number(r.stats?.critical ?? 0) + Number(r.stats?.missing ?? 0);

/** 差异明细抽屉:关键差异在前;每条给类型、条款锚点、改动前后(a → b)与整句上下文 */
export function CompareDiffDrawer({ record, onClose }: { record: CompareRecord | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const diffs = [...(record?.diffs ?? [])].sort((x, y) => (DIFF_RANK[x.kind] ?? 9) - (DIFF_RANK[y.kind] ?? 9));
  return (
    <Drawer
      open={!!record} onClose={onClose} destroyOnHidden title={t('p5.cmp.diffTitle')}
      size={typeof window !== 'undefined' && window.innerWidth < 768 ? window.innerWidth : 720}
      extra={record?.reportAttachmentId && (
        <Button icon={<DownloadOutlined />} onClick={() => download(`/attachments/${record.reportAttachmentId}/download`, `compare-report-${record.id}.html`).catch((e) => message.error(e.message))}>
          {t('p5.cmp.report')}
        </Button>
      )}
    >
      {record && (
        <>
          <Space wrap className="mb-3">
            <Tag color="blue">{t(`p5.cmp.kind.${record.kind}`)}</Tag>
            <Typography.Text type="secondary">A:{record.a?.fileName ?? '—'}</Typography.Text>
            <Typography.Text type="secondary">B:{record.b?.fileName ?? '—'}</Typography.Text>
            {record.similarity && <span>{t('p5.cmp.similarity')}:<b>{simText(record.similarity)}</b></span>}
          </Space>
          {record.status !== 'done' && <Alert type={record.status === 'failed' ? 'error' : 'warning'} showIcon title={t(`p5.cmp.status.${record.status}`)} description={record.error} />}
          {record.status === 'done' && !diffs.length && <Empty description={t('p5.cmp.noDiff')} />}
          {diffs.map((d, i) => (
            <div key={i} className="mb-3 p-3" style={{ border: '1px solid var(--ant-color-border-secondary, #f0f0f0)', borderRadius: 'var(--erp-radius)' }}>
              <Space wrap className="mb-1">
                <Tag color={DIFF_COLOR[d.kind]} className="!m-0">{t(`p5.cmp.diffKind.${d.kind}`)}</Tag>
                {d.anchor && <Typography.Text strong>{d.anchor}</Typography.Text>}
              </Space>
              <div style={{ wordBreak: 'break-word' }}>
                <Typography.Text delete={!!d.b} type={d.a ? 'danger' : 'secondary'}>{d.a || t('p5.cmp.empty')}</Typography.Text>
                <span className="mx-2">→</span>
                <Typography.Text type={d.b ? 'success' : 'secondary'}>{d.b || t('p5.cmp.empty')}</Typography.Text>
              </div>
              {(d.ctxA || d.ctxB) && (
                <div className="mt-2" style={{ fontSize: 12 }}>
                  {d.ctxA && <div><Typography.Text type="secondary">A:</Typography.Text> {d.ctxA}</div>}
                  {d.ctxB && <div><Typography.Text type="secondary">B:</Typography.Text> {d.ctxB}</div>}
                </div>
              )}
            </div>
          ))}
        </>
      )}
    </Drawer>
  );
}

/** 附件页签顶部:文件对比按钮 + 对比记录 */
export function DocCompare({ docType, docId }: { docType: string; docId: string }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const status = useApi(() => api<{ configured: boolean; available: boolean }>('/doc-compare/status').catch(() => ({ configured: false, available: false })), []);
  const records = useApi(() => api<CompareRecord[]>('/doc-compare', { query: { docType, docId } }), [docType, docId]);
  const atts = useApi(() => api<AttRow[]>('/attachments', { query: { docType, docId } }), [docType, docId]);
  const [open, setOpen] = useState(false);
  const [aId, setAId] = useState<string>();
  const [bId, setBId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<CompareRecord | null>(null);

  const available = !!status.data?.available;
  const files = (atts.data ?? []).filter((x) => x.category !== 'compare_report');
  const catOf = (id?: string) => files.find((x) => x.id === id)?.category ?? null;

  // 打开时重新取一次附件列表(可能刚上传过),并预选 A=最新正文,B=最新签署版(没有则范本)
  const openModal = async () => {
    setOpen(true);
    try {
      const list = await api<AttRow[]>('/attachments', { query: { docType, docId } });
      atts.setData(list);
      const pick = (cat: string) => list.filter((x) => x.category === cat).sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0];
      setAId(pick('body')?.id);
      setBId((pick('signed') ?? pick('template'))?.id);
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e));
    }
  };
  const run = async () => {
    if (!aId || !bId) { message.warning(t('p5.cmp.pickTwo')); return; }
    if (aId === bId) { message.warning(t('p5.cmp.sameFile')); return; }
    // 正文 vs 签署版 / 范本有专门的类型,其余为手动
    const ca = catOf(aId);
    const cb = catOf(bId);
    const kind: CompareKind = ca === 'body' && cb === 'signed' ? 'signed_vs_body' : ca === 'body' && cb === 'template' ? 'body_vs_template' : 'manual';
    setBusy(true);
    try {
      const r = await api<CompareRecord>('/doc-compare', { body: { docType, docId, aId, bId, kind } });
      setOpen(false);
      await Promise.all([records.reload(), atts.reload()]);
      setDetail(r);
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const options = files.map((x) => ({ value: x.id, label: `${x.fileName}${x.category ? ` [${x.category}]` : ''} · ${dateTime(x.createdAt)}` }));

  return (
    <div className="mb-4 erp-no-print">
      <Space wrap className="mb-2">
        <Tooltip title={!available && !status.loading ? t('p5.cmp.unavailable') : undefined}>
          <Button
            icon={<DiffOutlined />} disabled={!available} loading={status.loading}
            onClick={() => void openModal()}
          >
            {t('p5.cmp.btn')}
          </Button>
        </Tooltip>
        {!available && !status.loading && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('p5.cmp.unavailable')}</Typography.Text>}
      </Space>
      <div className="mb-1" style={{ fontWeight: 600 }}>{t('p5.cmp.records')}</div>
      <Table<CompareRecord>
        size="small" rowKey="id" pagination={false} loading={records.loading} dataSource={records.data ?? []} scroll={{ x: 'max-content' }}
        locale={{ emptyText: <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('p5.cmp.noRecords')}</Typography.Text> }}
        columns={[
          { title: t('p5.cmp.type'), width: 130, render: (_, r) => t(`p5.cmp.kind.${r.kind}`) },
          { title: t('p5.cmp.files'), render: (_, r) => <div><div>A:{r.a?.fileName ?? '—'}</div><div>B:{r.b?.fileName ?? '—'}</div></div> },
          {
            title: t('p5.cmp.result'), width: 300, render: (_, r) => (r.status !== 'done'
              ? <Tooltip title={r.error}><Tag color={r.status === 'failed' ? 'red' : 'default'}>{t(`p5.cmp.status.${r.status}`)}</Tag><Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.error}</Typography.Text></Tooltip>
              : (
                <Space size={4} wrap>
                  <b>{simText(r.similarity)}</b>
                  <Tag color={Number(r.stats?.critical) > 0 ? 'red' : undefined} className="!m-0">{t('p5.cmp.diffKind.critical')} {r.stats?.critical ?? 0}</Tag>
                  <Tag className="!m-0">{t('p5.cmp.diffKind.wording')} {r.stats?.wording ?? 0}</Tag>
                  <Tag color={Number(r.stats?.missing) > 0 ? 'red' : undefined} className="!m-0">{t('p5.cmp.diffKind.missing')} {r.stats?.missing ?? 0}</Tag>
                  <Tag className="!m-0">{t('p5.cmp.diffKind.added')} {r.stats?.added ?? 0}</Tag>
                </Space>
              )),
          },
          { title: t('common.time'), width: 160, render: (_, r) => dateTime(r.createdAt) },
          {
            title: t('common.actions'), width: 190, render: (_, r) => (
              <Space size={0}>
                <Button type="link" size="small" disabled={r.status !== 'done'} onClick={() => setDetail(r)}>{t('p5.cmp.view')}</Button>
                <Button
                  type="link" size="small" icon={<DownloadOutlined />} disabled={!r.reportAttachmentId}
                  onClick={() => download(`/attachments/${r.reportAttachmentId}/download`, `compare-report-${r.id}.html`).catch((e) => message.error(e.message))}
                >
                  {t('p5.cmp.report')}
                </Button>
              </Space>
            ),
          },
        ]}
      />

      <Modal
        open={open} title={t('p5.cmp.btn')} onCancel={() => !busy && setOpen(false)} onOk={run} okText={t('p5.cmp.start')} confirmLoading={busy}
        okButtonProps={{ disabled: files.length < 2 }} cancelButtonProps={{ disabled: busy }} maskClosable={!busy} closable={!busy}
      >
        {files.length < 2 && <Alert className="mb-3" type="warning" showIcon title={t('p5.cmp.needTwo')} />}
        <div className="mb-1">A({t('p5.cmp.aHint')})</div>
        <Select className="w-full mb-3" showSearch optionFilterProp="label" value={aId} onChange={setAId} options={options} disabled={busy} loading={atts.loading} />
        <div className="mb-1">B({t('p5.cmp.bHint')})</div>
        <Select className="w-full" showSearch optionFilterProp="label" value={bId} onChange={setBId} options={options} disabled={busy} loading={atts.loading} />
        {busy && <Alert className="mt-3" type="info" showIcon title={t('p5.cmp.running')} />}
      </Modal>
      <CompareDiffDrawer record={detail} onClose={() => setDetail(null)} />
    </div>
  );
}

/** 经办 / 备案面板里的提醒:最近一条「签署版 vs 正文」的比对结论,点击看差异 */
export function SignedCompareNotice({ docType, docId }: { docType: string; docId: string }) {
  const { t } = useTranslation();
  const records = useApi(() => api<CompareRecord[]>('/doc-compare', { query: { docType, docId } }).catch(() => [] as CompareRecord[]), [docType, docId]);
  const [detail, setDetail] = useState<CompareRecord | null>(null);
  const last = (records.data ?? []).filter((r) => r.kind === 'signed_vs_body').sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0];
  if (!last) return null;
  const n = criticalCount(last);
  const type = last.status !== 'done' ? 'warning' : n > 0 ? 'error' : 'success';
  const text = last.status !== 'done'
    ? t('p5.cmp.noticeFailed', { reason: last.error ?? t(`p5.cmp.status.${last.status}`) })
    : n > 0 ? t('p5.cmp.noticeCritical', { n }) : t('p5.cmp.noticeSame');
  return (
    <>
      <Alert
        className="mb-3" type={type} showIcon title={<b>{text}</b>}
        description={last.status === 'done' ? (n > 0 ? t('p5.cmp.noticeCheck') : t('p5.cmp.noticeMeta', { sim: simText(last.similarity), time: dateTime(last.createdAt) })) : undefined}
        action={last.status === 'done' && <Button size="small" onClick={() => setDetail(last)}>{t('p5.cmp.view')}</Button>}
      />
      <CompareDiffDrawer record={detail} onClose={() => setDetail(null)} />
    </>
  );
}
