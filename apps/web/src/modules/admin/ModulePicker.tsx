// 业务模块勾选(开通引导、新建公司向导、公司「业务模块」调整共用)
// 两层:通用板块(常开 + 可选)/ 行业板块(按行业分组);每个模块写明与其他板块怎么衔接
// 勾选自动带上依赖;取消勾选连带取消依赖它的模块并提示;右侧预览「业务」空间会出现的板块
import { CheckCircleFilled } from '@ant-design/icons';
import { App, Checkbox, Tag, Typography } from 'antd';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { pickName } from '../../utils/format';
import { BizCatalog, BizModule, dependentsOf, expandModules, industryGroups } from '../../utils/bizModules';
import { NAV, visibleMenus } from '../nav';

interface Props {
  catalog: BizCatalog;
  value: string[];
  onChange: (next: string[]) => void;
  /** 当前所选行业推荐的模块:勾选框旁标「推荐」 */
  recommended?: string[];
}

export default function ModulePicker({ catalog, value, onChange, recommended = [] }: Props) {
  const { t, i18n } = useTranslation();
  const { message } = App.useApp();
  const en = i18n.language === 'en-US';
  const byKey = useMemo(() => new Map(catalog.modules.map((m) => [m.key, m])), [catalog]);
  const names = (keys: string[]) => keys.map((k) => pickName(byKey.get(k))).join(en ? ', ' : '、');

  const toggle = (key: string, on: boolean) => {
    if (on) {
      const next = expandModules(catalog, [...value, key]);
      const auto = next.filter((k) => k !== key && !value.includes(k));
      if (auto.length) message.info(t('bizmod.autoAdded', { names: names(auto) }));
      onChange(next);
    } else {
      const drop = dependentsOf(catalog, key).filter((k) => value.includes(k));
      if (drop.length) message.warning(t('bizmod.autoRemoved', { names: names(drop) }));
      onChange(value.filter((k) => k !== key && !drop.includes(k)));
    }
  };

  // 预览:不看权限,只按模块过滤,列出「业务」空间会出现的板块
  const boards = useMemo(() => {
    const biz = NAV.find((s) => s.key === 'biz');
    return visibleMenus(biz?.menus ?? [], () => true, value).filter((m) => m.children && !m.group).map((m) => m.labelKey);
  }, [value]);

  const row = (m: BizModule) => (
    <Checkbox key={m.key} checked={value.includes(m.key)} onChange={(e) => toggle(m.key, e.target.checked)}>
      <span className="font-medium">{pickName(m)}</span>
      {recommended.includes(m.key) && <Tag color="blue" className="!ml-2">{t('bizmod.recommended')}</Tag>}
      {m.requires.length > 0 && <span className="ml-2 text-xs text-gray-400">{t('bizmod.requires', { names: names(m.requires) })}</span>}
      <div className="text-xs text-gray-500">{en ? m.descEn : m.descZh}</div>
      {(m.linkZh || m.linkEn) && <div className="text-xs text-gray-400">↔ {en ? m.linkEn : m.linkZh}</div>}
    </Checkbox>
  );

  return (
    <div className="flex flex-col gap-4 md:flex-row">
      <div className="flex-1">
        {/* 通用板块 */}
        <div className="mb-4 rounded border border-gray-200 p-3">
          <div className="mb-1 text-base font-semibold">{t('bizmod.tierGeneral')}</div>
          <Typography.Paragraph type="secondary" className="!mb-2 text-xs">{t('bizmod.tierGeneralHint')}</Typography.Paragraph>
          <div className="mb-2 grid gap-1 sm:grid-cols-2">
            {(catalog.core ?? []).map((c) => (
              <div key={c.key} className="text-sm">
                <CheckCircleFilled className="mr-1 text-green-600" />
                <span className="font-medium">{pickName(c)}</span>
                <Tag className="!ml-2">{t('bizmod.included')}</Tag>
                <div className="pl-5 text-xs text-gray-500">{en ? c.descEn : c.descZh}</div>
              </div>
            ))}
          </div>
          <div className="mb-1 text-sm text-gray-600">{t('bizmod.optionalGeneral')}</div>
          <div className="flex flex-col gap-1">{catalog.modules.filter((m) => m.group === 'general').map(row)}</div>
        </div>
        {/* 行业板块 */}
        <div className="rounded border border-gray-200 p-3">
          <div className="mb-1 text-base font-semibold">{t('bizmod.tierIndustry')}</div>
          <Typography.Paragraph type="secondary" className="!mb-2 text-xs">{t('bizmod.tierIndustryHint')}</Typography.Paragraph>
          {industryGroups(catalog).map((g) => (
            <div key={g} className="mb-3">
              <div className="mb-1 font-medium">{t(`bizmod.group_${g}`)}</div>
              <div className="flex flex-col gap-1">{catalog.modules.filter((m) => m.group === g).map(row)}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="h-fit rounded border border-gray-200 p-3 text-sm md:sticky md:top-0 md:w-56" aria-label={t('bizmod.preview')}>
        <div className="mb-2 font-medium">{t('bizmod.preview')}</div>
        {boards.length
          ? <ul className="m-0 list-none pl-0">{boards.map((b) => <li key={b}>· {t(b)}</li>)}</ul>
          : <div className="text-gray-400">{t('bizmod.previewEmpty')}</div>}
      </div>
    </div>
  );
}
