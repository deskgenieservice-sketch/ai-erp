// 进度甘特图(类 MS Project):左侧任务表 + 右侧横道图,依赖连线、层级(WBS)、里程碑、今天线,日 / 周 / 月缩放。
// 甘特图是一个随时可用的工具:任何状态的计划版本(草稿、审批中、已批复)都能打开预览、导出 PDF / Excel / MS Project;
// 可编辑的版本(自己的草稿或被退回的)直接在图上改并保存;新建版本可复制现有计划或导入 MS Project XML;
// 当前执行计划上「填报进度」→ 生成进度填报单走审批,批准后回写完成 %。
import {
  ArrowDownOutlined, ArrowUpOutlined, CopyOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, FileTextOutlined, ImportOutlined,
  MenuFoldOutlined, MenuUnfoldOutlined, PlusOutlined, SaveOutlined, SendOutlined, SubnodeOutlined,
} from '@ant-design/icons';
import { ContextMenu, Gantt, Willow } from '@svar-ui/react-gantt';
import type { IApi } from '@svar-ui/react-gantt';
import '@svar-ui/react-gantt/all.css';
import { Locale } from '@svar-ui/react-core';
import { cn as ganttCn } from '@svar-ui/gantt-locales';
import { cn as coreCn } from '@svar-ui/core-locales';
import {
  Alert, App, Button, Card, DatePicker, Drawer, Dropdown, Empty, Input, InputNumber, Segmented, Select, Space, Table, Tag, Tooltip, Typography, Upload,
} from 'antd';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { api, ApiError, download, upload } from '../../api/client';
import { pickName } from '../../utils/format';
import { useMasterdata } from '../../utils/masterdata';
import { useApi } from '../../utils/useApi';
import { useAuth } from '../../auth/AuthProvider';
import type { DocDetail } from '../biz/types';
import { endToIso, GLink, GTask, ganttToLines, linesToGantt, newTaskId, ordered, parsePreds, PlanLine, plannedPct, recalc } from './gantt-model';

interface PlanVersion { id: string; docNo: string; version: string | null; status: string; isActive: boolean; planStart: string | null; planEnd: string | null; mine: boolean }
type Zoom = 'day' | 'week' | 'month';
type Mode = 'view' | 'edit' | 'progress';
/** 左侧任务表宽度 = 各列宽之和 */
const GRID_W = 66 + 170 + 66 + 88 + 88 + 70 + 76 + 66;

const fmt = (d: Date, f: string) => dayjs(d).format(f);
const SCALES: Record<Zoom, { scales: { unit: string; step: number; format: (d: Date) => string }[]; cellWidth: number }> = {
  day: { scales: [{ unit: 'month', step: 1, format: (d) => fmt(d, 'YYYY-MM') }, { unit: 'day', step: 1, format: (d) => fmt(d, 'D') }], cellWidth: 28 },
  week: { scales: [{ unit: 'month', step: 1, format: (d) => fmt(d, 'YYYY-MM') }, { unit: 'week', step: 1, format: (d) => fmt(d, 'MM-DD') }], cellWidth: 56 },
  month: { scales: [{ unit: 'year', step: 1, format: (d) => fmt(d, 'YYYY') }, { unit: 'month', step: 1, format: (d) => fmt(d, 'M') }], cellWidth: 48 },
};

