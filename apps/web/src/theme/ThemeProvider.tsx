// ============================================================
// 主题系统:管理员在后台改 → 存数据库 → 所有人加载
// 一处配置同时驱动:antd 组件 token(ConfigProvider)+ 自定义样式的 CSS 变量
// 设置页调整时调用 setPreview() 实时预览整个系统,保存后才写库
// ============================================================
import { App as AntApp, ConfigProvider, theme as antdTheme } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { stableContext } from '../utils/stableContext';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { readableOn, shade } from '../utils/format';

export interface ThemeConfig {
  preset: string;
  systemNameZh: string;
  systemNameEn: string;
  companyNameZh: string;
  companyNameEn: string;
  logoText: string;
  primaryColor: string;
  headerBg: string;
  siderBg: string;
  siderTheme: 'dark' | 'light';
  pageBg: string;
  borderRadius: number;
  compact: boolean;
  watermark: boolean;
}

type ThemeColors = Pick<ThemeConfig, 'primaryColor' | 'headerBg' | 'siderBg' | 'siderTheme' | 'pageBg' | 'borderRadius'>;

/** 预设风格:对应你给的样例截图,管理员一键套用后可再微调 */
export const PRESETS: { key: string; nameZh: string; nameEn: string; colors: ThemeColors }[] = [
  { key: 'finance-blue', nameZh: '财务共享蓝', nameEn: 'Finance Blue', colors: { primaryColor: '#1677ff', headerBg: '#1677ff', siderBg: '#1f2d45', siderTheme: 'dark', pageBg: '#f0f2f5', borderRadius: 4 } },
  { key: 'oa-navy', nameZh: '协同办公藏青', nameEn: 'OA Navy', colors: { primaryColor: '#2b6cd4', headerBg: '#2c4a7c', siderBg: '#2f3f5c', siderTheme: 'dark', pageBg: '#eef1f6', borderRadius: 2 } },
  { key: 'portal-classic', nameZh: '门户经典', nameEn: 'Portal Classic', colors: { primaryColor: '#0b57b0', headerBg: '#0b4a99', siderBg: '#ffffff', siderTheme: 'light', pageBg: '#f2f4f7', borderRadius: 0 } },
  { key: 'engineering-orange', nameZh: '工程橙', nameEn: 'Engineering Orange', colors: { primaryColor: '#f0701e', headerBg: '#283040', siderBg: '#283040', siderTheme: 'dark', pageBg: '#f3f3f3', borderRadius: 4 } },
  { key: 'trade-teal', nameZh: '贸易青', nameEn: 'Trade Teal', colors: { primaryColor: '#0e9384', headerBg: '#0b7166', siderBg: '#12302d', siderTheme: 'dark', pageBg: '#eff4f3', borderRadius: 6 } },
  { key: 'client-light', nameZh: '客户端简约', nameEn: 'Client Light', colors: { primaryColor: '#3a7bd5', headerBg: '#ffffff', siderBg: '#3a7bd5', siderTheme: 'dark', pageBg: '#f4f5f7', borderRadius: 8 } },
];

export const FALLBACK_THEME: ThemeConfig = {
  preset: 'finance-blue',
  systemNameZh: 'AI-ERP 企业管理平台',
  systemNameEn: 'AI-ERP Enterprise Platform',
  companyNameZh: '',
  companyNameEn: '',
  logoText: 'AI',
  compact: false,
  watermark: true,
  ...PRESETS[0].colors,
};

interface Ctx {
  theme: ThemeConfig; // 当前生效(含预览)
  saved: ThemeConfig; // 已保存
  setPreview: (t: ThemeConfig | null) => void;
  setSaved: (t: ThemeConfig) => void;
  systemName: string;
  companyName: string;
}

// 热更新时保持同一个 Context(见 utils/stableContext)
const ThemeCtx = stableContext<Ctx>('theme');
export const useTheme = () => useContext(ThemeCtx);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const [saved, setSaved] = useState<ThemeConfig>(FALLBACK_THEME);
  const [preview, setPreview] = useState<ThemeConfig | null>(null);
  const theme = preview ?? saved;

  useEffect(() => {
    api<ThemeConfig>('/public/branding').then(setSaved).catch(() => { /* 后端未启动时用默认主题 */ });
  }, []);

  // 自定义样式统一读 CSS 变量
  useEffect(() => {
    const s = document.documentElement.style;
    s.setProperty('--erp-primary', theme.primaryColor);
    s.setProperty('--erp-header-bg', theme.headerBg);
    s.setProperty('--erp-header-fg', readableOn(theme.headerBg));
    s.setProperty('--erp-sider-bg', theme.siderBg);
    s.setProperty('--erp-page-bg', theme.pageBg);
    s.setProperty('--erp-radius', `${theme.borderRadius}px`);
    s.setProperty('--erp-section-bg', shade(theme.primaryColor, 0.94));
  }, [theme]);

  const isEn = i18n.language === 'en-US';
  useEffect(() => {
    dayjs.locale(isEn ? 'en' : 'zh-cn');
    document.title = isEn ? theme.systemNameEn : theme.systemNameZh;
  }, [isEn, theme.systemNameEn, theme.systemNameZh]);

  const antdConfig = useMemo(() => {
    const siderDark = theme.siderTheme === 'dark';
    return {
      algorithm: theme.compact ? [antdTheme.compactAlgorithm] : [antdTheme.defaultAlgorithm],
      token: {
        colorPrimary: theme.primaryColor,
        colorInfo: theme.primaryColor,
        colorLink: theme.primaryColor,
        borderRadius: theme.borderRadius,
        colorBgLayout: theme.pageBg,
        fontSize: 13,
      },
      components: {
        Layout: { headerBg: theme.headerBg, siderBg: theme.siderBg, headerHeight: 52, headerPadding: '0 16px', triggerBg: shade(theme.siderBg, -0.15) },
        Menu: siderDark
          ? { darkItemBg: theme.siderBg, darkSubMenuItemBg: shade(theme.siderBg, -0.18), darkItemSelectedBg: theme.primaryColor, darkPopupBg: theme.siderBg }
          : { itemBg: theme.siderBg, subMenuItemBg: theme.siderBg },
        Table: { headerBg: shade(theme.primaryColor, 0.93), headerColor: '#333', rowHoverBg: shade(theme.primaryColor, 0.95) },
        Tabs: { horizontalMargin: '0 0 12px 0' },
      },
    };
  }, [theme]);

  const value: Ctx = {
    theme, saved, setPreview, setSaved,
    systemName: isEn ? theme.systemNameEn : theme.systemNameZh,
    companyName: isEn ? theme.companyNameEn : theme.companyNameZh,
  };

  return (
    <ThemeCtx.Provider value={value}>
      <ConfigProvider theme={antdConfig} locale={isEn ? enUS : zhCN}>
        <AntApp>{children}</AntApp>
      </ConfigProvider>
    </ThemeCtx.Provider>
  );
}
