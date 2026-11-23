// 上线体检:逐项显示 通过 / 警告 / 未通过 与处理办法(数据维护页顶部)
import { CheckCircleFilled, CloseCircleFilled, ExclamationCircleFilled, ReloadOutlined } from '@ant-design/icons';
import { Button, Card, Progress, Table, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { useApi } from '../../utils/useApi';

interface Check { group: string; item: string; level: 'ok' | 'warn' | 'fail'; detail: string; fix?: string }

const ICON = {
  ok: <CheckCircleFilled style={{ color: '#52c41a' }} />,
  warn: <ExclamationCircleFilled style={{ color: '#faad14' }} />,
  fail: <CloseCircleFilled style={{ color: '#ff4d4f' }} />,
};

export function GoLiveCheck() {
  const { t } = useTranslation();
  const { data, loading, reload } = useApi(() => api<Check[]>('/system/maintenance/golive-check'), []);
  const list = data ?? [];
  const ok = list.filter((c) => c.level === 'ok').length;
  const fail = list.filter((c) => c.level === 'fail').length;
  const warn = list.filter((c) => c.level === 'warn').length;
  return (
    <Card size="small" className="mb-3" title={t('golive.title')} loading={loading && !data}
      extra={<Button size="small" icon={<ReloadOutlined />} onClick={() => reload()}>{t('golive.recheck')}</Button>}>
      <div className="flex items-center gap-4 mb-2 flex-wrap">
        <Progress type="circle" size={56} percent={list.length ? Math.round((ok / list.length) * 100) : 0} status={fail ? 'exception' : undefined} />
        <Typography.Text>{t('golive.summary', { ok, warn, fail })}</Typography.Text>
        {fail > 0 && <Tag color="error">{t('golive.notReady')}</Tag>}
        {!fail && warn > 0 && <Tag color="warning">{t('golive.almost')}</Tag>}
        {!fail && !warn && list.length > 0 && <Tag color="success">{t('golive.ready')}</Tag>}
      </div>
      <Table size="small" rowKey={(r) => `${r.group}-${r.item}`} pagination={false} dataSource={[...list].sort((a, b) => ['fail', 'warn', 'ok'].indexOf(a.level) - ['fail', 'warn', 'ok'].indexOf(b.level))}
        columns={[
          { title: '', width: 36, render: (_, r) => ICON[r.level] },
          { title: t('golive.group'), dataIndex: 'group', width: 70 },
          { title: t('golive.item'), dataIndex: 'item', width: 140 },
          { title: t('golive.detail'), dataIndex: 'detail' },
          { title: t('golive.fix'), dataIndex: 'fix', render: (v: string, r) => (r.level === 'ok' ? '' : <Typography.Text type="secondary" style={{ fontSize: 12 }}>{v}</Typography.Text>) },
        ]} />
    </Card>
  );
}
