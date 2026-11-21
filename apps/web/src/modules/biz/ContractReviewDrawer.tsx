// ============================================================
// 合同条款智能审查抽屉:打开即调用审查接口,按风险排序展示;可把结果存为单据讨论记录
// ============================================================
import { SaveOutlined } from '@ant-design/icons';
import { Alert, App, Button, Drawer, Space, Spin, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';

type Risk = 'high' | 'medium' | 'low' | 'missing';
interface ReviewItem { clause: string; risk: Risk; finding: string; suggestion: string; quote?: string }
interface ReviewResult { summary: string; items: ReviewItem[]; attachments: string[] }

const RISK_COLOR: Record<Risk, string> = { high: 'red', medium: 'orange', low: 'default', missing: 'purple' };
const RISK_ORDER: Risk[] = ['high', 'missing', 'medium', 'low'];

export function ContractReviewDrawer({ docType, docId, open, onClose }: { docType: string; docId: string; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<ReviewResult | null>(null);

  const run = useCallback(async () => {
    setLoading(true);
    setResult(null);
    try {
      setResult(await api<ReviewResult>('/ai/contract-review', { body: { docType, docId } }));
    } catch (e) {
      message.error((e as ApiError).message);
      onClose();
    } finally {
      setLoading(false);
    }
  }, [docType, docId, message, onClose]);

  // 每次打开重新审查
  useEffect(() => { if (open) void run(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!result) return;
    setSaving(true);
    try {
      await api('/ai/contract-review/save', { body: { docType, docId, result: { summary: result.summary, items: result.items } } });
      message.success(t('aitrade.savedToComments'));
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setSaving(false);
    }
  };

  const items = [...(result?.items ?? [])].sort((a, b) => RISK_ORDER.indexOf(a.risk) - RISK_ORDER.indexOf(b.risk));
  const columns: ColumnsType<ReviewItem> = [
    { title: t('aitrade.risk'), dataIndex: 'risk', width: 80, render: (r: Risk) => <Tag color={RISK_COLOR[r]}>{t(`aitrade.risks.${r}`)}</Tag> },
    { title: t('aitrade.clause'), dataIndex: 'clause', width: 150 },
    { title: t('aitrade.finding'), dataIndex: 'finding' },
    { title: t('aitrade.suggestion'), dataIndex: 'suggestion' },
    { title: t('aitrade.quote'), dataIndex: 'quote', width: 200, render: (q?: string) => (q ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>{q}</Typography.Text> : null) },
  ];

  return (
    <Drawer
      title={t('aitrade.reviewTitle')} open={open} onClose={onClose} size={900} destroyOnHidden
      extra={(
        <Space>
          <Button disabled={loading} onClick={run}>{t('aitrade.rerun')}</Button>
          <Button type="primary" icon={<SaveOutlined />} disabled={!result} loading={saving} onClick={save}>{t('aitrade.saveToComments')}</Button>
        </Space>
      )}
    >
      {loading && <div className="py-10 text-center"><Spin /><div className="mt-3 text-gray-500">{t('aitrade.reviewing')}</div></div>}
      {result && (
        <>
          <Alert className="mb-3" type="info" showIcon title={t('aitrade.summary')} description={result.summary} />
          {result.attachments.length
            ? <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('aitrade.usedAttachments', { names: result.attachments.join('、') })}</Typography.Paragraph>
            : <Alert className="mb-3" type="warning" showIcon title={t('aitrade.noAttachment')} />}
          <Table<ReviewItem> size="small" bordered rowKey={(_, i) => String(i)} pagination={false} dataSource={items} columns={columns} />
          <Typography.Paragraph type="secondary" className="mt-3" style={{ fontSize: 12 }}>{t('aitrade.reviewNotice')}</Typography.Paragraph>
        </>
      )}
    </Drawer>
  );
}
