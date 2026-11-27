// 岗位权限推荐:按「部门职能 + 岗位职责 + 层级」给每个岗位推荐默认角色,人确认后批量应用
// 归类来源:已确认 / 关键词 / 按部门推断 / AI 建议;改了归类即重算推荐;应用前后端先做职责冲突检查
import { BulbOutlined, CheckOutlined, ReloadOutlined, RobotOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Radio, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api/client';
import { pickName } from '../../utils/format';
import type { Classified, Labeled, PreviewResult, Recommendation, SodView, SodWarning } from '../../utils/permRecommend';
import { usePermMeta } from '../../utils/permRecommend';
import { useApi } from '../../utils/useApi';

interface Row {
  positionId: string; code: string; nameZh: string; nameEn: string; holders: number; adminPost: boolean;
  dept: { id: string; nameZh: string; nameEn: string }; companyId: string | null; companyName: string | null;
  deptFunction: Classified | null; duty: Classified | null; level: Classified;
  currentRoles: string[]; recommended: Recommendation; conflicts: SodView[];
}
interface RoleLite { code: string; nameZh: string; nameEn: string }
/** 行的可编辑状态(部门职能按部门存,同部门的岗位一起变) */
interface PosState { duty: Classified | null; level: Classified; rec: Recommendation; conflicts: SodView[] }

const SOURCE_COLOR: Record<string, string | undefined> = { saved: undefined, keyword: 'blue', default: 'cyan', ai: 'purple' };

export default function PermRecommendPage() {
  const { t, i18n } = useTranslation();
  const { message, modal } = App.useApp();
  const en = i18n.language === 'en-US';
  const { data: meta } = usePermMeta();
  const { data, loading, reload } = useApi(() => api<Row[]>('/iam/perm-recommend'), []);
  // 注意:不能写成 data = [] 默认值放进 effect 依赖,每次渲染都是新数组会无限重置
  const rows = useMemo(() => data ?? [], [data]);
  const { data: roles = [] } = useApi(() => api<RoleLite[]>('/iam/roles'), []);
  const [deptFn, setDeptFn] = useState<Record<string, Classified | null>>({});
  const [pos, setPos] = useState<Record<string, PosState>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState<'diff' | 'unclassified' | 'all'>('diff');
  const [busy, setBusy] = useState<'' | 'ai' | 'apply'>('');

  // 接口数据到了就重置编辑状态
  useEffect(() => {
    const fns: Record<string, Classified | null> = {};
    const ps: Record<string, PosState> = {};
    for (const r of rows) {
      if (!(r.dept.id in fns)) fns[r.dept.id] = r.deptFunction;
      ps[r.positionId] = { duty: r.duty, level: r.level, rec: r.recommended, conflicts: r.conflicts };
    }
    setDeptFn(fns); setPos(ps); setSelected([]);
  }, [rows]);

  const roleName = (code: string) => pickName(roles.find((r) => r.code === code)) || code;
  const optionsOf = (list?: Labeled[]) => (list ?? []).map((x) => ({ value: x.key, label: pickName(x) }));
  const sourceTag = (c: Classified | null) => c && c.source !== 'saved'
    ? <Tag color={SOURCE_COLOR[c.source]} className="!ml-1 !mr-0">{t(`permrec.src_${c.source}`)}</Tag>
    : null;
  const diffOf = (r: Row) => {
    const rec = pos[r.positionId]?.rec.roles ?? [];
    return { add: rec.filter((x) => !r.currentRoles.includes(x)), remove: r.currentRoles.filter((x) => !rec.includes(x)) };
  };
  const unclassified = (r: Row) => !deptFn[r.dept.id] || !pos[r.positionId]?.duty;
  const pending = (r: Row) => {
    const d = diffOf(r);
    const p = pos[r.positionId];
    return d.add.length > 0 || d.remove.length > 0 || deptFn[r.dept.id]?.source !== 'saved' || p?.duty?.source !== 'saved' || p?.level.source !== 'saved';
  };

  /** 归类改了:向后端重算推荐(规则只在后端一份) */
  const repreview = async (r: Row, next: { fn?: Classified | null; duty?: Classified | null; level?: Classified }) => {
    const p = pos[r.positionId];
    const fn = next.fn !== undefined ? next.fn : deptFn[r.dept.id];
    const duty = next.duty !== undefined ? next.duty : p.duty;
    const level = next.level ?? p.level;
    const res = await api<PreviewResult>('/iam/perm-recommend/preview', {
      method: 'POST',
      body: { deptId: r.dept.id, nameZh: r.nameZh, nameEn: r.nameEn, deptFunction: fn?.value ?? null, duty: duty?.value ?? null, level: level.value },
    });
    setPos((s) => ({ ...s, [r.positionId]: { duty, level, rec: res.recommended, conflicts: res.conflicts ?? [] } }));
  };

  const changeFn = async (deptId: string, value: string | null) => {
    const c = value ? { value, source: 'saved' as const } : null;
    setDeptFn((s) => ({ ...s, [deptId]: c }));
    await Promise.all(rows.filter((r) => r.dept.id === deptId && !r.adminPost).map((r) => repreview(r, { fn: c })));
  };

  const runAi = async () => {
    const deptIds = [...new Set(rows.filter((r) => !deptFn[r.dept.id]).map((r) => r.dept.id))];
    const positionIds = rows.filter((r) => !r.adminPost && !pos[r.positionId]?.duty).map((r) => r.positionId);
    if (!deptIds.length && !positionIds.length) { message.info(t('permrec.nothingForAi')); return; }
    setBusy('ai');
    try {
      const res = await api<{ depts: { id: string; function: string }[]; positions: { id: string; duty: string; level: string }[] }>(
        '/iam/perm-recommend/ai-classify', { method: 'POST', body: { deptIds, positionIds } });
      const fns = { ...deptFn };
      res.depts.forEach((d) => { fns[d.id] = { value: d.function, source: 'ai' }; });
      setDeptFn(fns);
      const aiPos = new Map(res.positions.map((p) => [p.id, p]));
      const touched = rows.filter((r) => !r.adminPost && (aiPos.has(r.positionId) || res.depts.some((d) => d.id === r.dept.id)));
      for (const r of touched) {
        const a = aiPos.get(r.positionId);
        await repreview(r, { fn: fns[r.dept.id], ...(a ? { duty: { value: a.duty, source: 'ai' as const }, level: { value: a.level, source: 'ai' as const } } : {}) });
      }
      message.success(t('permrec.aiDone', { n: res.depts.length + res.positions.length }));
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy('');
    }
  };

  const apply = async () => {
    const items = rows.filter((r) => selected.includes(r.positionId) && !r.adminPost).map((r) => {
      const p = pos[r.positionId];
      return { positionId: r.positionId, deptFunction: deptFn[r.dept.id]?.value ?? null, duty: p.duty?.value ?? null, level: p.level.value, roleCodes: p.rec.roles };
    });
    if (!items.length) return;
    setBusy('apply');
    try {
      const res = await api<{ updated: number; rolesChanged: number; synced: number; warnings: SodWarning[] }>('/iam/perm-recommend/apply', { method: 'POST', body: { items } });
      message.success(t('permrec.applied', { n: res.updated, changed: res.rolesChanged, synced: res.synced }));
      if (res.warnings.length) {
        modal.warning({
          title: t('permrec.warnTitle'),
          content: <ul className="m-0 pl-4">{res.warnings.map((w, i) => <li key={i}>{w.name}:{pickName(w)}</li>)}</ul>,
        });
      }
      await reload();
    } catch (e) {
      if (e instanceof ApiError) message.error(e.message);
    } finally {
      setBusy('');
    }
  };

  const shown = useMemo(() => rows.filter((r) => filter === 'all' || (filter === 'unclassified' ? unclassified(r) : !r.adminPost && pending(r))),
    [rows, filter, pos, deptFn]);

  const columns: ColumnsType<Row> = [
    {
      title: t('permrec.colDept'), width: 230,
      render: (_, r) => (
        <div>
          <div className="text-xs text-gray-400">{r.companyName ?? '-'}</div>
          <div>{pickName(r.dept)}</div>
          <Space size={4} className="mt-1">
            <Select
              size="small" allowClear style={{ width: 150 }} placeholder={t('permrec.fnPh')} disabled={r.adminPost}
              value={deptFn[r.dept.id]?.value} options={optionsOf(meta?.functions)}
              onChange={(v) => changeFn(r.dept.id, v ?? null)}
            />
            {sourceTag(deptFn[r.dept.id] ?? null)}
          </Space>
        </div>
      ),
    },
    {
      title: t('permrec.colPosition'), width: 250,
      render: (_, r) => {
        const p = pos[r.positionId];
        if (!p) return null;
        return (
          <div>
            <div>{pickName(r)} <span className="text-xs text-gray-400">· {t('permrec.holders', { n: r.holders })}</span></div>
            <Space size={4} wrap className="mt-1">
              <Select
                size="small" allowClear style={{ width: 130 }} placeholder={t('permrec.dutyPh')} disabled={r.adminPost}
                value={p.duty?.value} options={optionsOf(meta?.duties)}
                onChange={(v) => repreview(r, { duty: v ? { value: v, source: 'saved' } : null })}
              />
              <Select
                size="small" style={{ width: 112 }} disabled={r.adminPost}
                value={p.level.value} options={optionsOf(meta?.levels)}
                onChange={(v) => repreview(r, { level: { value: v, source: 'saved' } })}
              />
              {sourceTag(p.duty)}
            </Space>
          </div>
        );
      },
    },
    {
      title: t('permrec.colCurrent'), width: 180,
      render: (_, r) => r.currentRoles.length ? r.currentRoles.map((c) => <Tag key={c}>{roleName(c)}</Tag>) : <span className="text-gray-400">-</span>,
    },
    {
      title: t('permrec.colRecommended'), width: 240,
      render: (_, r) => {
        const p = pos[r.positionId];
        if (r.adminPost) return <Tag>{t('permrec.adminPost')}</Tag>;
        if (!p) return null;
        const { remove } = diffOf(r);
        return (
          <div className="flex flex-wrap gap-1">
            {p.rec.roles.map((c) => <Tag key={c} color={r.currentRoles.includes(c) ? undefined : 'green'}>{r.currentRoles.includes(c) ? '' : '+ '}{roleName(c)}</Tag>)}
            {remove.map((c) => <Tag key={`-${c}`} color="red"><del>{roleName(c)}</del></Tag>)}
            {!p.rec.roles.length && !remove.length && <span className="text-gray-400">-</span>}
          </div>
        );
      },
    },
    {
      title: t('permrec.colConflicts'), width: 160,
      render: (_, r) => (pos[r.positionId]?.conflicts ?? r.conflicts).map((c) => (
        <Tag key={c.key} color={c.level === 'block' ? 'red' : 'orange'} className="!mb-1 !whitespace-normal">{pickName(c)}</Tag>
      )),
    },
  ];

  return (
    <Card
      size="small"
      title={t('permrec.title')}
      extra={(
        <Space wrap>
          <Radio.Group size="small" value={filter} onChange={(e) => setFilter(e.target.value)} optionType="button" options={[
            { value: 'diff', label: t('permrec.fDiff') }, { value: 'unclassified', label: t('permrec.fUnclassified') }, { value: 'all', label: t('permrec.fAll') },
          ]} />
          <Button size="small" icon={<ReloadOutlined />} onClick={reload}>{t('common.refresh')}</Button>
          <Button size="small" icon={<RobotOutlined />} loading={busy === 'ai'} onClick={runAi}>{t('permrec.ai')}</Button>
          <Button size="small" type="primary" icon={<CheckOutlined />} loading={busy === 'apply'} disabled={!selected.length} onClick={apply}>
            {t('permrec.apply', { n: selected.length })}
          </Button>
        </Space>
      )}
    >
      <Alert type="info" showIcon icon={<BulbOutlined />} className="!mb-3" message={t('permrec.intro')} />
      <Table<Row>
        size="small" rowKey="positionId" loading={loading} dataSource={shown} columns={columns}
        scroll={{ x: 1060 }} pagination={{ pageSize: 50, hideOnSinglePage: true }}
        rowSelection={{ selectedRowKeys: selected, onChange: (k) => setSelected(k as string[]), getCheckboxProps: (r) => ({ disabled: r.adminPost }) }}
        expandable={{
          rowExpandable: (r) => !!pos[r.positionId] && (pos[r.positionId].rec.reasons.length > 0 || pos[r.positionId].rec.notes.length > 0),
          expandedRowRender: (r) => (
            <div className="text-sm">
              {pos[r.positionId].rec.reasons.map((x) => <div key={x.role}><Tag>{roleName(x.role)}</Tag>{en ? x.reasonEn : x.reasonZh}</div>)}
              {pos[r.positionId].rec.notes.map((n, i) => <Typography.Text key={i} type="secondary" className="block">{en ? n.en : n.zh}</Typography.Text>)}
            </div>
          ),
        }}
      />
    </Card>
  );
}
