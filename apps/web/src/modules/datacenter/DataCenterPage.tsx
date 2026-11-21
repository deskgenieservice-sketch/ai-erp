// 数据中心:全公司汇总统计(权限 data:center),页签式
// 我的报表「打开」时把保存的 config 作为 initial 传给对应页签(换 key 重建),从而带上筛选
import { Alert, Button, Card, Tabs } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import AiTab from './AiTab';
import AsOfTab from './AsOfTab';
import EfficiencyTab from './EfficiencyTab';
import EventsTab from './EventsTab';
import HrTab from './HrTab';
import OverviewTab from './OverviewTab';
import ReportsTab, { Report } from './ReportsTab';

export default function DataCenterPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [tab, setTab] = useState('overview');
  // 打开的报表:换一次 key 让对应页签用保存的筛选重新初始化
  const [preset, setPreset] = useState<{ key: number; cfg: Record<string, unknown> }>({ key: 0, cfg: {} });

  const openReport = (r: Report) => {
    if (r.kind === 'ledger') return navigate('/contracts/ledger');
    if (r.kind === 'ask') return navigate('/ask');
    setPreset((p) => ({ key: p.key + 1, cfg: r.config ?? {} }));
    setTab(r.kind);
  };

  const cfg = preset.cfg as never;
  const k = `${preset.key}`;
  return (
    <Card size="small">
      <Tabs
        activeKey={tab} onChange={setTab} destroyOnHidden
        items={[
          { key: 'overview', label: t('p6.tabOverview'), children: <OverviewTab /> },
          { key: 'events', label: t('p6.tabEvents'), children: <EventsTab key={k} initial={tab === 'events' ? cfg : undefined} /> },
          { key: 'asof', label: t('p6.tabAsOf'), children: <AsOfTab key={k} initial={tab === 'asof' ? cfg : undefined} /> },
          { key: 'efficiency', label: t('p6.tabEfficiency'), children: <EfficiencyTab key={k} initial={tab === 'efficiency' ? cfg : undefined} /> },
          { key: 'hr', label: t('p6.tabHr'), children: <HrTab /> },
          { key: 'ai', label: t('p6.tabAi'), children: <AiTab key={k} initial={tab === 'ai' ? cfg : undefined} /> },
          { key: 'reports', label: t('p6.tabReports'), children: <ReportsTab onOpen={openReport} /> },
          {
            key: 'self', label: t('p6.tabSelf'), children: (
              <div>
                <Alert type="info" showIcon className="mb-3" message={t('p6.selfTip')} />
                <div className="flex flex-wrap gap-2">
                  <Button type="primary" onClick={() => navigate('/ask')}>{t('p6.openAsk')}</Button>
                  <Button onClick={() => navigate('/contracts/ledger')}>{t('p6.openLedger')}</Button>
                </div>
              </div>
            ),
          },
        ]}
      />
    </Card>
  );
}
