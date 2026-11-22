// AI 填表抽屉:描述文字 + 文件(PDF / 图片 / Word / Excel / 文本)→ 识别 → 逐字段预览、勾选 → 填入表单
// AI 只出草稿:填入后的字段在表单上标「待核对」,须用户逐个核对才能保存(见 BizFormPage)
import { UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Drawer, Input, Progress, Select, Space, Spin, Table, Tag, Typography, Upload } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, uploadFiles } from '../../api/client';
import { AiField, AiFillResult, confPercent } from './aiFill';

const MAX_FILES = 5;
const MAX_SIZE = 15 * 1024 * 1024;
const STATUS_COLOR: Record<AiField['status'], string> = { filled: 'green', ambiguous: 'gold', unmatched: 'default', invalid: 'red' };

export interface AiApplyPayload {
  header: { key: string; value: unknown }[];
  /** 每行一个 { 字段 key → 值 } */
  lines: Record<string, unknown>[];
}

export function AiFillDrawer({ open, onClose, docType, onApply, initial }: {
  open: boolean; onClose: () => void; docType: string; onApply: (p: AiApplyPayload) => void;
  /** 从 AI 助手带入的文件与描述:打开时自动开始识别 */
  initial?: { files: File[]; text: string; seq: number } | null;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<AiFillResult | null>(null);
  // 预览状态:表头勾选 / 歧义项的选择;明细行勾选 / 歧义单元格的选择
  const [hChecked, setHChecked] = useState<Record<string, boolean>>({});
  const [hChoice, setHChoice] = useState<Record<string, unknown>>({});
  const [lChecked, setLChecked] = useState<boolean[]>([]);
  const [lChoice, setLChoice] = useState<Record<string, unknown>>({});

  // 识别中显示已耗时
  useEffect(() => {
    if (!busy) return;
    setElapsed(0);
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  // 助手带入的内容:放进输入区并自动识别
  useEffect(() => {
    if (!open || !initial || (!initial.files.length && !initial.text.trim())) return;
    const fs = initial.files.slice(0, MAX_FILES);
    setFiles(fs);
    setText(initial.text);
    setResult(null);
    void run({ files: fs, text: initial.text });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial?.seq]);

  const addFile = (f: File) => {
    if (f.size > MAX_SIZE) { message.error(t('p5.ai.fileTooBig', { name: f.name })); return false; }
    setFiles((fs) => {
      if (fs.length >= MAX_FILES) { message.warning(t('p5.ai.maxFiles', { n: MAX_FILES })); return fs; }
      return [...fs, f];
    });
    return false; // 阻止 antd 自己上传
  };

  const run = async (override?: { files: File[]; text: string }) => {
    const useFiles = override?.files ?? files;
    const useText = override?.text ?? text;
    if (!useText.trim() && !useFiles.length) { message.warning(t('p5.ai.needInput')); return; }
    setBusy(true);
    try {
      const r = await uploadFiles<AiFillResult>('/ai/fill', useFiles, { docType, ...(useText.trim() ? { text: useText.trim() } : {}) });
      setResult(r);
      setHChoice({});
      setHChecked(Object.fromEntries(r.header.map((f) => [f.key, f.status === 'filled'])));
      setLChoice({});
      setLChecked(r.lines.map(() => true));
    } catch (e) {
      message.error(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /** 字段的最终取值:filled 取 value;ambiguous 取用户选的候选;其余为空 */
  const effective = (f: AiField, choice: unknown) => (f.status === 'filled' ? f.value : f.status === 'ambiguous' ? choice ?? null : null);

  const apply = () => {
    if (!result) return;
    const header = result.header
      .filter((f) => hChecked[f.key] && effective(f, hChoice[f.key]) !== null && effective(f, hChoice[f.key]) !== undefined)
      .map((f) => ({ key: f.key, value: effective(f, hChoice[f.key]) }));
    const lines = result.lines.flatMap((row, i) => {
      if (!lChecked[i]) return [];
      const obj: Record<string, unknown> = {};
      for (const f of row) {
        const v = effective(f, lChoice[`${i}.${f.key}`]);
        if (v !== null && v !== undefined) obj[f.key] = v;
      }
      return Object.keys(obj).length ? [obj] : [];
    });
    if (!header.length && !lines.length) { message.warning(t('p5.ai.nothingPicked')); return; }
    onApply({ header, lines });
    onClose();
  };

  const statusTag = (f: AiField) => <Tag color={STATUS_COLOR[f.status]} className="!m-0">{t(`p5.ai.status.${f.status}`)}</Tag>;

  /** 建议值单元格:歧义项给下拉;未匹配 / 无效标灰提示手工填 */
  const valueCell = (f: AiField, choice: unknown, onChoice: (v: unknown) => void) => {
    if (f.status === 'ambiguous') {
      return (
        <Select
          size="small" allowClear style={{ minWidth: 160, maxWidth: 260 }} placeholder={t('p5.ai.pickCandidate')} value={choice as string | undefined}
          onChange={onChoice} options={(f.candidates ?? []).map((c) => ({ value: c.value as string, label: c.label }))} showSearch optionFilterProp="label"
        />
      );
    }
    if (f.status === 'unmatched' || f.status === 'invalid') {
      return <Typography.Text type="secondary">{f.display || t('p5.ai.manualNeeded')}</Typography.Text>;
    }
    return <span>{f.display ?? String(f.value ?? '')}</span>;
  };

  const headerCols: ColumnsType<AiField> = [
    {
      title: '', width: 40, render: (_, f) => (
        <Checkbox
          aria-label={f.label} disabled={f.status === 'unmatched' || f.status === 'invalid'} checked={!!hChecked[f.key]}
          onChange={(e) => setHChecked((s) => ({ ...s, [f.key]: e.target.checked }))}
        />
      ),
    },
    { title: t('p5.ai.field'), width: 130, render: (_, f) => <span style={f.status === 'unmatched' || f.status === 'invalid' ? { color: 'var(--ant-color-text-quaternary, #bfbfbf)' } : undefined}>{f.label}</span> },
    { title: t('p5.ai.suggest'), width: 220, render: (_, f) => valueCell(f, hChoice[f.key], (v) => { setHChoice((s) => ({ ...s, [f.key]: v })); setHChecked((s) => ({ ...s, [f.key]: v !== undefined && v !== null })); }) },
    { title: t('p5.ai.evidence'), render: (_, f) => <Typography.Text type="secondary" style={{ fontSize: 12 }}>{f.evidence}</Typography.Text> },
    { title: t('p5.ai.confidence'), width: 110, render: (_, f) => { const p = confPercent(f.confidence); return p === null ? '' : <Progress percent={p} size="small" status={p < 50 ? 'exception' : undefined} />; } },
    { title: t('p5.ai.statusCol'), width: 90, render: (_, f) => statusTag(f) },
  ];

  // 明细预览:列取各行字段的并集,列名取接口给的 label
  const lineKeys: { key: string; label: string }[] = [];
  for (const row of result?.lines ?? []) for (const f of row) if (!lineKeys.some((k) => k.key === f.key)) lineKeys.push({ key: f.key, label: f.label });
  const lineCols: ColumnsType<{ i: number; row: AiField[] }> = [
    { title: '#', width: 44, render: (_, r) => r.i + 1 },
    ...lineKeys.map((c) => ({
      title: c.label, key: c.key,
      render: (_: unknown, r: { i: number; row: AiField[] }) => {
        const f = r.row.find((x) => x.key === c.key);
        if (!f) return '';
        return (
          <span title={f.evidence ?? undefined}>
            {valueCell(f, lChoice[`${r.i}.${f.key}`], (v) => setLChoice((s) => ({ ...s, [`${r.i}.${f.key}`]: v })))}
          </span>
        );
      },
    })),
  ];

  return (
    <Drawer
      open={open} onClose={onClose} destroyOnHidden title={t('p5.ai.title')}
      size={typeof window !== 'undefined' && window.innerWidth < 768 ? window.innerWidth : 960}
      footer={result && (
        <Space>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="primary" onClick={apply}>{t('p5.ai.apply')}</Button>
        </Space>
      )}
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('p5.ai.hint', { n: MAX_FILES })}</Typography.Paragraph>
      <Input.TextArea
        value={text} onChange={(e) => setText(e.target.value)} maxLength={5000} showCount autoSize={{ minRows: 3, maxRows: 8 }}
        placeholder={t('p5.ai.textPh')} disabled={busy}
      />
      <Space className="mt-2" wrap>
        <Upload
          multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.txt,.csv" beforeUpload={addFile} disabled={busy}
          fileList={files.map((f, i) => ({ uid: String(i), name: f.name, status: 'done' as const }))}
          onRemove={(file) => setFiles((fs) => fs.filter((_, i) => String(i) !== file.uid))}
        >
          <Button icon={<UploadOutlined />} disabled={busy || files.length >= MAX_FILES}>{t('p5.ai.pickFiles')}</Button>
        </Upload>
        <Button type="primary" loading={busy} onClick={() => run()}>{t('p5.ai.start')}</Button>
      </Space>
      {busy && (
        <Alert
          className="mt-3" type="info" showIcon icon={<Spin size="small" />}
          title={t('p5.ai.running', { s: elapsed })} description={t('p5.ai.runningHint')}
        />
      )}

      {result && !busy && (
        <div className="mt-4">
          {result.warnings.length > 0 && (
            <Alert
              className="mb-3" type="warning" showIcon title={t('p5.ai.warnings')}
              description={<ul className="pl-4 mb-0">{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
            />
          )}
          <div className="font-medium mb-1">{t('p5.ai.headerTitle')}</div>
          <Table<AiField> rowKey="key" size="small" pagination={false} dataSource={result.header} columns={headerCols} scroll={{ x: 760 }} />
          {result.lines.length > 0 && (
            <>
              <div className="font-medium mt-4 mb-1">{t('p5.ai.linesTitle')}</div>
              <Table<{ i: number; row: AiField[] }>
                rowKey="i" size="small" pagination={false} dataSource={result.lines.map((row, i) => ({ i, row }))} columns={lineCols} scroll={{ x: 'max-content' }}
                rowSelection={{
                  selectedRowKeys: lChecked.map((c, i) => (c ? i : -1)).filter((i) => i >= 0),
                  onChange: (keys) => setLChecked(result.lines.map((_, i) => keys.includes(i))),
                  columnWidth: 40,
                }}
              />
            </>
          )}
          <Typography.Text type="secondary" className="block mt-3" style={{ fontSize: 12 }}>{t('p5.ai.afterApply')}</Typography.Text>
        </div>
      )}
    </Drawer>
  );
}
