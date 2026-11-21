// 汇率风险敞口:外币应收 / 应付未结清部分按币种汇总,并估算未实现汇兑损益(后端确定性计算,不用模型)
import { ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Empty, Skeleton, Space, Statistic, Table, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { money } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface CurrencyRow { currency: string; receivable: number; payable: number; net: number; latestRate: number; unrealized: number }
interface DetailRow {
  docType: string; docId: string; docNo: string; direction: 'receivable' | 'payable'; currency: string;
  partnerNameZh: string | null; partnerNameEn: string | null; amount: number; docRate: number; latestRate: number; baseDiff: number; unrealized: number;
}
interface FxExposure { baseCurrency: string; asOf: string; byCurrency: CurrencyRow[]; totalUnrealized: number; detailCount: number; details: DetailRow[] }

/** 盈亏着色:正为绿、负为红 */
const pnl = (v: number) => <span style={{ color: v > 0 ? '#389e0d' : v < 0 ? '#cf1322' : undefined }}>{money(v)}</span>;

export default function FxExposurePanel() {
  const { t, i18n } = useTranslation();
  const { data, loading, reload } = useApi(() => api<FxExposure>('/analytics/fx-exposure'), []);
  // 净敞口绝对值最大的币种(byCurrency 已按此排序)
  const top = data?.byCurrency[0]?.currency;
  const en = i18n.language === 'en-US';

  return (
    <div>
      <Card size="small" className="mb-3">
        <Space wrap>
          <Typography.Text strong>{t('aitrade.fx.tab')}</Typography.Text>
          <Button icon={<ReloadOutlined />} onClick={() => reload()}>{t('common.refresh')}</Button>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('aitrade.fx.note')}</Typography.Text>
        </Space>
      </Card>
      {loading && !data ? <Card><Skeleton active /></Card> : !data || !data.byCurrency.length ? <Card><Empty description={t('aitrade.fx.empty')} /></Card> : (
        <>
          <Alert className="mb-3" type="info" showIcon title={t('aitrade.fx.note')} />
          <Card size="small" className="mb-3" title={t('aitrade.fx.byCurrency')} extra={<Statistic title={`${t('aitrade.fx.total')}(${data.baseCurrency})`} value={data.totalUnrealized} precision={2} styles={{ content: { fontSize: 16, color: data.totalUnrealized < 0 ? '#cf1322' : '#389e0d' } }} />}>
            <Table<CurrencyRow>
              size="small" pagination={false} rowKey="currency" dataSource={data.byCurrency}
              onRow={(r) => ({ style: r.currency === top ? { background: '#fff7e6' } : undefined })}
              columns={[
                { title: t('aitrade.fx.currency'), dataIndex: 'currency', width: 90, render: (c: string) => <span>{c}{c === top && <Tag color="orange" className="ml-2">{t('aitrade.fx.maxNet')}</Tag>}</span> },
                { title: t('aitrade.fx.receivable'), align: 'right', render: (_, r) => money(r.receivable) },
                { title: t('aitrade.fx.payable'), align: 'right', render: (_, r) => money(r.payable) },
                { title: t('aitrade.fx.net'), align: 'right', render: (_, r) => <b>{money(r.net)}</b> },
                { title: t('aitrade.fx.latestRate'), align: 'right', dataIndex: 'latestRate' },
                { title: t('aitrade.fx.unrealized'), align: 'right', render: (_, r) => pnl(r.unrealized) },
              ]}
            />
          </Card>
          <Card size="small" title={t('aitrade.fx.details')}>
            <Table<DetailRow>
              size="small" rowKey={(r) => `${r.docType}:${r.docId}`} dataSource={data.details} pagination={{ pageSize: 20, showSizeChanger: false }}
              columns={[
                { title: t('aitrade.fx.docNo'), dataIndex: 'docNo', width: 150 },
                { title: t('aitrade.fx.docType'), width: 110, render: (_, r) => t(`aitrade.fx.types.${r.docType}`) },
                { title: t('aitrade.fx.partner'), render: (_, r) => (en ? r.partnerNameEn : r.partnerNameZh) ?? '-' },
                { title: t('aitrade.fx.direction'), width: 80, render: (_, r) => <Tag color={r.direction === 'receivable' ? 'blue' : 'volcano'}>{t(`aitrade.fx.dir.${r.direction}`)}</Tag> },
                { title: t('aitrade.fx.currency'), dataIndex: 'currency', width: 70 },
                { title: t('aitrade.fx.amount'), align: 'right', render: (_, r) => money(r.amount) },
                { title: t('aitrade.fx.docRate'), align: 'right', dataIndex: 'docRate' },
                { title: t('aitrade.fx.latestRate'), align: 'right', dataIndex: 'latestRate' },
                { title: t('aitrade.fx.baseDiff'), align: 'right', render: (_, r) => pnl(r.baseDiff) },
              ]}
            />
          </Card>
        </>
      )}
    </div>
  );
}
