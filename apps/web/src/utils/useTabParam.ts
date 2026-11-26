// 页签与网址 ?tab= 同步:顶栏搜索的设置子入口靠它直达某个页签;切换页签用 replace,不堆历史
import { useSearchParams } from 'react-router';

export function useTabParam(keys: readonly string[]): [string, (key: string) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') ?? '';
  const tab = keys.includes(raw) ? raw : keys[0];
  const setTab = (key: string) => setParams((prev) => { const next = new URLSearchParams(prev); next.set('tab', key); return next; }, { replace: true });
  return [tab, setTab];
}
