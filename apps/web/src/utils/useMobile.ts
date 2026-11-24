// 手机布局判断:窄于 md(768px)时走手机外壳(底部图标栏、半呼出菜单、底部弹出面板)。
// 与 index.css 里的 @media (max-width: 767.98px) 同一条分界,改分界要两处一起改
import { Grid } from 'antd';

export const MOBILE_MAX = 767.98;

export function useMobile(): boolean {
  return Grid.useBreakpoint().md === false;
}