export default function GanttPage() {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const md = useMasterdata();
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const projectId = params.get('project') ?? undefined;
  const planId = params.get('plan') ?? undefined;
  const can = (p: string) => !!me?.permissions?.some((x) => x === '*' || x === p);

  const plans = useApi(() => (projectId ? api<PlanVersion[]>(`/eng/projects/${projectId}/plans`) : Promise.resolve([] as PlanVersion[])), [projectId]);
  const [doc, setDoc] = useState<DocDetail | null>(null);
  const [data, setData] = useState<{ tasks: GTask[]; links: GLink[] } | null>(null);
  const [ganttKey, setGanttKey] = useState(0);
  const [mode, setMode] = useState<Mode>('view');
  const [zoom, setZoom] = useState<Zoom>('week');
  const [dirty, setDirty] = useState(false);
  // 有未保存的修改时,关闭 / 刷新浏览器页签先提示
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [gapi, setGapi] = useState<IApi | null>(null);
  const [liveSum, setLiveSum] = useState<number | null>(null);
  const [newVersion, setNewVersion] = useState<string | null>(null); // 未保存的新版本名称
  const apiRef = useRef<IApi | null>(null);
  const calcing = useRef(false);
  /** 各任务当前的前置任务文本(按连线生成),用来判断表格编辑是否改了前置任务 */
  const predsRef = useRef(new Map<string, string>());

  const engProjects = (md?.projects ?? []).filter((p) => p.kind !== 'trade');
  const isNew = !planId && !!data;
  const editable = isNew || !!doc?.actions?.edit;
  const versions = plans.data ?? [];

  // —— 载入计划版本:未指定时打开当前执行计划,其次最新一版 ——
  useEffect(() => {
    // 正在编辑未保存的新版本时不要跳回已有版本
    if (!projectId || planId || newVersion || !plans.data?.length) return;
    setParams({ project: projectId, plan: plans.data[0].id }, { replace: true });
  }, [projectId, planId, newVersion, plans.data, setParams]);

  const loadPlan = useCallback(async (id: string) => {
    const d = await api<DocDetail>(`/biz/schedule_plan/${id}`);
    setDoc(d);
    setData(linesToGantt((d.lines ?? []) as unknown as PlanLine[]));
    setGanttKey((k) => k + 1);
    setLiveSum(null);
    // 可编辑的版本(自己的草稿 / 被退回)打开即可在图上直接编辑
    setMode(d.actions?.edit ? 'edit' : 'view'); setDirty(false); setSelected(null); setNewVersion(null);
  }, []);
  useEffect(() => {
    if (planId) loadPlan(planId).catch((e) => message.error((e as ApiError).message));
    else if (!newVersion) { setDoc(null); setData(null); }
  }, [planId]); // eslint-disable-line react-hooks/exhaustive-deps

  // —— 当前图上的数据 ——
  const snapshot = (): { tasks: GTask[]; links: GLink[] } => {
    const a = apiRef.current;
    if (!a) return data ?? { tasks: [], links: [] };
    const tasks = (a.serialize({ data: 'tasks' }) ?? []) as unknown as GTask[];
    const links = (a.serialize({ data: 'links' } as never) ?? []) as unknown as GLink[];
    return { tasks: tasks.map((x) => ({ ...x, parent: x.parent || 0, start: new Date(x.start), end: new Date(x.end ?? x.start) })), links };
  };

  // 结构或日期变化后:重算汇总任务、重编 WBS、刷新前置任务文本(只更新有变化的任务)
  const recalcAll = () => {
    const a = apiRef.current;
    if (!a || calcing.current) return;
    calcing.current = true;
    try {
      const { tasks, links } = snapshot();
      const next = ordered(recalc(tasks));
      setLiveSum(Math.round(next.filter((x) => x.type === 'task').reduce((s, x) => s + Number(x.weight || 0), 0) * 100) / 100);
      const lines = ganttToLines(next, links);
      const predOf = new Map(next.map((x, i) => [x.id, lines[i].predecessors ?? '']));
      predsRef.current = new Map(predOf);
      for (const n of next) {
        const o = tasks.find((x) => x.id === n.id)!;
        const patch: Partial<GTask> = {};
        if (o.wbs !== n.wbs) patch.wbs = n.wbs;
        if ((o.preds ?? '') !== predOf.get(n.id)) patch.preds = predOf.get(n.id)!;
        if (n.type === 'summary' || o.type !== n.type) {
          if (o.start.getTime() !== n.start.getTime() || o.end.getTime() !== n.end.getTime()) { patch.start = n.start; patch.end = n.end; }
          if (o.progress !== n.progress) patch.progress = n.progress;
          if (o.weight !== n.weight) patch.weight = n.weight;
          if (o.type !== n.type) patch.type = n.type;
        }
        if (Object.keys(patch).length) a.exec('update-task', { id: n.id, task: patch, eventSource: 'calc', skipUndo: true });
      }
    } finally {
      calcing.current = false;
    }
  };

  const init = (a: IApi) => {
    apiRef.current = a;
    predsRef.current = new Map((data?.tasks ?? []).map((x) => [x.id, x.preds ?? '']));
    const changed = (ev: { inProgress?: boolean; eventSource?: string }) => {
      if (ev?.inProgress || ev?.eventSource === 'calc') return;
      setDirty(true);
      setTimeout(recalcAll, 0);
    };
    for (const action of ['add-task', 'delete-task', 'move-task', 'indent-task', 'add-link', 'delete-link', 'update-link']) a.on(action as never, changed as never);
    // 表格里直接编辑:权重转成数字、前置任务文本转成依赖连线
    a.on('update-task', ((ev: { id: string; task: Partial<GTask> & { weight?: unknown; preds?: unknown }; inProgress?: boolean; eventSource?: string }) => {
      if (ev.inProgress || ev.eventSource === 'calc') return;
      if (typeof ev.task.weight === 'string' || ev.task.weight === null) {
        const w = Math.min(100, Math.max(0, Math.round(Number(ev.task.weight || 0) * 100) / 100 || 0));
        setTimeout(() => a.exec('update-task', { id: ev.id, task: { weight: w }, eventSource: 'calc', skipUndo: true } as never), 0);
      }
      // 前置任务改为依赖连线:等连线建好后再统一重算(否则会按旧连线把文本改回去)
      // 表格编辑会带回整条任务,所以按「与上次的前置任务文本不同」判断是否改了前置任务
      // 表格编辑器会把「2.2」这类输入转成数字,统一按文本比较
      const predText = ev.task.preds === undefined || ev.task.preds === null ? undefined : String(ev.task.preds).trim();
      if (predText !== undefined && predText !== (predsRef.current.get(String(ev.id)) ?? '')) {
        predsRef.current.set(String(ev.id), predText);
        setDirty(true);
        setTimeout(() => setPreds(String(ev.id), predText), 0);
        return;
      }
      changed(ev);
    }) as never);
    a.on('select-task', (ev) => setSelected(ev.id ? String(ev.id) : null));
  };

  const exec = (action: string, params: object) => apiRef.current?.exec(action as never, params as never);
  const selTask = (): GTask | null => {
    const x = selected && apiRef.current ? (apiRef.current.getTask(selected) as unknown as GTask | undefined) : undefined;
    return x ? { ...x, start: new Date(x.start), end: new Date(x.end ?? x.start) } : null;
  };
  const toggleMilestone = () => {
    const x = selTask();
    if (!x || x.type === 'summary') return;
    exec('update-task', { id: x.id, task: x.type === 'milestone' ? { type: 'task', end: dayjs(x.start).add(1, 'day').toDate() } : { type: 'milestone', end: x.start, weight: 0 } });
  };

  // —— 编辑工具 ——
  const addTask = (child: boolean) => {
    const base = selTask() ?? snapshot().tasks.at(-1);
    const start = base?.start ?? dayjs().startOf('day').toDate();
    const task = { id: newTaskId(), text: t('gt.newTask'), start, end: dayjs(start).add(7, 'day').toDate(), progress: 0, type: 'task', weight: 0, wbs: '', preds: '' };
    exec('add-task', { task, ...(base ? { target: base.id, mode: child ? 'child' : 'after' } : {}), select: true });
  };
  const setPreds = async (target: string, text: string) => {
    const { tasks, links } = snapshot();
    const idOf = new Map(ordered(tasks).map((x) => [x.wbs, x.id]));
    const selected = target;
    calcing.current = true;
    try {
      for (const l of links.filter((x) => x.target === selected)) await exec('delete-link', { id: l.id });
      const MAP = { FS: 'e2s', SS: 's2s', FF: 'e2e', SF: 's2e' } as const;
      for (const p of parsePreds(text)) {
        const src = idOf.get(p.wbs);
        if (!src || src === selected) { message.warning(t('gt.badPred', { wbs: p.wbs })); continue; }
        await exec('add-link', { link: { source: src, target: selected, type: MAP[p.type], ...(p.lag ? { lag: p.lag } : {}) } });
      }
    } finally {
      calcing.current = false;
    }
    recalcAll();
  };
  /** 末级任务权重按工期分摊(合计 100) */
  const autoWeight = () => {
    const leaves = ordered(recalc(snapshot().tasks)).filter((x) => x.type === 'task');
    const dur = (x: GTask) => Math.max(1, dayjs(x.end).diff(x.start, 'day'));
    const total = leaves.reduce((s, x) => s + dur(x), 0);
    let left = 100;
    leaves.forEach((x, i) => {
      const w = i === leaves.length - 1 ? Math.round(left * 100) / 100 : Math.floor((dur(x) / total) * 10000) / 100;
      left -= w;
      exec('update-task', { id: x.id, task: { weight: w } });
    });
    message.success(t('gt.weighted'));
  };

  // —— 保存(新版本 POST,已有版本 PUT;都走单据接口,同一套校验)——
  const save = async (): Promise<string | null> => {
    const { tasks, links } = snapshot();
    const lines = ganttToLines(tasks, links);
    if (!lines.length) { message.warning(t('gt.empty')); return null; }
    setBusy(true);
    try {
      if (planId && doc) {
        const keep = ['docDate', 'deptId', 'ownerId', 'currency', 'remark', 'projectId', 'version'];
        const body = { ...Object.fromEntries(keep.map((k) => [k, doc[k]])), lines };
        await api(`/biz/schedule_plan/${planId}`, { method: 'PUT', body });
        await loadPlan(planId);
        message.success(t('common.saved'));
        return planId;
      }
      const d = await api<Record<string, unknown>>('/biz/schedule_plan/defaults');
      const r = await api<{ id: string }>('/biz/schedule_plan', { body: { ...d, projectId, version: newVersion || null, lines } });
      message.success(t('common.saved'));
      setNewVersion(null);
      plans.reload();
      setParams({ project: projectId!, plan: r.id });
      return r.id;
    } catch (e) {
      message.error((e as ApiError).message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  // 新建版本:复制当前图上的计划(清空完成情况)或导入 MS Project
  const startNew = (lines: PlanLine[], name: string) => {
    setDoc(null);
    setNewVersion(name);
    setData(linesToGantt(lines.map((l) => ({ ...l, id: undefined, actualPct: 0, actualStart: null, actualEnd: null }))));
    setGanttKey((k) => k + 1);
    setMode('edit'); setDirty(true); setSelected(null);
    setParams({ project: projectId! }, { replace: true });
  };
  const askVersion = (onOk: (name: string) => void) => {
    let name = `V${versions.length + 1}`;
    modal.confirm({
      title: t('gt.newVersion'), icon: null,
      content: <Input defaultValue={name} maxLength={60} onChange={(e) => { name = e.target.value; }} />,
      onOk: () => onOk(name.trim() || `V${versions.length + 1}`),
    });
  };
  const copyVersion = () => askVersion((name) => startNew(data ? ganttToLines(snapshot().tasks, snapshot().links) : [], name));
  const blankVersion = () => askVersion((name) => {
    const s = dayjs().startOf('day');
    startNew([{ wbsCode: '1', name: t('gt.newTask'), planStart: s.format('YYYY-MM-DD'), planEnd: s.add(13, 'day').format('YYYY-MM-DD'), weight: 100 }], name);
  });
  const importMsp = async (file: File) => {
    try {
      const lines = await upload<PlanLine[]>('/eng/schedule-plans/import', file);
      askVersion((name) => startNew(lines, name));
    } catch (e) {
      message.error((e as ApiError).message);
    }
    return false;
  };

  // —— 导出:先保存未保存的修改 ——
  const ensureSaved = async () => (dirty && editable ? save() : planId ?? null);
  const exportAs = async (kind: string) => {
    const id = await ensureSaved();
    if (!id) return;
    const title = `${pickName(engProjects.find((p) => p.id === projectId) ?? { nameZh: '', nameEn: '' })}-${doc?.version ?? newVersion ?? doc?.docNo ?? ''}`;
    if (kind === 'pdf-a3' || kind === 'pdf-a4') window.open(`/print/gantt/${id}?size=${kind === 'pdf-a3' ? 'A3' : 'A4'}`, '_blank');
    else download(`/eng/schedule-plans/${id}/export?format=${kind}`, `${title}.${kind}`).catch((e) => message.error((e as ApiError).message));
  };

  // —— 缩放:保留未保存的修改后重建图 ——
  const changeZoom = (z: Zoom) => {
    if (apiRef.current) setData(snapshot());
    setZoom(z);
    setGanttKey((k) => k + 1);
  };


  // —— 填报进度 ——
  const [prOpen, setPrOpen] = useState(false);
  const [prDate, setPrDate] = useState(dayjs());
  const [prVals, setPrVals] = useState<Record<string, number>>({});
  const leaves = useMemo(() => (data ? ordered(recalc(data.tasks)).filter((x) => x.type !== 'summary') : []), [data]);
  const prPreview = (id: string, v: number) => {
    setPrVals((m) => ({ ...m, [id]: v }));
    exec('update-task', { id, task: { progress: v } });
    setTimeout(recalcAll, 0);
  };
  const submitProgress = async () => {
    if (!planId) return;
    setBusy(true);
    try {
      const draft = await api<Record<string, unknown> & { lines: Record<string, unknown>[] }>(`/biz/schedule_plan/${planId}/push/progress_report`, { method: 'POST' });
      const byLine = new Map(leaves.map((x) => [x.lineId, prVals[x.id]]));
      draft.docDate = prDate.format('YYYY-MM-DD');
      draft.lines = draft.lines.map((l) => (byLine.get(String(l.sourceLine)) !== undefined ? { ...l, pct: byLine.get(String(l.sourceLine)) } : l));
      const r = await api<{ id: string }>('/biz/progress_report', { body: draft });
      setPrOpen(false);
      message.success(t('gt.prCreated'));
      navigate(`/biz/progress_report/${r.id}`);
    } catch (e) {
      message.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  // —— 列 ——
  const canEdit = mode === 'edit';
  // 汇总任务的日期 / 工期 / 权重由下级推算,不能直接改;里程碑没有工期和权重
  const leafOnly = (type: string) => (row?: { type?: string }) => (row?.type === 'summary' || (row?.type === 'milestone' && type !== 'datepicker-start') ? null : type.replace('-start', ''));
  const columns = useMemo(() => [
    { id: 'wbs', header: 'WBS', width: 66, sort: false },
    { id: 'text', header: t('gt.task'), flexgrow: 1, width: 170, ...(canEdit ? { editor: 'text' } : {}) },
    { id: 'duration', header: t('gt.duration'), width: 66, align: 'center' as const, sort: false, ...(canEdit ? { editor: leafOnly('text') } : {}) },
    { id: 'start', header: t('gt.start'), width: 88, align: 'center' as const, template: (v: Date) => fmt(v, 'YY-MM-DD'), ...(canEdit ? { editor: leafOnly('datepicker-start') } : {}) },
    { id: 'end', header: t('gt.finish'), width: 88, align: 'center' as const, template: (v: Date, row: GTask) => (row.type === 'milestone' ? fmt(row.start, 'YY-MM-DD') : endToIso(new Date(v), new Date(row.start)).slice(2)) },
    { id: 'preds', header: t('gt.preds'), width: 70, ...(canEdit ? { editor: (row?: { type?: string }) => (row?.type === 'summary' ? null : 'text') } : {}) },
    { id: 'progress', header: t('gt.done'), width: 76, align: 'right' as const, sort: false, template: (v: number) => `${Math.round(Number(v ?? 0))}%` },
    { id: 'weight', header: t('gt.weight'), width: 66, align: 'right' as const, sort: false, template: (v: number, row: GTask) => (row.type === 'milestone' ? '' : String(v ?? 0)), ...(canEdit ? { editor: leafOnly('text') } : {}) },
  ], [t, canEdit]); // eslint-disable-line react-hooks/exhaustive-deps

  const sc = SCALES[zoom];
  const markers = useMemo(() => [{ start: dayjs().startOf('day').toDate(), text: t('gantt.today') }], [t]);
  const cur = versions.find((v) => v.id === planId);
  const statusTag = isNew
    ? <Tag color="orange">{t('gt.unsaved')}</Tag>
    : cur ? <Space size={4}>{cur.isActive && <Tag color="green">{t('gt.active')}</Tag>}<Tag>{t(`doc.status.${cur.status}`, { defaultValue: cur.status })}</Tag></Space> : null;
  const leafSum = liveSum ?? (data ? Math.round(ordered(recalc(data.tasks)).filter((x) => x.type === 'task').reduce((s, x) => s + x.weight, 0) * 100) / 100 : 0);

  return (
    <Card size="small" styles={{ body: { padding: 12 } }}>
      {/* 第一行:项目、版本、状态 */}
      <Space wrap className="mb-2">
        <Typography.Text strong>{t('menu.gantt')}</Typography.Text>
        <Select showSearch optionFilterProp="label" placeholder={t('gt.pickProject')} style={{ width: 260 }} value={projectId}
          options={engProjects.map((p) => ({ value: p.id, label: `${p.code} ${pickName(p)}` }))}
          onChange={(v) => {
            const go = () => { setDoc(null); setData(null); setNewVersion(null); setDirty(false); setParams({ project: v }); };
            if (dirty) modal.confirm({ title: t('gt.discard'), onOk: go }); else go(); // 有未保存的修改先确认
          }} />
        {projectId && (
          <Select style={{ width: 260 }} placeholder={t('gt.pickVersion')} value={isNew ? '__new' : planId}
            options={[
              ...(isNew ? [{ value: '__new', label: `${newVersion ?? ''}(${t('gt.unsaved')})` }] : []),
              ...versions.map((v) => ({ value: v.id, label: `${v.version || v.docNo}${v.isActive ? ` · ${t('gt.active')}` : ''} · ${t(`doc.status.${v.status}`, { defaultValue: v.status })}` })),
            ]}
            onChange={(v) => {
              if (v === '__new') return;
              const go = () => setParams({ project: projectId, plan: v });
              if (dirty) modal.confirm({ title: t('gt.discard'), onOk: go }); else go();
            }} />
        )}
        {statusTag}
        {doc && <Typography.Link onClick={() => navigate(`/biz/schedule_plan/${planId}`)}><FileTextOutlined /> {doc.docNo}</Typography.Link>}
      </Space>

      {/* 第二行:操作 */}
      {projectId && (
        <div className="flex flex-wrap items-center gap-2 mb-2">
          {can('eng:sp:create') && (
            <Dropdown menu={{
              items: [
                { key: 'copy', label: t('gt.copyVersion'), disabled: !data },
                { key: 'blank', label: t('gt.blankVersion') },
              ],
              onClick: ({ key }) => (key === 'copy' ? copyVersion() : blankVersion()),
            }}>
              <Button icon={<PlusOutlined />}>{t('gt.newVersion')}</Button>
            </Dropdown>
          )}
          {can('eng:sp:create') && (
            <Upload accept=".xml" showUploadList={false} beforeUpload={importMsp}>
              <Tooltip title={t('gt.importTip')}><Button icon={<ImportOutlined />}>{t('gt.importMsp')}</Button></Tooltip>
            </Upload>
          )}
          {data && mode === 'edit' && <Button type="primary" icon={<SaveOutlined />} loading={busy} disabled={!dirty} onClick={() => save()}>{t('common.save')}</Button>}
          {data && mode === 'edit' && !isNew && dirty && <Button onClick={() => { if (planId) loadPlan(planId); }}>{t('gt.revert')}</Button>}
          {data && doc && !dirty && doc.actions?.submit && <Button icon={<SendOutlined />} onClick={() => navigate(`/biz/schedule_plan/${planId}`)}>{t('gt.toSubmit')}</Button>}
          {cur?.isActive && can('eng:pr:create') && mode !== 'edit' && (
            <Button icon={<EditOutlined />} onClick={() => { setPrVals({}); setPrDate(dayjs()); setPrOpen(true); }}>{t('gt.report')}</Button>
          )}
          <div className="flex-1" />
          <Segmented value={zoom} onChange={(v) => changeZoom(v as Zoom)} options={[{ value: 'day', label: t('gt.day') }, { value: 'week', label: t('gt.week') }, { value: 'month', label: t('gt.month') }]} />
          {data && (
            <Dropdown menu={{
              items: [
                { key: 'pdf-a3', label: t('gt.pdfA3') }, { key: 'pdf-a4', label: t('gt.pdfA4') },
                { key: 'xlsx', label: 'Excel' }, { key: 'xml', label: t('gt.msp') },
              ],
              onClick: ({ key }) => exportAs(key),
            }}>
              <Button icon={<DownloadOutlined />}>{t('gt.export')}</Button>
            </Dropdown>
          )}
        </div>
      )}

      {/* 编辑工具条 + 选中任务属性 */}
      {data && mode === 'edit' && (
        <div className="mb-2" style={{ background: 'var(--ant-color-fill-quaternary, #fafafa)', padding: 8, borderRadius: 6 }}>
          <Space wrap size={6}>
            <Button size="small" icon={<PlusOutlined />} onClick={() => addTask(false)}>{t('gt.addTask')}</Button>
            <Button size="small" icon={<SubnodeOutlined />} disabled={!selected} onClick={() => addTask(true)}>{t('gt.addChild')}</Button>
            <Button size="small" icon={<DeleteOutlined />} disabled={!selected} onClick={() => { exec('delete-task', { id: selected }); setSelected(null); }}>{t('common.delete')}</Button>
            <Button size="small" icon={<MenuFoldOutlined />} disabled={!selected} onClick={() => exec('indent-task', { id: selected, mode: false })}>{t('gt.outdent')}</Button>
            <Button size="small" icon={<MenuUnfoldOutlined />} disabled={!selected} onClick={() => exec('indent-task', { id: selected, mode: true })}>{t('gt.indent')}</Button>
            <Button size="small" icon={<ArrowUpOutlined />} disabled={!selected} onClick={() => exec('move-task', { id: selected, mode: 'up' })}>{t('common.moveUp')}</Button>
            <Button size="small" icon={<ArrowDownOutlined />} disabled={!selected} onClick={() => exec('move-task', { id: selected, mode: 'down' })}>{t('common.moveDown')}</Button>
            <Button size="small" disabled={!selected} onClick={toggleMilestone}>◆ {t('gt.milestone')}</Button>
            <Button size="small" icon={<CopyOutlined />} onClick={autoWeight}>{t('gt.autoWeight')}</Button>
            <Typography.Text type={leafSum === 100 ? 'secondary' : 'danger'} style={{ fontSize: 12 }}>{t('gt.weightSum', { n: leafSum })}</Typography.Text>
          </Space>
        </div>
      )}

      {mode === 'edit' && <Alert className="mb-2" type="info" showIcon title={t('gt.editTip')} />}
      {!projectId && <Empty description={t('gt.pickProject')} />}
      {projectId && !data && !plans.loading && !versions.length && <Empty description={t('gt.noPlan')} />}

      {data && (
        <div style={{ height: 'calc(100vh - 270px)', minHeight: 420, border: '1px solid var(--ant-color-border-secondary, #f0f0f0)' }}>
          <Locale words={{ ...coreCn, ...ganttCn }}>
            <Willow>
              <ContextMenu api={canEdit ? gapi ?? undefined : undefined}>
              <Gantt
                key={ganttKey} init={(a) => { init(a); setGapi(a); }}
                tasks={data.tasks as never} links={data.links as never} columns={columns as never}
                scales={sc.scales as never} cellWidth={sc.cellWidth} cellHeight={32} scaleHeight={28} gridWidth={GRID_W}
                markers={markers} readonly={!canEdit}
              />
              </ContextMenu>
            </Willow>
          </Locale>
        </div>
      )}

      <Drawer title={t('gt.report')} open={prOpen} onClose={() => { setPrOpen(false); if (planId) loadPlan(planId); }} size={640}
        extra={<Button type="primary" loading={busy} disabled={!Object.keys(prVals).length} onClick={submitProgress}>{t('gt.toReport')}</Button>}>
        <Space className="mb-2">
          <span>{t('gt.reportDate')}</span>
          <DatePicker allowClear={false} value={prDate} onChange={(d) => d && setPrDate(d)} />
        </Space>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>{t('gt.reportTip')}</Typography.Paragraph>
        <Table size="small" rowKey="id" pagination={false} dataSource={leaves.filter((x) => x.type === 'task')} scroll={{ y: 'calc(100vh - 260px)' }}
          columns={[
            { title: 'WBS', dataIndex: 'wbs', width: 64 },
            { title: t('gt.task'), dataIndex: 'text' },
            { title: t('gt.shouldBe'), width: 90, align: 'right', render: (_: unknown, r: GTask) => `${plannedPct(r, prDate.endOf('day').toDate())}%` },
            { title: t('gt.prev'), dataIndex: 'progress', width: 70, align: 'right', render: (v: number) => `${v}%` },
            {
              title: t('gt.now'), width: 110,
              render: (_: unknown, r: GTask) => (
                <InputNumber size="small" min={r.progress} max={100} precision={2} value={prVals[r.id] ?? r.progress} style={{ width: 90 }}
                  onChange={(v) => prPreview(r.id, Number(v ?? r.progress))} />
              ),
            },
          ]} />
      </Drawer>
    </Card>
  );
}

