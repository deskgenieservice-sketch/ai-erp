// 智能助手悬浮按钮:贴在屏幕右边缘,可上下拖动到任意位置(记住位置)。
// 按钮下方有「隐藏」开关:隐藏后缩进右边缘,只露出一小截,点一下即弹出;展开时单击按钮打开助手。
import { LeftOutlined, RightOutlined, RobotOutlined } from '@ant-design/icons';
import { Tooltip } from 'antd';
import { KeyboardEvent, PointerEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMobile } from '../utils/useMobile';
import { openAiAssistant } from './AiAssistant';

const POS_KEY = 'erp_ai_float_y';
const HIDE_KEY = 'erp_ai_float_hidden';
const TOP_MIN = 60; // 顶栏下方
const GAP = 8;
const SHOWN_H = 82; // 按钮 56 + 隐藏开关 22 + 间距
const HIDDEN_H = 48;
const STEP = 16;

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 无痕模式等 */ } };

export function AiFloat() {
  const { t } = useTranslation();
  const [hidden, setHidden] = useState(() => read(HIDE_KEY) === '1');
  const [viewH, setViewH] = useState(() => window.innerHeight);
  const [top, setTop] = useState(() => {
    const v = Number(read(POS_KEY));
    return Number.isFinite(v) && v > 0 ? v : Math.round(window.innerHeight * 0.55);
  });
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ y: number; t: number; moved: boolean } | null>(null);
  const suppress = useRef(false);

  useEffect(() => {
    const onResize = () => setViewH(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const h = hidden ? HIDDEN_H : SHOWN_H;
  // 手机上不能压住底部图标栏(高度含安全区,按实际渲染量)
  const mobile = useMobile();
  const barH = mobile ? (document.querySelector('.erp-bottom-bar')?.getBoundingClientRect().height ?? 64) : 0;
  const clamp = (v: number) => Math.max(TOP_MIN, Math.min(v, viewH - h - GAP - barH));
  const shown = clamp(top);

  // 拖动:移动超过 4px 视为拖动,松开不触发点击
  const onDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    suppress.current = false;
    drag.current = { y: e.clientY, t: shown, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) <= 4) return;
    if (!d.moved) { d.moved = true; setDragging(true); }
    setTop(clamp(d.t + dy));
  };
  const onUp = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d?.moved) {
      suppress.current = true;
      setDragging(false);
      write(POS_KEY, String(Math.round(clamp(d.t + (e.clientY - d.y)))));
    }
  };
  const clickOr = (fn: () => void) => () => {
    if (suppress.current) { suppress.current = false; return; }
    fn();
  };
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const next = clamp(shown + (e.key === 'ArrowUp' ? -STEP : STEP));
    setTop(next);
    write(POS_KEY, String(next));
  };
  const setHide = (v: boolean) => { setHidden(v); write(HIDE_KEY, v ? '1' : '0'); };
  const dragProps = { onPointerDown: onDown, onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp, onKeyDown: onKey };

  if (hidden) {
    // 隐藏:右边缘露出一小截,点一下弹出(也可上下拖动)
    return (
      <Tooltip title={t('nav.aiShow')} placement="left" mouseEnterDelay={0.4}>
        <button
          type="button" aria-label={t('nav.aiShow')} className="erp-ai-tab erp-no-print erp-ai-dock" data-dragging={dragging ? '1' : undefined}
          {...dragProps} onClick={clickOr(() => setHide(false))}
          style={{ position: 'fixed', right: 0, top: shown, zIndex: 900, width: 16, height: HIDDEN_H }}
        >
          <LeftOutlined style={{ fontSize: 10 }} />
        </button>
      </Tooltip>
    );
  }

  return (
    <div className="erp-no-print erp-ai-dock" style={{ position: 'fixed', right: 0, top: shown, zIndex: 900, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
      <Tooltip title={t('nav.aiAssistantTip')} placement="left" mouseEnterDelay={0.6}>
        <button
          type="button" aria-label={t('nav.aiAssistantTip')} className="erp-ai-float" data-dragging={dragging ? '1' : undefined}
          {...dragProps} onClick={clickOr(openAiAssistant)}
          style={{ width: 52, height: 56 }}
        >
          <RobotOutlined style={{ fontSize: 20 }} />
          <span style={{ fontSize: 12, lineHeight: 1.2 }}>{t('nav.aiAssistant')}</span>
        </button>
      </Tooltip>
      {/* 隐藏开关 */}
      <Tooltip title={t('nav.aiHide')} placement="left" mouseEnterDelay={0.4}>
        <button type="button" aria-label={t('nav.aiHide')} className="erp-ai-hide" onClick={() => setHide(true)} style={{ width: 28, height: 22 }}>
          <RightOutlined style={{ fontSize: 10 }} />
        </button>
      </Tooltip>
    </div>
  );
}
