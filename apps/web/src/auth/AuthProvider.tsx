import { ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { stableContext } from '../utils/stableContext';
import { api, tokenStore } from '../api/client';
import type { Named } from '../utils/format';

export interface Me extends Named {
  id: string;
  username: string;
  email: string | null;
  position: string | null;
  locale: string;
  dept: ({ id: string } & Named) | null;
  deptIds: string[]; // 当前部门在前 + 主部门 + 兼职部门 + 在任岗位所在部门
  /** 当前公司(多公司时随 X-Company 切换);industries 为选择的行业(只作展示),modules 为开通的业务模块 */
  company: ({ id: string; industries: string[]; modules: string[] } & Named) | null;
  /** 可进入的公司:管理员为全部公司,个人只有本人所属的一家 */
  companies: ({ id: string; industries: string[]; modules: string[] } & Named)[];
  /** 当前视图下可用的业务模块(选了公司 = 该公司的;全部公司 = 各公司的并集),菜单按它显示 */
  modules: string[];
  /** 管理员可切换公司(含「全部公司」,此时 company 为 null,显示全部行业) */
  canSwitchCompany: boolean;
  roles: string[];
  permissions: string[];
  mustChangePwd: boolean;
  lastLoginAt: string | null;
  phone: string | null;
  /** 工作状态(个人设置 / 头像菜单里切换,通讯录里显示) */
  workStatus: string;
  workStatusNote: string | null;
}

interface Ctx {
  me: Me | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  can: (perm: string) => boolean;
  /** 改密后换上新令牌并刷新当前用户 */
  replaceToken: (token: string) => Promise<void>;
  /** 重新拉取当前用户(改了工作状态、邮箱等之后) */
  reloadMe: () => Promise<void>;
}

// 热更新时保持同一个 Context(见 utils/stableContext)
const AuthCtx = stableContext<Ctx>('auth');
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(Boolean(tokenStore.get()));

  const loadMe = useCallback(async () => {
    if (!tokenStore.get()) { setLoading(false); return; }
    try {
      setMe(await api<Me>('/auth/me'));
    } catch {
      tokenStore.clear();
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadMe(); }, [loadMe]);

  const login = async (username: string, password: string) => {
    const { token } = await api<{ token: string }>('/auth/login', { body: { username, password } });
    tokenStore.set(token);
    await loadMe();
  };

  const logout = () => {
    tokenStore.clear();
    setMe(null);
    location.href = '/login';
  };

  // 与后端 matchPerm 一致:"*" 全部,"expense:*" 匹配 expense 下所有权限
  const can = (perm: string) => !!me && me.permissions.some((g) => g === '*' || g === perm || (g.endsWith(':*') && perm.startsWith(g.slice(0, -1))));

  const replaceToken = async (token: string) => {
    tokenStore.set(token);
    await loadMe();
  };

  return <AuthCtx.Provider value={{ me, loading, login, logout, can, replaceToken, reloadMe: loadMe }}>{children}</AuthCtx.Provider>;
}
