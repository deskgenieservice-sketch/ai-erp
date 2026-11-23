// 期初库存导入:选择期初日期 → 下载模板 → 上传 Excel → 显示导入结果与出错行
import { DownloadOutlined, InboxOutlined } from '@ant-design/icons';
import { Alert, App, Button, DatePicker, Modal, Space, Table, Typography, Upload } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, download, upload } from '../../api/client';
import { money } from '../../utils/format';

interface Result { created: number; skipped: number; total: number; date: string; errors: { row: number; message: string }[] }

export function OpeningModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [date, setDate] = useState(dayjs().subtract(1, 'day'));
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const run = async (file: File) => {
    setBusy(true);
    try {
      setRes(await upload<Result>(`/trade/stock/opening?date=${date.format('YYYY-MM-DD')}`, file));
      onDone();
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
    return false;
  };
  return (
    <Modal title={t('opening.title')} open={open} onCancel={() => { setRes(null); onClose(); }} footer={null} width={640} destroyOnHidden>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('opening.hint')}</Typography.Paragraph>
      <Space className="mb-3" wrap>
        <span>{t('opening.date')}</span>
        <DatePicker allowClear={false} value={date} onChange={(d) => d && setDate(d)} />
        <Button icon={<DownloadOutlined />} onClick={() => download('/trade/stock/opening/template', t('opening.tplFile')).catch((e) => message.error((e as ApiError).message))}>{t('opening.template')}</Button>
      </Space>
      <Upload.Dragger accept=".xlsx" showUploadList={false} beforeUpload={run} disabled={busy}>
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p>{busy ? t('opening.running') : t('opening.drop')}</p>
      </Upload.Dragger>
      {res && (
        <div className="mt-3">
          <Alert type={res.errors.length ? 'warning' : 'success'} showIcon
            title={t('opening.summary', { c: res.created, s: res.skipped, amt: money(res.total), date: res.date, e: res.errors.length })}
            description={t('opening.glHint')} />
          {res.errors.length > 0 && (
            <Table className="mt-2" size="small" rowKey={(r) => `${r.row}-${r.message}`} pagination={false} scroll={{ y: 220 }} dataSource={res.errors}
              columns={[{ title: t('bulk.row'), dataIndex: 'row', width: 70 }, { title: t('bulk.problem'), dataIndex: 'message' }]} />
          )}
        </div>
      )}
    </Modal>
  );
}
