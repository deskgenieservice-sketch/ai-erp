// 二级菜单各空间的展开状态(按空间记在本地):SideNav 的 SpaceMenu 读写,切换空间时由图标栏 / 手机底栏清掉目标空间的记录
export const OPEN_KEY = 'erp_nav_open';

/** 切换到另一个空间时调用:该空间的板块全部回到收起(只有一个板块的空间仍默认展开它) */
export function resetSpaceOpen(spaceKey: string) {
  try {
    const map = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}') as Record<string, string[]>;
    delete map[spaceKey];
    localStorage.setItem(OPEN_KEY, JSON.stringify(map));
  } catch { /* 无痕模式等:本来就不记,默认即收起 */ }
}
