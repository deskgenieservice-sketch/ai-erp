// 智能匹配建议:银行流水里还没勾兑、但能对上「已审批、等出纳登记付款」单据的候选清单
// 只给建议:点单据号打开单据去登记付款,登记后再回来勾兑
import { App, Drawer, Empty, Space, Table, Tag, Typography } from 'antd';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../api/client';
import { money } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Candidate { docType: string; nameZh: string; id: string; docNo: string; amount: number | string; title: string | null; score: number }
interface Suggestion {
  statement: { id: string; txnDate: string; amount: number | string; summary: string | null; counterparty: string | null; refNo: string | null };
  candidates: Candidate[];
}

export function BankSuggestDrawer({ bankId, open, onClose }: { bankId: string; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const res = useApi(
    () => (open ? api<{ suggestions: Suggestion[] }>(`/ai/bank-suggest/${bankId}`) : Promise.resolve(undefined)),
    [open, bankId],
  );
  useEffect(() => { if (res.error) message.error((res.error as ApiError).message); }, [res.error]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = res.data?.suggestions ?? [];
  const pct = (s: number) => `${Math.round(s <= 1 ? s * 100 : s)}%`;

  return (
    <Drawer
      open={open} onClose={onClose} destroyOnHidden title={t('p5.bank.title')}
      size={typeof window !== 'undefined' && window.innerWidth < 768 ? window.innerWidth : 860}
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('p5.bank.hint')}</Typography.Paragraph>
      <Table<Suggestion>
        rowKey={(r) => r.statement.id} size="small" loading={res.loading} dataSource={rows} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('p5.bank.empty')} /> }}
        columns={[
          {
            title: t('p5.bank.stmt'), width: 280, render: (_, r) => (
              <Space orientation="vertical" size={0}>
                <span>{r.statement.txnDate} · <b style={{ color: Number(r.statement.amount) < 0 ? '#ff4d4f' : undefined }}>{money(r.statement.amount)}</b></span>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{[r.statement.summary, r.statement.counterparty, r.statement.refNo].filter(Boolean).join(' / ')}</Typography.Text>
              </Space>
            ),
          },
          {
            title: t('p5.bank.candidates'), render: (_, r) => (
              <Space orientation="vertical" size={4}>
                {r.candidates.map((c) => (
                  <Space key={`${c.docType}:${c.id}`} size={8} wrap>
                    <Tag className="!m-0">{c.nameZh}</Tag>
                    <Typography.Link onClick={() => navigate(`/biz/${c.docType}/${c.id}`)}>{c.docNo}</Typography.Link>
                    <span>{money(c.amount)}</span>
                    {c.title && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{c.title}</Typography.Text>}
                    <Tag color={c.score >= 0.8 || c.score >= 80 ? 'green' : 'gold'} className="!m-0">{t('p5.bank.score')} {pct(c.score)}</Tag>
                  </Space>
                ))}
              </Space>
            ),
          },
        ]}
      />
    </Drawer>
  );
}

