// 聊天文件链接:带内存缓存与并发去重;按文件类型给图标与颜色
import { FileExcelOutlined, FileImageOutlined, FileOutlined, FilePdfOutlined, FilePptOutlined, FileTextOutlined, FileWordOutlined, FileZipOutlined, PlayCircleOutlined, SoundOutlined } from '@ant-design/icons';
import type { ComponentType } from 'react';
import { api } from '../../api/client';

export interface FileLink { url: string; download: string; mime: string; fileName: string; inline: boolean }

// 后端链接 10 分钟有效,这里 9 分钟就弃用
const TTL = 9 * 60 * 1000;
const cache = new Map<string, { at: number; link: FileLink }>();
const pending = new Map<string, Promise<FileLink>>();

/** 同步读缓存(拖拽时需要同步拿到地址) */
export function peekFileLink(id: string): FileLink | undefined {
  const hit = cache.get(id);
  return hit && Date.now() - hit.at < TTL ? hit.link : undefined;
}

export function getFileLink(id: string): Promise<FileLink> {
  const hit = peekFileLink(id);
  if (hit) return Promise.resolve(hit);
  const running = pending.get(id);
  if (running) return running;
  const p = api<FileLink>(`/attachments/${id}/link`, { method: 'POST', body: {} })
    .then((link) => { cache.set(id, { at: Date.now(), link }); return link; })
    .finally(() => pending.delete(id));
  pending.set(id, p);
  return p;
}

export interface FileIcon { Icon: ComponentType<{ style?: React.CSSProperties }>; color: string }

export function fileIconOf(fileName: string, mime = ''): FileIcon {
  const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
  if (mime === 'application/pdf' || ext === 'pdf') return { Icon: FilePdfOutlined, color: '#e5483f' };
  if (['doc', 'docx', 'wps', 'rtf'].includes(ext)) return { Icon: FileWordOutlined, color: '#2b6fd6' };
  if (['xls', 'xlsx', 'csv', 'et'].includes(ext)) return { Icon: FileExcelOutlined, color: '#1f9d55' };
  if (['ppt', 'pptx', 'dps'].includes(ext)) return { Icon: FilePptOutlined, color: '#e8812a' };
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return { Icon: FileZipOutlined, color: '#b58b2a' };
  if (mime.startsWith('image/')) return { Icon: FileImageOutlined, color: '#13a8a8' };
  if (mime.startsWith('audio/')) return { Icon: SoundOutlined, color: '#8c5ad6' };
  if (mime.startsWith('video/')) return { Icon: PlayCircleOutlined, color: '#8c5ad6' };
  if (mime.startsWith('text/') || ['txt', 'md', 'log'].includes(ext)) return { Icon: FileTextOutlined, color: '#6b7280' };
  return { Icon: FileOutlined, color: '#8a8f99' };
}
