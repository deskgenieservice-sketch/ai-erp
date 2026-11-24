// ============================================================
// 手机上全系统弹窗的「下拉关闭」手势(弹窗在手机上统一显示为底部面板,样式见 index.css)
// - 只在面板顶部 48px(拖拽条与标题区)按下才算拖动,避免和面板内容滚动冲突
// - 跟手下移;松开时下拉超过 100px 或快速下滑就关闭,否则弹回
// - 关闭走弹窗自己的关闭按钮(.ant-modal-close / .ant-drawer-close),因此必须操作的确认框(没有关闭按钮)只会弹回
// 全局挂一次(MainLayout),各页面的 34 处弹窗不用改
// ============================================================
import { useEffect } from 'react';

const HANDLE_ZONE = 48;
const CLOSE_DISTANCE = 100;

export function useSheetGestures(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let drag: { el: HTMLElement; sheet: HTMLElement; y: number; t: number; dy: number } | null = null;

    const onStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      const sheet = target?.closest<HTMLElement>('.ant-modal-container, .ant-modal-content, .ant-drawer-bottom .ant-drawer-content-wrapper');
      if (!sheet) return;
      const top = sheet.getBoundingClientRect().top;
      const y = e.touches[0].clientY;
      if (y - top > HANDLE_ZONE) return;
      // 整个面板一起移动:弹窗移动 .ant-modal,抽屉移动其外层
      const el = sheet.closest<HTMLElement>('.ant-modal') ?? sheet;
      drag = { el, sheet, y, t: Date.now(), dy: 0 };
      el.style.transition = 'none';
    };
    const onMove = (e: TouchEvent) => {
      if (!drag) return;
      drag.dy = Math.max(0, e.touches[0].clientY - drag.y);
      drag.el.style.transform = `translateY(${drag.dy}px)`;
      if (drag.dy > 4 && e.cancelable) e.preventDefault();
    };
    const onEnd = () => {
      if (!drag) return;
      const { el, sheet, dy, t } = drag;
      drag = null;
      const close = dy > CLOSE_DISTANCE || (dy > 30 && Date.now() - t < 250);
      const btn = close ? (sheet.closest('.ant-modal, .ant-drawer')?.querySelector<HTMLElement>('.ant-modal-close, .ant-drawer-close')) : null;
      el.style.transition = '';
      if (btn) {
        btn.click();
        // 关闭动画从当前位置继续向下;动画结束后清掉位移(弹窗 DOM 会复用,不清下次打开会停在半路)
        window.setTimeout(() => { el.style.transform = ''; }, 400);
        return;
      }
      el.style.transform = '';
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd);
    document.addEventListener('touchcancel', onEnd);
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onEnd);
    };
  }, [enabled]);
}
