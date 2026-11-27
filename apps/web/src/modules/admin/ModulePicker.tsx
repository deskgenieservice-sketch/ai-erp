// 业务模块勾选(新建公司向导第 ③ 步、公司「业务模块」调整共用)
// 勾选自动带上依赖;取消勾选连带取消依赖它的模块并提示;右侧按勾选结果预览「业务」等空间会出现的板块
import { App, Checkbox, Tag, Typography } from 'antd';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { pickName } from '../../utils/format';
import { BizCatalog, dependentsOf, expandModules, MODULE_GROUPS } from '../../utils/bizModules';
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

  // 预览:不看权限,只按模块过滤,列出「业务」空间会出现的板块(财务 / 组织等常开空间不随模块变化,工资板块除外)
  const preview = useMemo(() => NAV.filter((s) => s.key === 'biz').map((s) => ({
    key: s.key,
    titleKey: s.titleKey,
    boards: visibleMenus(s.menus ?? [], () => true, value).filter((m) => m.children && !m.group).map((m) => m.labelKey),
  })), [value]);

  return (
    <div className="flex flex-col gap-4 md:flex-row">
      <div className="flex-1">
        <Typography.Paragraph type="secondary" className="!mb-2">{t('bizmod.coreHint')}</Typography.Paragraph>
        {MODULE_GROUPS.map((g) => {
          const mods = catalog.modules.filter((m) => m.group === g);
          return (
            <div key={g} className="mb-3">
              <div className="mb-1 font-medium">{t(`bizmod.group_${g}`)}</div>
              <div className="flex flex-col gap-1">
                {mods.map((m) => (
                  <Checkbox key={m.key} checked={value.includes(m.key)} onChange={(e) => toggle(m.key, e.target.checked)}>
                    <span>{pickName(m)}</span>
                    {recommended.includes(m.key) && <Tag color="blue" className="ml-2">{t('bizmod.recommended')}</Tag>}
                    {m.requires.length > 0 && <span className="ml-2 text-xs text-gray-400">{t('bizmod.requires', { names: names(m.requires) })}</span>}
                    <div className="text-xs text-gray-500">{en ? m.descEn : m.descZh}</div>
                  </Checkbox>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="md:w-56 rounded border border-gray-200 p-3 text-sm" aria-label={t('bizmod.preview')}>
        <div className="mb-2 font-medium">{t('bizmod.preview')}</div>
        {preview.map((s) => (
          <div key={s.key} className="mb-2">
            <div className="text-gray-500">{t(s.titleKey)}</div>
            {s.boards.length
              ? <ul className="m-0 list-none pl-3">{s.boards.map((b) => <li key={b}>{t(b)}</li>)}</ul>
              : <div className="pl-3 text-gray-400">-</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
