// 考勤报表:月度汇总(已结账显示快照,否则实时算)、点人看每日明细、结账 / 反结账、导入考勤机打卡记录
import { UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Drawer, Popconfirm, Space, Table, Tag, Typography, Upload } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, upload } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { pickName } from '../../utils/format';
import { refLabel, useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { DayRow, isoWeekday, statusColor, statusKey } from './attStatus';

interface Row {
  userId: string; username: string; nameZh: string; nameEn: string; empNo: string | null; deptId: string | null; groupNameZh: string; groupNameEn: string;
  shouldDays: number; actualDays: number; lateCount: number; lateMinutes: number; earlyCount: number; earlyMinutes: number; missingCount: number;
  absentDays: number; paidLeaveDays: number; unpaidLeaveDays: number; tripDays: number; otWeekday: number; otRestday: number; otHoliday: number;
}
interface Monthly { period: string; closed: boolean; closedAt: string | null; rows: Row[] }
interface Daily { period: string; closed: boolean; userId: string; days: DayRow[] }
interface ImportResult { imported: number; duplicates: number; unknown: string[]; invalid: number }

export default function AttendanceReportPage() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const { can } = useAuth();
  const md = useMasterdata();
  const [month, setMonth] = useState<Dayjs>(dayjs().subtract(dayjs().date() <= 5 ? 1 : 0, 'month'));
  const [picked, setPicked] = useState<Row | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const period = month.format('YYYY-MM');
  const monthly = useApi(() => api<Monthly>('/attendance/monthly', { query: { period } }), [period]);
  const daily = useApi(() => (picked ? api<Daily>('/attendance/daily', { query: { period, userId: picked.userId } }) : Promise.resolve(undefined)), [period, picked?.userId]);
  const m = monthly.data;
  const canManage = can('attendance:manage');

  const act = async (kind: 'close' | 'reopen') => {
    try {
      const r = await api<{ people?: number }>(`/attendance/${kind}`, { method: 'POST', body: { period } });
      message.success(t(kind === 'close' ? 'attendance.closeDone' : 'attendance.reopenDone', { period, n: r.people ?? 0 }));
      void monthly.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    }
  };

  const importFile = async (file: File) => {
    setImporting(true);
    try {
      setResult(await upload<ImportResult>('/attendance/punches/import', file));
      void monthly.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setImporting(false);
    }
  };

  const num = (v: number) => (v ? v : <span style={{ color: '#bbb' }}>0</span>);
  const cols: ColumnsType<Row> = [
    { title: t('attendance.emp'), dataIndex: 'empNo', width: 100, fixed: 'left', render: (v: string | null, r) => v ?? r.username },
    { title: t('attendance.name'), key: 'name', width: 110, fixed: 'left', render: (_, r) => <Typography.Link onClick={() => setPicked(r)}>{pickName(r)}</Typography.Link> },
    { title: t('attendance.dept'), key: 'dept', width: 140, render: (_, r) => (r.deptId ? refLabel(md, 'dept', r.deptId) : '') },
    { title: t('attendance.group'), key: 'group', width: 120, render: (_, r) => pickName({ nameZh: r.groupNameZh, nameEn: r.groupNameEn }) },
    { title: t('attendance.should'), dataIndex: 'shouldDays', width: 80, align: 'right' },
    { title: t('attendance.actual'), dataIndex: 'actualDays', width: 80, align: 'right' },
    { title: t('attendance.late'), key: 'late', width: 100, align: 'right', render: (_, r) => (r.lateCount ? `${r.lateCount} / ${r.lateMinutes}′` : num(0)) },
    { title: t('attendance.early'), key: 'early', width: 100, align: 'right', render: (_, r) => (r.earlyCount ? `${r.earlyCount} / ${r.earlyMinutes}′` : num(0)) },
    { title: t('attendance.missing'), dataIndex: 'missingCount', width: 80, align: 'right', render: num },
    { title: t('attendance.absent'), dataIndex: 'absentDays', width: 80, align: 'right', render: (v: number) => (v ? <Typography.Text type="danger">{v}</Typography.Text> : num(v)) },
    { title: t('attendance.paidLeave'), dataIndex: 'paidLeaveDays', width: 90, align: 'right', render: num },
    { title: t('attendance.unpaidLeave'), dataIndex: 'unpaidLeaveDays', width: 100, align: 'right', render: num },
    { title: t('attendance.trip'), dataIndex: 'tripDays', width: 80, align: 'right', render: num },
    { title: t('attendance.otWeekday'), dataIndex: 'otWeekday', width: 110, align: 'right', render: num },
    { title: t('attendance.otRestday'), dataIndex: 'otRestday', width: 110, align: 'right', render: num },
    { title: t('attendance.otHoliday'), dataIndex: 'otHoliday', width: 110, align: 'right', render: num },
  ];

  const dayCols: ColumnsType<DayRow> = [
    { title: t('attendance.date'), dataIndex: 'date', width: 100 },
    { title: t('attendance.weekday'), dataIndex: 'date', key: 'wd', width: 70, render: (v: string) => t(`attendance.wd.${isoWeekday(v)}`) },
    { title: t('attendance.status'), key: 'status', width: 110, render: (_, r) => <Tag color={statusColor(r.kind === 'na' ? 'na' : r.status)}>{t(`attendance.st.${statusKey(r)}`)}</Tag> },
    { title: t('attendance.firstIn'), dataIndex: 'firstIn', width: 80, render: (v: string | null) => v ?? '—' },
    { title: t('attendance.lastOut'), dataIndex: 'lastOut', width: 80, render: (v: string | null) => v ?? '—' },
    { title: t('attendance.punches'), dataIndex: 'punches', width: 70, align: 'right' },
    { title: t('attendance.lateMin'), dataIndex: 'lateMinutes', width: 80, align: 'right', render: (v: number) => v || '' },
    { title: t('attendance.earlyMin'), dataIndex: 'earlyMinutes', width: 80, align: 'right', render: (v: number) => v || '' },
  ];

  return (
    <Card
      size="small" title={t('attendance.reportTitle')}
      extra={(
        <Space wrap>
          <DatePicker picker="month" size="small" value={month} allowClear={false} onChange={(v) => v && setMonth(v)} />
          {m && (m.closed ? <Tag color="green">{t('attendance.closed')}</Tag> : <Tag>{t('attendance.open')}</Tag>)}
          {m?.closedAt && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('attendance.closedAt', { time: dayjs(m.closedAt).format('YYYY-MM-DD HH:mm') })}</Typography.Text>}
          {canManage && m && (m.closed ? (
            <Popconfirm title={t('attendance.reopenConfirm', { period })} onConfirm={() => act('reopen')}><Button size="small" danger>{t('attendance.reopenBtn')}</Button></Popconfirm>
          ) : (
            <Popconfirm title={t('attendance.closeConfirm', { period })} onConfirm={() => act('close')}><Button size="small" type="primary">{t('attendance.closeBtn')}</Button></Popconfirm>
          ))}
          {canManage && (
            <Upload accept=".csv,.txt,.xlsx" showUploadList={false} beforeUpload={(f) => { void importFile(f); return false; }}>
              <Button size="small" icon={<UploadOutlined />} loading={importing}>{t('attendance.importBtn')}</Button>
            </Upload>
          )}
        </Space>
      )}
    >
      {canManage && <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('attendance.importTip')}</Typography.Paragraph>}
      {result && (
        <Alert
          style={{ marginBottom: 12 }} type={result.unknown.length || result.invalid ? 'warning' : 'success'} showIcon closable onClose={() => setResult(null)}
          title={`${t('attendance.importDone')}:${t('attendance.imported', { n: result.imported })};${t('attendance.duplicates', { n: result.duplicates })}${result.invalid ? `;${t('attendance.invalid', { n: result.invalid })}` : ''}`}
          description={result.unknown.length ? `${t('attendance.unknown', { n: result.unknown.length })}: ${result.unknown.slice(0, 50).join(', ')}${result.unknown.length > 50 ? ' …' : ''}` : undefined}
        />
      )}
      <Table<Row> size="small" rowKey="userId" loading={monthly.loading} dataSource={m?.rows} columns={cols} scroll={{ x: 1600 }} pagination={{ pageSize: 50, hideOnSinglePage: true }}
        locale={{ emptyText: t('attendance.noData') }} />
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('attendance.rowTip')}</Typography.Text>
      <Drawer
        open={!!picked} onClose={() => setPicked(null)} size={720}
        title={picked ? t('attendance.detail', { name: pickName(picked), period }) : ''}
      >
        <Table<DayRow> size="small" rowKey="date" loading={daily.loading} dataSource={daily.data?.days} columns={dayCols} pagination={false} />
      </Drawer>
    </Card>
  );
}
