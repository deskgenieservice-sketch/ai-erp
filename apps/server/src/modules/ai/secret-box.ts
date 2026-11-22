// 敏感配置(如云端模型 API Key)加密存库:AES-256-GCM,密钥由环境变量 SETTINGS_SECRET(未设时用 JWT_SECRET)派生。
// 注意:更换该环境变量后,已保存的 Key 无法解密,需要在界面上重新填写。
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const key = () => createHash('sha256').update(`erp-settings:${process.env.SETTINGS_SECRET || process.env.JWT_SECRET || ''}`).digest();

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
}

export function unseal(box: string | undefined | null): string {
  if (!box) return '';
  try {
    const [v, iv, tag, data] = box.split(':');
    if (v !== 'v1') return '';
    const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  } catch {
    return '';
  }
}

/** 界面上只显示前后几位 */
export const maskKey = (k: string) => (k ? (k.length <= 8 ? '****' : `${k.slice(0, 3)}****${k.slice(-4)}`) : '');
