// 双语名称输入:只显示当前界面语言的输入框,另一种语言在离开输入框时自动 AI 翻译补齐。
// 译文显示在输入框下方一行小字,点开可手动修改或重新翻译。
// AI 不可用(未配置 / 超时)时另一种语言暂用原文,并标「未翻译」提醒,不挡保存。
import { EditOutlined, LoadingOutlined, SyncOutlined, WarningOutlined } from '@ant-design/icons';
import { Button, Input, Popover, Space, theme, Tooltip } from 'antd';
import type { InputProps } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';

export interface BilingualValue { zh: string; en: string }

export function BilingualInput({ zh, en, onChange, maxZh = 40, maxEn = 80, placeholder, status, optional, ariaLabel }: {
  zh: string;
  en: string;
  onChange: (v: BilingualValue) => void;
  maxZh?: number;
  maxEn?: number;
  placeholder?: string;
  status?: InputProps['status'];
  /** 可留空的字段(如按钮文字):清空主语言时一并清空另一种 */
  optional?: boolean;
  ariaLabel?: string;
}) {
  const { t, i18n } = useTranslation();
  const { token } = theme.useToken();
  const isEn = i18n.language === 'en-US';
  const primary = isEn ? en : zh;
  const other = isEn ? zh : en;
  const otherLang = isEn ? 'zh-CN' : 'en-US';

  // 用 ref 拿最新值:翻译是异步的,回来时以当前值为准
  const latest = useRef({ zh, en });
  useEffect(() => { latest.current = { zh, en }; }, [zh, en]);
  const focusValue = useRef(primary);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [editOther, setEditOther] = useState(other);

  const emit = (p: string, o: string) => onChange(isEn ? { zh: o, en: p } : { zh: p, en: o });

  const translate = async (source: string) => {
    const text = source.trim();
    if (!text) return;
    setBusy(true);
    try {
      const r = await api<{ text: string }>('/ai/translate', { method: 'POST', body: { text, to: otherLang, short: true } });
      const cur = isEn ? latest.current.en : latest.current.zh;
      // 翻译期间用户又改了原文:丢弃这次结果(离开输入框时会再翻)
      if (cur.trim() !== text) return;
      const out = r.text.trim().slice(0, isEn ? maxZh : maxEn);
      emit(cur, out || text);
    } catch {
      // AI 不可用:暂用原文,界面上标「未翻译」
      const cur = isEn ? latest.current.en : latest.current.zh;
      if (cur.trim() === text) emit(cur, text.slice(0, isEn ? maxZh : maxEn));
    } finally {
      setBusy(false);
    }
  };

  const onBlur = () => {
    const p = primary.trim();
    if (!p) { if (optional && other) emit('', ''); return; }
    // 原文改过,或另一种语言还空着 / 还是未翻译的原文 → 重新翻译
    if (p !== focusValue.current.trim() || !other.trim() || other.trim() === p) void translate(p);
  };

  // 两种语言一模一样:多半是 AI 不可用时暂用的原文
  const untranslated = !!primary.trim() && other.trim() === primary.trim();
  const otherTag = isEn ? '中' : 'EN';

  const editor = (
    <div style={{ width: 280 }}>
      <Input
        autoFocus value={editOther} maxLength={isEn ? maxZh : maxEn} placeholder={t('bi.otherPh')}
        onChange={(e) => setEditOther(e.target.value)}
        onPressEnter={() => { emit(primary, editOther.trim()); setOpen(false); }}
      />
      <Space className="mt-2" style={{ width: '100%', justifyContent: 'space-between' }}>
        <Button size="small" icon={<SyncOutlined />} disabled={!primary.trim() || busy} onClick={() => { setOpen(false); void translate(primary); }}>{t('bi.retranslate')}</Button>
        <Space size={4}>
          <Button size="small" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
          <Button size="small" type="primary" onClick={() => { emit(primary, editOther.trim()); setOpen(false); }}>{t('common.ok')}</Button>
        </Space>
      </Space>
    </div>
  );

  return (
    <div>
      <Input
        value={primary} maxLength={isEn ? maxEn : maxZh} placeholder={placeholder} status={status} aria-label={ariaLabel}
        suffix={busy ? <LoadingOutlined style={{ color: token.colorTextTertiary }} /> : <span />}
        onFocus={() => { focusValue.current = primary; }}
        onChange={(e) => emit(e.target.value, other)}
        onBlur={onBlur}
      />
      {(other || busy) && (
        <Popover open={open} onOpenChange={(v) => { setOpen(v); if (v) setEditOther(other); }} trigger="click" content={editor} placement="bottomLeft">
          <button
            type="button" aria-label={t('bi.editOther')}
            className="mt-1 inline-flex items-center gap-1 max-w-full"
            style={{ fontSize: 12, color: token.colorTextTertiary, background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left' }}
          >
            <span style={{ fontSize: 10, padding: '0 4px', borderRadius: 3, border: `1px solid ${token.colorBorder}`, flex: 'none' }}>{otherTag}</span>
            {busy ? <span>{t('bi.translating')}</span> : <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{other}</span>}
            {!busy && untranslated && <Tooltip title={t('bi.untranslatedTip')}><WarningOutlined style={{ color: token.colorWarning }} /></Tooltip>}
            {!busy && <EditOutlined style={{ flex: 'none' }} />}
          </button>
        </Popover>
      )}
    </div>
  );
}
