// 明细导入(工程量清单等):选国内 / 国外清单 → 下载模板或直接上传 Excel / CSV → 预览核对(章节小计、需确认的问题、认出的列)→ 替换或追加到明细
// 解析在服务端完成,数字由程序按列读取;格式不标准时服务端会请 AI 只做「认列」
import { DownloadOutlined, InboxOutlined } from '@ant-design/icons';
import { Alert, App, Button, Collapse, Input, Modal, Radio, Space, Table, Tag, Typography, Upload } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, download, upload } from '../../api/client';
import { money } from '../../utils/format';

export interface ExtraColumn { key: string; label: string }
interface ImportResult {
  mode: 'template' | 'auto' | 'ai';
  sheets: { name: string; headerRow: number; items: number }[];
  mapping: { sheet: string; column: string; header: string; key: string | null }[];
  lines: Record<string, unknown>[];
  extraColumns: ExtraColumn[];
  sections: { name: string; items: number; amount: number }[];
  total: number;
  skipped: number;
  issues: { sheet: string; row: number; kind: string; detail: string }[];
}

const STYLE_KEY = 'erp_boq_style';
const readStyle = (): 'cn' | 'intl' => { try { return localStorage.getItem(STYLE_KEY) === 'intl' ? 'intl' : 'cn'; } catch { return 'cn'; } };

export function LineImportModal({ open, onClose, docType, docName, labelOf, onApply }: {
  open: boolean; onClose: () => void; docType: string; docName: string;
  labelOf: (key: string) => string;
  onApply: (lines: Record<string, unknown>[], extraColumns: ExtraColumn[], replace: boolean) => void;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [style, setStyle] = useState<'cn' | 'intl'>(readStyle);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ImportResult | null>(null);
  const [replace, setReplace] = useState(true);

  const close = () => { setRes(null); onClose(); };
  const changeStyle = (v: 'cn' | 'intl') => { setStyle(v); try { localStorage.setItem(STYLE_KEY, v); } catch { /* 无痕模式等 */ } };
  const parse = async (file: File) => {
    setBusy(true);
    try {
      setRes(await upload<ImportResult>(`/biz/${docType}/lines-import?style=${style}`, file));
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
    return false;
  };

  return (
    <Modal
      title={t('li.title')} open={open} onCancel={close} width={820} destroyOnHidden
      okText={res ? t('li.apply', { n: res.lines.length }) : undefined} okButtonProps={{ disabled: !res }}
      onOk={() => { if (res) { onApply(res.lines, res.extraColumns, replace); close(); } }}
    >
      <Space wrap className="mb-3">
        <span>{t('li.style')}</span>
        <Radio.Group value={style} onChange={(e) => changeStyle(e.target.value)} optionType="button"
          options={[{ value: 'cn', label: t('li.styleCn') }, { value: 'intl', label: t('li.styleIntl') }]} />
        <Button icon={<DownloadOutlined />} onClick={() => download(`/biz/${docType}/lines-template?style=${style}`, `${docName}-${style === 'cn' ? t('li.styleCn') : 'BOQ'}.xlsx`).catch((e) => message.error((e as ApiError).message))}>
          {t('li.template')}
        </Button>
      </Space>
      <Upload.Dragger accept=".xlsx,.xlsm,.csv" showUploadList={false} beforeUpload={parse} disabled={busy}>
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p>{busy ? t('li.parsing') : t('li.drop')}</p>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('li.dropHint')}</Typography.Text>
      </Upload.Dragger>

      {res && (
        <div className="mt-3">
          <Alert
            type={res.issues.length ? 'warning' : 'success'} showIcon
            title={<>
              <Tag color={res.mode === 'ai' ? 'purple' : res.mode === 'template' ? 'green' : 'blue'}>{t(`li.mode.${res.mode}`)}</Tag>
              {t('li.summary', { n: res.lines.length, skipped: res.skipped, sheets: res.sheets.length })}
              <b className="ml-2">{t('common.total')} {money(res.total)}</b>
            </>}
            description={res.mode === 'ai' ? t('li.aiHint') : undefined}
          />
          {res.sections.length > 1 && (
            <Table size="small" className="mt-2" rowKey="name" pagination={false} dataSource={res.sections} scroll={{ y: 200 }}
              columns={[
                { title: t('li.section'), dataIndex: 'name' },
                { title: t('li.items'), dataIndex: 'items', width: 90, align: 'right' },
                { title: t('li.subtotal'), dataIndex: 'amount', width: 160, align: 'right', render: (v: number) => money(v) },
              ]} />
          )}
          {res.issues.length > 0 && (
            <div className="mt-2" style={{ maxHeight: 180, overflow: 'auto' }}>
              <Typography.Text strong>{t('li.issues', { n: res.issues.length })}</Typography.Text>
              {res.issues.map((x, i) => (
                <div key={i} style={{ fontSize: 12 }}>
                  <Tag color="orange">{t(`li.kind.${x.kind}`)}</Tag>{res.sheets.length > 1 ? `${x.sheet} · ` : ''}{t('li.row', { n: x.row })} {x.detail}
                </div>
              ))}
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('li.issueTip')}</Typography.Text>
            </div>
          )}
          {res.extraColumns.length > 0 && (
            <div className="mt-2">{t('li.extraCols')}{res.extraColumns.map((c) => <Tag key={c.key}>{c.label}</Tag>)}</div>
          )}
          <Collapse size="small" ghost className="mt-1" items={[{
            key: 'm', label: t('li.mapping'),
            children: (
              <Table size="small" rowKey={(r) => `${r.sheet}-${r.column}`} pagination={false} dataSource={res.mapping} scroll={{ y: 200 }}
                columns={[
                  ...(res.sheets.length > 1 ? [{ title: t('li.sheet'), dataIndex: 'sheet', width: 120 }] : []),
                  { title: t('li.column'), dataIndex: 'column', width: 60 },
                  { title: t('li.header'), dataIndex: 'header' },
                  { title: t('li.field'), dataIndex: 'key', render: (k: string | null) => (k ? (k.startsWith('x') ? <Tag>{t('li.custom')}</Tag> : labelOf(k)) : <Typography.Text type="secondary">{t('li.ignored')}</Typography.Text>) },
                ]} />
            ),
          }]} />
          <Radio.Group className="mt-2" value={replace} onChange={(e) => setReplace(e.target.value)}
            options={[{ value: true, label: t('li.replace') }, { value: false, label: t('li.append') }]} />
        </div>
      )}
    </Modal>
  );
}

/** 新增自定义明细列 */
export function CustomColumnModal({ open, onClose, existing, onAdd }: { open: boolean; onClose: () => void; existing: ExtraColumn[]; onAdd: (c: ExtraColumn) => void }) {
  const { t } = useTranslation();
  const [label, setLabel] = useState('');
  const next = () => {
    let n = existing.length + 1;
    while (existing.some((c) => c.key === `x${n}`)) n++;
    return `x${n}`;
  };
  return (
    <Modal title={t('li.addCol')} open={open} onCancel={() => { setLabel(''); onClose(); }} destroyOnHidden
      okButtonProps={{ disabled: !label.trim() || existing.length >= 30 }}
      onOk={() => { onAdd({ key: next(), label: label.trim().slice(0, 40) }); setLabel(''); onClose(); }}>
      <Input autoFocus maxLength={40} value={label} placeholder={t('li.colName')} onChange={(e) => setLabel(e.target.value)} />
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('li.addColHint')}</Typography.Text>
    </Modal>
  );
}
