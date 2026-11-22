// 表情面板:写死一组工作中常用的 Unicode 表情,8 列网格;点击只回调,不自动关闭
import { useTranslation } from 'react-i18next';

const EMOJIS = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎',
  '🤔', '😅', '😭', '😡', '😴', '🤯', '😬', '🙄',
  '👍', '👎', '👏', '🙏', '💪', '🤝', '👌', '✌️',
  '🎉', '🔥', '❤️', '💔', '✅', '❌', '⚠️', '❓',
  '📌', '📎', '📷', '📄', '📅', '⏰', '💰', '📈',
  '📉', '🚀', '⭐', '💡', '📢', '📞', '✉️', '🔒',
  '🎁', '☕', '🍚', '🌟', '👀', '🙌', '🤞', '😉',
  '🥳', '😌', '😢', '😱', '🤗', '💯', '🔔', '🏆',
];

export function EmojiPanel({ onPick }: { onPick: (emoji: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(8, 1fr)', gap: 2, width: 288 }}>
      {EMOJIS.map((e) => (
        <button
          key={e} type="button" aria-label={e} title={t('imx.emoji')}
          // 阻止按下时抢走输入框焦点,插入后光标仍在输入框
          onMouseDown={(ev) => ev.preventDefault()} onClick={() => onPick(e)}
          className="erp-app-tile" style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 20, lineHeight: '32px', height: 32, borderRadius: 4, padding: 0 }}
        >
          {e}
        </button>
      ))}
    </div>
  );
}
