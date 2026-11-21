// 往来单位风险提示 + 履约概况弹窗(单据表头 / 明细中的往来单位字段共用)
import { FileSearchOutlined, WarningOutlined } from '@ant-design/icons';
import { Button, Descriptions, Modal, Spin, Table, Tag, Tooltip, Typography, theme } from 'antd';
import DisabledContext from 'antd/es/config-provider/DisabledContext';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import { money, pickName } from '../utils/format';
import type { Masterdata } from '../utils/masterdata';
import { useApi } from '../utils/useApi';
import dayjs from 'dayjs';

export interface PartnerSummary {
  partner: {
    id: string; code: string; nameZh: string; nameEn: string; regNo: string | null; taxNo: string | null; riskLevel: string | null;
    qualificationExpiry: string | null; creditNote: string | null; country: string | null;
  };
  byType: { docType: string; nameZh: string; count: number; baseAmount: string }[];
  recent: { docType: string; id: string; docNo: string; title: string; status: string; baseAmount: string; docDate: string }[];
}

/** 风险等级对应的主题色 token 名 */
export function useRiskColor() {
  const { token } = theme.useToken();
  return (level?: string | null) => (level === 'watch' ? token.colorWarning : level === 'high' || level === 'blacklist' ? token.colorError : undefined);
}

/** 风险等级标签(正常不显示) */
export function RiskTag({ level }: { level?: string | null }) {
  const { t } = useTranslation();
  if (!level || level === 'normal') return null;
  return <Tag color={level === 'watch' ? 'warning' : 'error'} className="!m-0">{t(`ctr.riskLevel.${level}`)}</Tag>;
}

/** 履约概况弹窗;onFill 有值时提供「填入资信说明」(合同审批单当事方明细用) */
export function PartnerSummaryModal({ partnerId, open, onClose, onFill }: { partnerId: string; open: boolean; onClose: () => void; onFill?: (text: string) => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const colorOf = useRiskColor();
  const { data, loading } = useApi(() => (open ? api<PartnerSummary | null>(`/contracts/partner-summary/${partnerId}`) : Promise.resolve(undefined)), [open, partnerId]);

  const fill = () => {
    if (!data) return;
    const n = data.byType.reduce((s, x) => s + x.count, 0);
    const sum = data.byType.reduce((s, x) => s + Number(x.baseAmount), 0);
    const text = data.partner.creditNote?.trim() || (n ? t('ctr.creditFallback', { n, amount: money(sum) }) : t('ctr.creditFallbackNone'));
    onFill?.(text);
    onClose();
  };
  const expiry = data?.partner.qualificationExpiry?.slice(0, 10);
  const expired = !!expiry && expiry < dayjs().format('YYYY-MM-DD');

  return (
    // Modal 经 portal 仍继承表单只读状态,这里复位,保证按钮 / 链接可点
    <DisabledContext.Provider value={false}>
      <Modal
        title={t('ctr.summaryTitle')} open={open} onCancel={onClose} width="min(760px, 96vw)" destroyOnHidden
        footer={[
          onFill && data && <Button key="fill" type="primary" onClick={fill}>{t('ctr.fillCredit')}</Button>,
          <Button key="close" onClick={onClose}>{t('common.close')}</Button>,
        ]}
      >
        {loading ? <Spin /> : !data ? <Typography.Text type="secondary">{t('ctr.summaryEmpty')}</Typography.Text> : (
          <>
            <Descriptions size="small" bordered column={{ xs: 1, md: 2 }} items={[
              { key: 'name', label: t('ctr.partner'), children: `${data.partner.code} ${pickName(data.partner)}` },
              { key: 'risk', label: t('ctr.riskLabel'), children: <span style={{ color: colorOf(data.partner.riskLevel) }}>{t(`ctr.riskLevel.${data.partner.riskLevel ?? 'normal'}`)}</span> },
              { key: 'reg', label: t('ctr.regNo'), children: data.partner.regNo },
              { key: 'tax', label: t('ctr.taxNo'), children: data.partner.taxNo },
              { key: 'country', label: t('ctr.country'), children: data.partner.country },
              { key: 'exp', label: t('ctr.qualificationExpiry'), children: expiry && <span style={{ color: expired ? colorOf('high') : undefined }}>{expiry}{expired ? ` (${t('ctr.expired')})` : ''}</span> },
              { key: 'credit', label: t('ctr.creditNote'), span: 'filled', children: data.partner.creditNote },
            ]} />
            <Typography.Title level={5} className="!mt-4">{t('ctr.byType')}</Typography.Title>
            <div className="overflow-x-auto">
              <Table size="small" rowKey="docType" pagination={false} dataSource={data.byType} columns={[
                { title: t('ctr.docType'), dataIndex: 'docType', render: (v: string) => t(`doctype.${v}`) },
                { title: t('ctr.count'), dataIndex: 'count', align: 'right', width: 90 },
                { title: t('ctr.baseAmount'), dataIndex: 'baseAmount', align: 'right', render: (v: string) => money(v) },
              ]} />
            </div>
            <Typography.Title level={5} className="!mt-4">{t('ctr.recent')}</Typography.Title>
            <div className="overflow-x-auto">
              <Table size="small" rowKey="id" pagination={false} dataSource={data.recent} scroll={{ x: 560 }} columns={[
                { title: t('ctr.docType'), dataIndex: 'docType', width: 110, render: (v: string) => t(`doctype.${v}`) },
                { title: t('ctr.docNo'), dataIndex: 'docNo', width: 150, render: (v: string, r) => <Typography.Link onClick={() => { onClose(); navigate(`/biz/${r.docType}/${r.id}`); }}>{v}</Typography.Link> },
                { title: t('ctr.colTitle'), dataIndex: 'title', ellipsis: true },
                { title: t('ctr.status'), dataIndex: 'status', width: 90, render: (v: string) => t(`doc.status.${v}`) },
                { title: t('ctr.baseAmount'), dataIndex: 'baseAmount', align: 'right', width: 120, render: (v: string) => money(v) },
              ]} />
            </div>
          </>
        )}
      </Modal>
    </DisabledContext.Provider>
  );
}

/** 往来单位字段下方的风险提示 + 「履约概况」图标按钮 */
export function PartnerRiskNote({ partnerId, md, onFill }: { partnerId?: string | null; md?: Masterdata; onFill?: (text: string) => void }) {
  const { t } = useTranslation();
  const colorOf = useRiskColor();
  const [open, setOpen] = useState(false);
  if (!partnerId) return null;
  const level = md?.partners.find((p) => p.id === partnerId)?.riskLevel;
  const color = colorOf(level);
  const msg = level === 'watch' ? t('ctr.riskWatch') : level === 'high' ? t('ctr.riskHigh') : level === 'blacklist' ? t('ctr.riskBlacklist') : null;
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs">
      {msg && <span style={{ color, fontWeight: level === 'blacklist' ? 600 : undefined }}><WarningOutlined /> {msg}</span>}
      <Tooltip title={t('ctr.summaryBtn')}>
        {/* 表单只读时也要能查看概况 */}
        <Button type="text" size="small" disabled={false} icon={<FileSearchOutlined />} aria-label={t('ctr.summaryBtn')} onClick={() => setOpen(true)} />
      </Tooltip>
      <PartnerSummaryModal partnerId={partnerId} open={open} onClose={() => setOpen(false)} onFill={onFill} />
    </div>
  );
}
