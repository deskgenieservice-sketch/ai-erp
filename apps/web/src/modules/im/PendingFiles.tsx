// 待发送文件列表(像微信输入框里的文件):图片显示缩略图,其他文件显示类型图标 + 文件名 + 大小
import { CloseCircleFilled } from '@ant-design/icons';
import { theme } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fileIconOf } from './fileLink';
import { fmtSize } from './types';

export interface PendingFile { key: string; file: File }

function Thumb({ file }: { file: File }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setSrc(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return <img src={src} alt={file.name} style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 6, display: 'block' }} />;
}

export function PendingFiles({ items, disabled, onRemove }: { items: PendingFile[]; disabled: boolean; onRemove: (key: string) => void }) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap gap-2 mb-2">
      {items.map(({ key, file }) => {
        const isImg = file.type.startsWith('image/');
        const { Icon, color } = fileIconOf(file.name, file.type);
        return (
          <div key={key} className="relative" style={{ border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 8, background: '#fff', padding: isImg ? 3 : '6px 10px', maxWidth: 200 }}>
            {isImg ? <Thumb file={file} /> : (
              <div className="flex items-center gap-2">
                <Icon style={{ fontSize: 28, color }} />
                <div className="min-w-0">
                  <div className="truncate text-xs" style={{ maxWidth: 120 }}>{file.name}</div>
                  <div className="text-xs" style={{ color: token.colorTextTertiary }}>{fmtSize(file.size)}</div>
                </div>
              </div>
            )}
            <button
              type="button" aria-label={t('imx.removeFile')} disabled={disabled} onClick={() => onRemove(key)}
              className="absolute" style={{ top: -7, right: -7, border: 'none', background: '#fff', borderRadius: '50%', padding: 0, lineHeight: 1, cursor: disabled ? 'not-allowed' : 'pointer', color: token.colorTextTertiary }}
            >
              <CloseCircleFilled style={{ fontSize: 16 }} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
