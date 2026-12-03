// 我的工资条:本人在已审批工资表里的明细,可打印
import { PrinterOutlined } from '@ant-design/icons';
import { Button, Descriptions, Modal, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { money } from '../../utils/format';
import { useApi } from '../../utils/useApi';

interface Slip {
  id: string; period: string; docNo: string; currency: string; paidAt: string | null; empNo: string; taxScheme: string;
  basic: number; housing: number; transport: number; otherAllowance: number; bonus: number; grossPay: number;
  /** 考勤接工资:缺勤扣款(从应发里减)、加班费 */
  absenceDeduction?: number; overtimePay?: number; unpaidDays?: number;
  pensionEE: number; nhf: number; paye: number; otherDeduction: number; cnSocialEE: number; netPay: number; remark: string | null;
}

// 打印时只保留工资条本身
const PRINT_CSS = '@media print { body * { visibility: hidden; } .payslip-print, .payslip-print * { visibility: visible; } .payslip-print { position: absolute; left: 0; top: 0; width: 100%; } }';

export default function MyPayslipsPage() {
  const { t } = useTranslation();
  const slips = useApi(() => api<Slip[]>('/payroll/my'), []);
  const [open, setOpen] = useState<Slip>();

  const cols: ColumnsType<Slip> = [
    { title: t('payroll.period'), dataIndex: 'period', render: (v: string, r) => <Typography.Link onClick={() => setOpen(r)}>{v}</Typography.Link> },
    { title: t('payroll.currency'), dataIndex: 'currency', width: 80 },
    { title: t('payroll.gross'), dataIndex: 'grossPay', align: 'right', render: (v: number) => money(v) },
    { title: t('payroll.netPay'), dataIndex: 'netPay', align: 'right', render: (v: number) => money(v) },
    { title: t('payroll.status'), dataIndex: 'paidAt', render: (v: string | null) => (v ? <Tag color="green">{t('payroll.paidState')}</Tag> : <Tag>{t('payroll.approvedState')}</Tag>) },
    { title: '', width: 80, render: (_, r) => <Typography.Link onClick={() => setOpen(r)}>{t('payroll.detail')}</Typography.Link> },
  ];

  const row = (label: string, v: number) => (v ? [{ key: label, label, children: money(v) }] : []);

  return (
    <div>
      <style>{PRINT_CSS}</style>
      <Typography.Title level={4}>{t('payroll.myTitle')}</Typography.Title>
      <Table rowKey="id" size="small" loading={slips.loading} dataSource={slips.data} columns={cols} locale={{ emptyText: t('payroll.empty') }} pagination={{ pageSize: 20 }} />
      <Modal
        open={!!open} width={560} destroyOnHidden onCancel={() => setOpen(undefined)} title={open ? t('payroll.slipOf', { period: open.period }) : ''}
        footer={<Button icon={<PrinterOutlined />} onClick={() => window.print()}>{t('payroll.print')}</Button>}
      >
        {open && (
          <div className="payslip-print">
            <Typography.Title level={5} style={{ marginTop: 0 }}>{t('payroll.slipOf', { period: open.period })} · {open.empNo}</Typography.Title>
            <Descriptions size="small" column={1} bordered title={t('payroll.earnings')}
              items={[
                ...row(t('payroll.basic'), open.basic), ...row(t('payroll.housing'), open.housing), ...row(t('payroll.transport'), open.transport),
                ...row(t('payroll.otherAllowance'), open.otherAllowance), ...row(t('payroll.bonus'), open.bonus),
                ...row(t('payroll.overtimePay'), Number(open.overtimePay ?? 0)),
                ...row(t('payroll.absenceDeduction', { days: Number(open.unpaidDays ?? 0) }), -Number(open.absenceDeduction ?? 0)),
                { key: 'gross', label: t('payroll.gross'), children: <b>{money(open.grossPay)} {open.currency}</b> },
              ]}
            />
            <Descriptions size="small" column={1} bordered style={{ marginTop: 16 }} title={t('payroll.deductions')}
              items={[
                ...row(t('payroll.pensionEE'), open.pensionEE), ...row(t('payroll.nhf'), open.nhf), ...row(t('payroll.paye'), open.paye),
                ...row(t('payroll.cnSocial'), open.cnSocialEE), ...row(t('payroll.otherDeduction'), open.otherDeduction),
                { key: 'net', label: t('payroll.net'), children: <b>{money(open.netPay)} {open.currency}</b> },
              ]}
            />
            {open.paidAt && <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>{t('payroll.paidAt')}: {open.paidAt}</Typography.Paragraph>}
          </div>
        )}
      </Modal>
    </div>
  );
}
