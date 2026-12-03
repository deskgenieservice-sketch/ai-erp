// 我的考勤:大号打卡按钮(考勤组要求定位时先取浏览器位置)、今天的打卡记录、所选月份每日结果与汇总
import { App, Alert, Button, Card, DatePicker, Descriptions, Space, Statistic, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { useApi } from '../../utils/useApi';
import { DayRow, isoWeekday, statusColor, statusKey } from './attStatus';

interface Group {
  id: string; code: string; nameZh: string; nameEn: string; workStart: string; workEnd: string; workDays: number[]; allowWeb: boolean;
  requireLocation: boolean; lat: number | null; lng: number | null; radiusM: number;
}
interface Summary {
  shouldDays: number; actualDays: number; lateCount: number; lateMinutes: number; earlyCount: number; earlyMinutes: number; missingCount: number;
  absentDays: number; paidLeaveDays: number; unpaidLeaveDays: number; tripDays: number; otWeekday: number; otRestday: number; otHoliday: number;
}
interface My {
  period: string; today: string; group: Group | null; punches: { id: string; punchAt: string; source: string }[]; summary: Summary | null; days: DayRow[];
}
interface PunchResult { id: string; punchAt: string; source: string; duplicate: boolean }

/** 取浏览器位置(Promise 包装);用户拒绝 / 超时抛错 */
const locate = () => new Promise<GeolocationPosition>((resolve, reject) => {
  if (!navigator.geolocation) { reject(new Error('unsupported')); return; }
  navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
});

export default function MyAttendancePage() {
  const { t, i18n } = useTranslation();
  const { message } = App.useApp();
  const [month, setMonth] = useState<Dayjs>(dayjs());
  const [busy, setBusy] = useState(false);
  const period = month.format('YYYY-MM');
  const my = useApi(() => api<My>('/attendance/my', { query: { period } }), [period]);
  const d = my.data;
  const g = d?.group ?? null;
  const hm = (iso: string) => dayjs(iso).format('HH:mm:ss');

  const punch = async () => {
    setBusy(true);
    try {
      let body: { lat?: number; lng?: number } = {};
      if (g?.requireLocation) {
        try {
          const pos = await locate();
          body = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        } catch (e) {
          message.error(t((e as Error).message === 'unsupported' ? 'attendance.geoUnsupported' : 'attendance.geoDenied'));
          return;
        }
      }
      const r = await api<PunchResult>('/attendance/punch', { method: 'POST', body });
      if (r.duplicate) message.info(t('attendance.punchDup', { time: hm(r.punchAt) }));
      else message.success(t('attendance.punchOk', { time: hm(r.punchAt) }));
      void my.reload();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  const cols: ColumnsType<DayRow> = [
    { title: t('attendance.date'), dataIndex: 'date', width: 110 },
    { title: t('attendance.weekday'), dataIndex: 'date', key: 'wd', width: 80, render: (v: string) => t(`attendance.wd.${isoWeekday(v)}`) },
    { title: t('attendance.status'), key: 'status', width: 120, render: (_, r) => <Tag color={statusColor(r.kind === 'na' ? 'na' : r.status)}>{t(`attendance.st.${statusKey(r)}`)}</Tag> },
    { title: t('attendance.firstIn'), dataIndex: 'firstIn', width: 90, render: (v: string | null) => v ?? '—' },
    { title: t('attendance.lastOut'), dataIndex: 'lastOut', width: 90, render: (v: string | null) => v ?? '—' },
    { title: t('attendance.lateMin'), dataIndex: 'lateMinutes', width: 90, align: 'right', render: (v: number) => v || '' },
    { title: t('attendance.earlyMin'), dataIndex: 'earlyMinutes', width: 90, align: 'right', render: (v: number) => v || '' },
    { title: t('attendance.remark'), key: 'remark', render: (_, r) => [r.missing ? t('attendance.missing') : '', r.absentDays ? `${t('attendance.absent')} ${r.absentDays}` : '', r.paidLeaveDays + r.unpaidLeaveDays ? `${t('attendance.paidLeave')}/${t('attendance.unpaidLeave')} ${r.paidLeaveDays}/${r.unpaidLeaveDays}` : '', r.tripDays ? `${t('attendance.trip')} ${r.tripDays}` : ''].filter(Boolean).join(' · ') },
  ];

  const s = d?.summary;
  return (
    <Space orientation="vertical" style={{ width: '100%' }} size="middle">
      <Card size="small" title={t('attendance.myTitle')} loading={my.loading && !d}>
        {!g ? (
          <Alert type="info" showIcon title={t('attendance.noGroup')} />
        ) : (
          <Space size="large" align="start" wrap>
            <Space orientation="vertical" align="center">
              <Button
                type="primary" shape="circle" loading={busy} disabled={!g.allowWeb} onClick={punch}
                style={{ width: 150, height: 150, fontSize: 26, boxShadow: '0 4px 14px rgba(22,119,255,.35)' }}
              >
                {busy ? t('attendance.punching') : t('attendance.punchBtn')}
              </Button>
              {!g.allowWeb && <Typography.Text type="warning" style={{ maxWidth: 240, textAlign: 'center' }}>{t('attendance.webOff')}</Typography.Text>}
            </Space>
            <Space orientation="vertical" size="small" style={{ minWidth: 280 }}>
              <Descriptions size="small" column={1}>
                <Descriptions.Item label={t('attendance.groupLabel')}>{i18n.language.startsWith('zh') ? g.nameZh : g.nameEn || g.nameZh}</Descriptions.Item>
                <Descriptions.Item label={t('attendance.shift')}>{g.workStart} - {g.workEnd}</Descriptions.Item>
                <Descriptions.Item label={t('attendance.workDays')}>{g.workDays.map((x) => t(`attendance.wd.${x}`)).join(' ')}</Descriptions.Item>
              </Descriptions>
              {g.requireLocation && <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('attendance.needLocation', { radius: g.radiusM })}</Typography.Text>}
              <div>
                <Typography.Text strong>{t('attendance.todayPunches')}({d?.today})</Typography.Text>
                <div style={{ marginTop: 4 }}>
                  {d?.punches.length ? (
                    <Space wrap size={[4, 4]}>{d.punches.map((p) => <Tag key={p.id} color="blue">{hm(p.punchAt)} · {t(`attendance.src.${p.source}`, { defaultValue: p.source })}</Tag>)}</Space>
                  ) : <Typography.Text type="secondary">{t('attendance.noPunchToday')}</Typography.Text>}
                </div>
              </div>
            </Space>
          </Space>
        )}
      </Card>
      {g && (
        <Card
          size="small" title={t('attendance.daily')}
          extra={<Space><span>{t('attendance.month')}</span><DatePicker picker="month" size="small" value={month} allowClear={false} onChange={(v) => v && setMonth(v)} /></Space>}
        >
          {s && (
            <Space size="large" wrap style={{ marginBottom: 12 }}>
              <Statistic title={t('attendance.should')} value={s.shouldDays} suffix={t('attendance.days')} />
              <Statistic title={t('attendance.actual')} value={s.actualDays} suffix={t('attendance.days')} />
              <Statistic title={t('attendance.late')} value={s.lateCount} valueStyle={{ color: s.lateCount ? '#d46b08' : undefined }} />
              <Statistic title={t('attendance.early')} value={s.earlyCount} valueStyle={{ color: s.earlyCount ? '#d46b08' : undefined }} />
              <Statistic title={t('attendance.missing')} value={s.missingCount} valueStyle={{ color: s.missingCount ? '#d4b106' : undefined }} />
              <Statistic title={t('attendance.absent')} value={s.absentDays} suffix={t('attendance.days')} valueStyle={{ color: s.absentDays ? '#cf1322' : undefined }} />
              <Statistic title={t('attendance.paidLeave')} value={s.paidLeaveDays} suffix={t('attendance.days')} />
              <Statistic title={t('attendance.unpaidLeave')} value={s.unpaidLeaveDays} suffix={t('attendance.days')} />
              <Statistic title={t('attendance.trip')} value={s.tripDays} suffix={t('attendance.days')} />
            </Space>
          )}
          <Table<DayRow> size="small" rowKey="date" loading={my.loading} dataSource={d?.days} columns={cols} pagination={false} scroll={{ x: 800 }}
            rowClassName={(r) => (r.kind === 'rest' || r.kind === 'holiday' ? 'opacity-70' : '')} />
        </Card>
      )}
    </Space>
  );
}
