// 目录选择器:替代选项很多的下拉(会计科目、往来单位、物料、项目)
// 输入框只读显示已选项,右侧「×」清空、「🔍」打开目录弹窗;弹窗里可搜索,有上下级的按树形目录展示,否则按列表展示
import { CloseCircleFilled, SearchOutlined } from '@ant-design/icons';
import { Button, Empty, Input, Modal, Space, Table, Tree, Typography } from 'antd';
import type { DataNode } from 'antd/es/tree';
import DisabledContext from 'antd/es/config-provider/DisabledContext';
import { useContext, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { memoRefName } from '../utils/masterdata';

export interface CatalogItem {
  value: string;
  /** 显示名称(不含编码) */
  name: string;
  code?: string;
  /** 上级项的 value;有上级关系时按树形展示 */
  parent?: string | null;
  /** 不可选的项(如上级科目)只作为目录节点 */
  selectable?: boolean;
  /** 列表模式下的附加信息列(规格、类型等) */
  extra?: string;
}

interface Props {
  items: CatalogItem[];
  value?: string | null;
  onChange?: (v: string | null) => void;
  title?: string;
  placeholder?: string;
  size?: 'small' | 'middle';
  status?: 'error';
  disabled?: boolean;
  allowClear?: boolean;
  style?: React.CSSProperties;
  className?: string;
  /** 列表模式附加列的标题 */
  extraTitle?: string;
}

const display = (it?: CatalogItem) => (it ? `${it.code ? `${it.code} ` : ''}${it.name}` : '');

export function CatalogPicker({ items, value, onChange, title, placeholder, size, status, disabled: disabledProp, allowClear = true, style, className, extraTitle }: Props) {
  const { t } = useTranslation();
  // 表单整体只读时(Form disabled)同样不能打开目录或清空
  const ctxDisabled = useContext(DisabledContext);
  const disabled = disabledProp ?? ctxDisabled;
  const [open, setOpen] = useState(false);
  const current = items.find((x) => x.value === value);
  // 已选值不在目录里(如已停用的科目)时仍显示原值,避免误以为没填
  // 已停用的往来单位 / 物料等:用单据随数据带回的名称显示(memoRefName),仍不在目录里供选择
  const text = current ? display(current) : (memoRefName(value) ?? value ?? '');

  return (
    <>
      <Space.Compact style={{ width: '100%', ...style }} className={className}>
        <Input
          size={size} readOnly value={text} placeholder={placeholder ?? t('catalog.placeholder')} status={status} disabled={disabled} title={text}
          onClick={() => !disabled && setOpen(true)} style={{ cursor: disabled ? undefined : 'pointer' }}
          suffix={!disabled && allowClear && value
            ? <CloseCircleFilled role="button" aria-label={t('catalog.clear')} className="text-gray-400 hover:text-gray-600" onClick={(e) => { e.stopPropagation(); onChange?.(null); }} />
            : <span />}
        />
        <Button size={size} icon={<SearchOutlined />} disabled={disabled} aria-label={t('catalog.open')} onClick={() => setOpen(true)} />
      </Space.Compact>
      {open && (
        <CatalogModal
          items={items} value={value} title={title} extraTitle={extraTitle}
          onPick={(v) => { onChange?.(v); setOpen(false); }} onClose={() => setOpen(false)}
          onClear={allowClear && value ? () => { onChange?.(null); setOpen(false); } : undefined}
        />
      )}
    </>
  );
}

function CatalogModal({ items, value, title, extraTitle, onPick, onClose, onClear }: {
  items: CatalogItem[]; value?: string | null; title?: string; extraTitle?: string; onPick: (v: string) => void; onClose: () => void; onClear?: () => void;
}) {
  const { t } = useTranslation();
  const [kw, setKw] = useState('');
  const isTree = items.some((x) => x.parent);
  const k = kw.trim().toLowerCase();
  const hit = (x: CatalogItem) => !k || `${x.code ?? ''} ${x.name} ${x.extra ?? ''}`.toLowerCase().includes(k);

  const tree = useMemo(() => {
    if (!isTree) return null;
    const byValue = new Map(items.map((x) => [x.value, x]));
    // 搜索时保留命中项及其所有上级
    const keep = new Set<string>();
    for (const x of items) {
      if (!hit(x)) continue;
      let cur: CatalogItem | undefined = x;
      while (cur && !keep.has(cur.value)) { keep.add(cur.value); cur = cur.parent ? byValue.get(cur.parent) : undefined; }
    }
    const children = new Map<string, CatalogItem[]>();
    const roots: CatalogItem[] = [];
    for (const x of items) {
      if (!keep.has(x.value)) continue;
      if (x.parent && byValue.has(x.parent)) children.set(x.parent, [...(children.get(x.parent) ?? []), x]);
      else roots.push(x);
    }
    const build = (list: CatalogItem[]): DataNode[] => list.map((x) => ({
      key: x.value,
      selectable: x.selectable !== false,
      title: (
        <span style={{ fontWeight: x.selectable === false ? 600 : undefined, color: x.selectable === false ? 'var(--ant-color-text-secondary)' : undefined }}>
          {x.code && <Typography.Text type="secondary" className="mr-2">{x.code}</Typography.Text>}{x.name}
        </span>
      ),
      children: children.has(x.value) ? build(children.get(x.value)!) : undefined,
    }));
    return { nodes: build(roots), keys: [...keep] };
  }, [items, k, isTree]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => (isTree ? [] : items.filter((x) => x.selectable !== false && hit(x))), [items, k, isTree]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Modal
      open title={title ?? t('catalog.title')} onCancel={onClose} width={680} destroyOnHidden
      footer={<Space>{onClear && <Button danger onClick={onClear}>{t('catalog.clear')}</Button>}<Button onClick={onClose}>{t('common.cancel')}</Button></Space>}
    >
      <Input.Search autoFocus allowClear placeholder={t('catalog.search')} value={kw} onChange={(e) => setKw(e.target.value)} className="mb-3" />
      {isTree ? (
        tree && tree.nodes.length ? (
          <Tree
            key={k} height={440} blockNode showLine defaultExpandAll={!!k || items.length <= 300}
            defaultExpandedKeys={value ? [value] : undefined} selectedKeys={value ? [value] : []} treeData={tree.nodes}
            onSelect={(keys) => keys[0] && onPick(String(keys[0]))}
          />
        ) : <Empty description={t('catalog.none')} />
      ) : (
        <Table<CatalogItem>
          rowKey="value" size="small" dataSource={list} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ y: 400 }}
          locale={{ emptyText: t('catalog.none') }}
          rowClassName={(r) => (r.value === value ? 'ant-table-row-selected' : 'cursor-pointer')}
          onRow={(r) => ({ onClick: () => onPick(r.value) })}
          columns={[
            { title: t('catalog.code'), dataIndex: 'code', width: 140 },
            { title: t('catalog.name'), dataIndex: 'name' },
            ...(extraTitle || list.some((x) => x.extra) ? [{ title: extraTitle ?? '', dataIndex: 'extra', width: 200 }] : []),
          ]}
        />
      )}
      <Typography.Paragraph type="secondary" className="mt-2 mb-0" style={{ fontSize: 12 }}>{isTree ? t('catalog.treeHint') : t('catalog.listHint')}</Typography.Paragraph>
    </Modal>
  );
}
