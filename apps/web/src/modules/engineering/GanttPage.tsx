// 进度甘特图:项目当前执行计划的任务条。灰条 = 计划工期,绿色 = 实际完成 %,红色竖线 = 今天;
// 任务完成 % 落后于截至今天的计划 % 超过 10 个百分点时任务名标红。纯 HTML/CSS 绘制,不依赖图表库。
import { BarChartOutlined } from '@ant-design/icons';
import { Card, Empty, Select, Space, Spin, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';

interface Task {
  id: string; wbsCode: string | null; name: string; planStart: string; planEnd: string; weight: number;
  actualPct: number; actualStart: string | null; actualEnd: string | null; plannedPct: number;
}
interface Schedule { planId: string; docNo: string; version: string | null; planStart: string; planEnd: string; planned: number; actual: number; tasks: Task[] }

const LABEL_W = 260;
const ROW_H = 34;

export default function GanttPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const md = useMasterdata();
  const [params, setParams] = useSearchParams();
  const [projectId, setProjectId] = useState<string | undefined>(params.get('project') ?? undefined);
  const { data, loading } = useApi(() => (projectId ? api<Schedule | null>(`/eng/projects/${projectId}/schedule`) : Promise.resolve(null)), [projectId]);

  const engProjects = (md?.projects ?? []).filter((p) => p.kind !== 'trade');

  const render = (s: Schedule) => {
    // 时间轴:计划起止前后各留半个月
    const start = dayjs(s.planStart).startOf('month');
    const end = dayjs(s.planEnd).endOf('month');
    const span = end.diff(start, 'day') + 1;
    const pos = (d: string | dayjs.Dayjs) => `${(dayjs(d).diff(start, 'day') / span) * 100}%`;
    const width = (a: string, b: string) => `${((dayjs(b).diff(dayjs(a), 'day') + 1) / span) * 100}%`;
    const months: dayjs.Dayjs[] = [];
    for (let m = start; m.isBefore(end); m = m.add(1, 'month')) months.push(m);
    const today = dayjs();
    const todayIn = !today.isBefore(start) && !today.isAfter(end);

    return (
      <div style={{ overflowX: 'auto' }}>
        <div style={{ minWidth: LABEL_W + Math.max(600, months.length * 70) }}>
          {/* 月份刻度 */}
          <div className="flex" style={{ borderBottom: '1px solid var(--ant-color-border, #d9d9d9)' }}>
            <div style={{ width: LABEL_W, flex: 'none' }} className="text-xs text-gray-500 px-2 py-1">{t('gantt.task')}</div>
            <div className="relative flex-1" style={{ height: 24 }}>
              {months.map((m) => (
                <div key={m.format('YYYY-MM')} className="absolute text-xs text-gray-500" style={{ left: pos(m), top: 4, paddingLeft: 4, borderLeft: '1px solid #f0f0f0', height: 20 }}>
                  {m.format(m.month() === 0 || m.isSame(start) ? 'YYYY-MM' : 'MM')}
                </div>
              ))}
            </div>
          </div>
          {s.tasks.map((k) => {
            const behind = k.plannedPct - k.actualPct > 10;
            return (
              <div key={k.id} className="flex items-center" style={{ height: ROW_H, borderBottom: '1px solid #f5f5f5' }}>
                <div style={{ width: LABEL_W, flex: 'none' }} className="px-2 truncate">
                  <span className="text-gray-400 mr-1">{k.wbsCode}</span>
                  <span style={{ color: behind ? '#f5222d' : undefined }}>{k.name}</span>
                  <span className="text-gray-400 ml-1 text-xs">({k.weight}%)</span>
                </div>
                <div className="relative flex-1" style={{ height: ROW_H }}>
                  {months.map((m) => <div key={m.format('YYYY-MM')} className="absolute" style={{ left: pos(m), top: 0, bottom: 0, borderLeft: '1px solid #fafafa' }} />)}
                  <Tooltip
                    title={(
                      <div>
                        <div>{t('gantt.plan')}:{k.planStart} ~ {k.planEnd}</div>
                        <div>{t('gantt.actual')}:{k.actualStart ?? '—'} ~ {k.actualEnd ?? '—'}</div>
                        <div>{t('gantt.done')}:{k.actualPct}% / {t('gantt.shouldBe')} {k.plannedPct}%</div>
                      </div>
                    )}
                  >
                    <div
                      className="absolute" role="img" aria-label={`${k.name} ${k.actualPct}%`}
                      style={{ left: pos(k.planStart), width: width(k.planStart, k.planEnd), top: 9, height: 16, background: '#e6e6e6', borderRadius: 3, overflow: 'hidden' }}
                    >
                      <div style={{ width: `${Math.min(100, k.actualPct)}%`, height: '100%', background: behind ? '#ff7875' : '#52c41a' }} />
                    </div>
                  </Tooltip>
                </div>
              </div>
            );
          })}
          {/* 今天 */}
          {todayIn && (
            <div className="flex" style={{ position: 'relative', height: 0 }}>
              <div style={{ width: LABEL_W, flex: 'none' }} />
              <div className="relative flex-1">
                <div style={{ position: 'absolute', left: pos(today), bottom: 0, height: ROW_H * s.tasks.length + 24, borderLeft: '2px solid #f5222d', opacity: 0.6 }} title={t('gantt.today')} />
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <Card
      size="small"
      title={<span><BarChartOutlined /> {t('menu.gantt')}</span>}
      extra={(
        <Select
          showSearch optionFilterProp="label" placeholder={t('eng.pickProject')} style={{ width: 360 }} value={projectId}
          onChange={(v) => { setProjectId(v); setParams({ project: v }); }}
          options={engProjects.map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }))}
        />
      )}
    >
      {!projectId ? <Empty description={t('eng.pickProject')} /> : loading ? <Spin /> : !data ? <Empty description={t('gantt.noPlan')} /> : (
        <>
          <Space className="mb-3" wrap>
            <Typography.Link onClick={() => navigate(`/biz/schedule_plan/${data.planId}`)}>{data.docNo}</Typography.Link>
            {data.version && <Tag>{data.version}</Tag>}
            <span>{data.planStart} ~ {data.planEnd}</span>
            <Tag color="blue">{t('gantt.plannedToDate')} {data.planned.toFixed(1)}%</Tag>
            <Tag color={data.planned - data.actual > 5 ? 'red' : 'green'}>{t('gantt.actual')} {data.actual.toFixed(1)}%</Tag>
          </Space>
          {render(data)}
          <Typography.Paragraph type="secondary" className="mt-3" style={{ fontSize: 12 }}>{t('gantt.legend')}</Typography.Paragraph>
        </>
      )}
    </Card>
  );
}
