// 审批流程定义的流程图:按正在编辑的内容(含未保存的修改)实时画出走向,规则与后端引擎(workflow.service)一致:
//   - 节点按顺序流转;带条件的节点不满足就跳过(灰色虚线绕行)
//   - 条件分支:分叉 → 各分支并排 → 汇合;发起时取第一条条件全部满足的分支,「其他情况」兜底
//   - 审批节点全部通过即「批复」;批复前任一节点驳回 → 退回发起人修改,重新提交后直接回到驳回节点(红色回线)
//   - 批复后的经办 / 备案节点只能退回到前面最近的经办节点重办(紫色回线,只画同一行内的)
//   - 选了「审批完成后退回申请人上传签字版」时,引擎会在最后一个审批节点后自动插入「申请人上传签字版」
// 布局:主线横排,分支纵向并排;宽度不够时先等比缩小(最小 0.86 倍),再不够就横向滚动
// ponytail: 分支只支持一层(与后端一致);要支持嵌套分支 / 并行会签分支时,换成 elkjs 之类的自动布局
import { BranchesOutlined, CheckOutlined, FlagOutlined, PlusOutlined, SendOutlined } from '@ant-design/icons';
import { theme, Tooltip } from 'antd';
import type { ReactNode } from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ROOT, StepKind } from './wf-model';

/** 流程图需要的节点信息(由配置页把草稿翻译成人话后传入) */
export interface DiagramStep {
  key: string;
  name: string;
  kind: StepKind;
  /** 处理人的人话描述 */
  assignee: string;
  /** 会签(全部通过) */
  allSign: boolean;
  /** 条件的人话描述;空 = 无条件 */
  condition: string;
  timeoutHours: number | null;
  /** 办理阶段名(经办 / 备案节点) */
  stage: string;
  /** 本节点是否已自带「上传签字版」阶段(有则引擎不再自动插入) */
  isUploadSigned: boolean;
  /** 信息不完整(保存会被拦下) */
  incomplete: boolean;
}
export interface DiagramGroup {
  key: string;
  name: string;
  incomplete: boolean;
  branches: { key: string; name: string; cond: string; isDefault: boolean; steps: DiagramStep[] }[];
}
export type DiagramNode = { type: 'step'; step: DiagramStep } | { type: 'group'; group: DiagramGroup };

type Item =
  | { t: 'start' } | { t: 'end' } | { t: 'marker' } | { t: 'auto' }
  | { t: 'step'; s: DiagramStep }
  | { t: 'group'; g: DiagramGroup };

const NODE_W = 132;
const NODE_H = 84;
const CIRCLE = 52;
const MARK = 40; // 「批复」标记占位宽度
const GW = 28; // 分叉 / 汇合菱形
const GAP = 40;
const BAND = 56; // 每行上方留给跳过 / 退回弧线与分支标签
const LANE_GAP = 14;
const EMPTY_LANE = 72;
const PAD = 20;
const MIN_SCALE = 0.86;

const hasApprove = (n: DiagramNode) => (n.type === 'step' ? n.step.kind === 'approve' : n.group.branches.some((b) => b.steps.some((s) => s.kind === 'approve')));

export function WorkflowDiagram({ nodes, signedCopy, activeKey, onSelect, onInsert }: {
  nodes: DiagramNode[];
  signedCopy: 'none' | 'onSubmit' | 'afterApproval';
  activeKey: string | null;
  onSelect: (key: string) => void;
  /** 在容器(主线 ROOT 或 `${分支组}/${分支}`)的第 at 个位置插入节点 */
  onInsert: (container: string, at: number) => void;
}) {
  const { t } = useTranslation();
  const { token } = theme.useToken();

  const palette: Record<StepKind | 'auto', { line: string; bg: string; text: string }> = {
    approve: { line: token.blue6, bg: token.blue1, text: token.blue7 },
    handle: { line: token.orange6, bg: token.orange1, text: token.orange7 },
    file: { line: token.green6, bg: token.green1, text: token.green7 },
    auto: { line: token.colorTextQuaternary, bg: token.colorFillQuaternary, text: token.colorTextSecondary },
  };
  const C_REJECT = token.colorError;
  const C_RETURN = token.purple6;
  const C_SKIP = token.colorTextTertiary;
  const C_EDGE = token.colorTextTertiary;
  const C_GROUP = token.purple5;

  // —— 1. 主线序列:发起 → 节点 / 分支 → (批复)→(自动节点)→ 完成 ——
  const lastApprove = nodes.reduce((acc, n, i) => (hasApprove(n) ? i : acc), -1);
  const anyStep = nodes.some((n) => n.type === 'step' || n.group.branches.some((b) => b.steps.length));
  const autoUpload = signedCopy === 'afterApproval' && !nodes.some((n) => (n.type === 'step' ? n.step.isUploadSigned : n.group.branches.some((b) => b.steps.some((s) => s.isUploadSigned))));
  const main: Item[] = [{ t: 'start' }];
  const pushMarker = () => { main.push({ t: 'marker' }); if (autoUpload) main.push({ t: 'auto' }); };
  if (lastApprove < 0 && anyStep) pushMarker();
  nodes.forEach((n, i) => {
    main.push(n.type === 'step' ? { t: 'step', s: n.step } : { t: 'group', g: n.group });
    if (i === lastApprove) pushMarker();
  });
  main.push({ t: 'end' });

  /** 分支泳道的序列:分支里审批之后接着经办时,批复发生在分支里,标记也画在分支里 */
  const laneItems = (steps: DiagramStep[], groupIsLastApprove: boolean): Item[] => {
    const out: Item[] = [];
    let seenApprove = false;
    let marked = false;
    for (const s of steps) {
      if (groupIsLastApprove && seenApprove && !marked && s.kind !== 'approve') { out.push({ t: 'marker' }); marked = true; }
      if (s.kind === 'approve') seenApprove = true;
      out.push({ t: 'step', s });
    }
    return out;
  };

  // —— 2. 尺寸 ——
  const laneOf = (g: DiagramGroup) => g.branches.map((b) => laneItems(b.steps, nodes[lastApprove]?.type === 'group' && (nodes[lastApprove] as { group: DiagramGroup }).group.key === g.key));
  const rowWidth = (items: Item[]): number => (items.length ? items.reduce((w, it) => w + widthOf(it), 0) + GAP * (items.length - 1) : EMPTY_LANE);
  function widthOf(it: Item): number {
    switch (it.t) {
      case 'step': case 'auto': return NODE_W;
      case 'marker': return MARK;
      case 'start': case 'end': return CIRCLE;
      case 'group': return GW + GAP + Math.max(...laneOf(it.g).map(rowWidth)) + GAP + GW;
    }
  }
  const heightOf = (it: Item): number => (it.t === 'group' ? it.g.branches.length * (BAND + NODE_H) + LANE_GAP * (it.g.branches.length - 1) : BAND + NODE_H);

  // —— 3. 摆放:收集 SVG 线条与 HTML 节点 ——
  const svg: ReactNode[] = [];
  const html: ReactNode[] = [];
  let markerAt: { x: number; y: number } | null = null;
  let startAt: { x: number; y: number } | null = null;
  let seq = 0;
  const k = (p: string) => `${p}${seq++}`;

  const line = (pts: [number, number][], color: string, opt: { dash?: string; arrow?: string; width?: number } = {}) => {
    svg.push(
      <polyline
        key={k('l')} points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke={color} strokeWidth={opt.width ?? 1.5}
        strokeDasharray={opt.dash} markerEnd={opt.arrow ? `url(#${opt.arrow})` : undefined} strokeLinejoin="round"
      />,
    );
  };
  // 弧线说明文字:描边做底,压在线上也看得清
  const text = (x: number, y: number, s: string, color: string) => {
    svg.push(<text key={k('t')} x={x} y={y + 4} textAnchor="middle" fontSize={11} fill={color} stroke={token.colorBgContainer} strokeWidth={4} paintOrder="stroke">{s}</text>);
  };
  const plus = (x: number, y: number, container: string, at: number) => {
    html.push(
      <Tooltip key={k('p')} title={t('wfd.insertHere')}>
        <button
          type="button" className="erp-wfd-plus" aria-label={t('wfd.insertHere')} onClick={() => onInsert(container, at)}
          style={{ left: x - 9, top: y - 9, borderColor: token.colorPrimary, color: token.colorPrimary, background: token.colorBgContainer }}
        >
          <PlusOutlined style={{ fontSize: 10 }} />
        </button>
      </Tooltip>,
    );
  };

  const stepNode = (s: DiagramStep, x: number, top: number) => {
    const c = palette[s.kind];
    const active = activeKey === s.key;
    const tip = (
      <div style={{ fontSize: 12, lineHeight: 1.7 }}>
        <div><b>{s.name || t('wfcfg.newStep')}</b> · {t(`p2.kind.${s.kind}`)}</div>
        <div>{t('wfd.handler')}:{s.assignee || t('wfd.assignee.unset')}{s.allSign ? ` · ${t('wfd.all')}` : ''}</div>
        {s.stage && <div>{t('p2.stage')}:{s.stage}</div>}
        {s.condition && <div>{t('wfd.cond')}:{s.condition}</div>}
        {s.timeoutHours ? <div>{t('wfd.timeoutFull', { h: s.timeoutHours })}</div> : null}
        {s.kind === 'approve' ? <div style={{ color: token.colorErrorText }}>{t('wfd.rejectNodeTip')}</div> : <div>{t('wfd.returnNodeTip')}</div>}
        {s.incomplete && <div style={{ color: token.colorErrorText }}>{t('wfd.incompleteTip')}</div>}
      </div>
    );
    html.push(
      <Tooltip key={k('n')} title={tip} mouseEnterDelay={0.3}>
        <div
          role="button" tabIndex={0} aria-label={s.name || t('wfcfg.newStep')} aria-pressed={active}
          onClick={() => onSelect(s.key)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(s.key); } }}
          className="erp-wfd-node"
          style={{
            position: 'absolute', left: x, top, width: NODE_W, height: NODE_H,
            background: c.bg, borderRadius: 8, padding: '6px 10px 6px 12px', cursor: 'pointer', overflow: 'hidden',
            border: `${active ? 2 : 1}px ${s.condition ? 'dashed' : 'solid'} ${s.incomplete ? C_REJECT : c.line}`,
            boxShadow: active ? `0 0 0 3px ${c.line}33` : undefined,
          }}
        >
          <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, background: s.incomplete ? C_REJECT : c.line }} />
          <div className="flex items-center gap-1" style={{ fontSize: 11, color: c.text }}>
            <span>{t(`p2.kind.${s.kind}`)}</span>
            {s.allSign && <span>· {t('wfd.all')}</span>}
            {s.incomplete && <span style={{ marginLeft: 'auto', color: C_REJECT }}>{t('wfd.incomplete')}</span>}
          </div>
          <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: token.colorText }}>{s.name || t('wfcfg.newStep')}</div>
          <div style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: token.colorTextSecondary }}>{s.assignee || t('wfd.assignee.unset')}</div>
          {(s.condition || s.timeoutHours) && (
            <div style={{ fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: token.colorTextTertiary }}>
              {s.condition && <span>◇ {s.condition}</span>}
              {s.condition && s.timeoutHours ? ' ' : ''}
              {s.timeoutHours ? <span>⏱ {s.timeoutHours}h</span> : null}
            </div>
          )}
        </div>
      </Tooltip>,
    );
  };

  const diamond = (cx: number, cy: number, group: DiagramGroup, title: string) => {
    const active = activeKey === group.key;
    html.push(
      <Tooltip key={k('d')} title={title}>
        <div
          role="button" tabIndex={0} aria-label={group.name} onClick={() => onSelect(group.key)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(group.key); } }}
          style={{
            position: 'absolute', left: cx - GW / 2, top: cy - GW / 2, width: GW, height: GW, transform: 'rotate(45deg)', cursor: 'pointer',
            background: token.purple1, border: `${active ? 2 : 1}px solid ${group.incomplete ? C_REJECT : C_GROUP}`, borderRadius: 4,
            boxShadow: active ? `0 0 0 3px ${C_GROUP}33` : undefined, display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <BranchesOutlined style={{ transform: 'rotate(-45deg)', color: C_GROUP, fontSize: 13 }} />
        </div>
      </Tooltip>,
    );
  };

  /** 摆放一行(主线或分支泳道);返回行尾 x 与中线 y */
  const placeRow = (items: Item[], x0: number, y0: number, container: string): { right: number; cy: number } => {
    const nodeTop = y0 + BAND;
    const cy = nodeTop + NODE_H / 2;
    let x = x0;
    let real = 0; // 本容器里已摆放的真实节点(节点 / 分支)个数 = 插入位置
    let returns = 0;
    items.forEach((it, i) => {
      const w = widthOf(it);
      if (i > 0) {
        const prev = items[i - 1];
        const from = x - GAP;
        line([[from, cy], [x - 1, cy]], C_EDGE, { arrow: 'wfd-a-edge' });
        // 离开「批复」/ 自动节点的那段不放「+」(与前一段插入位置相同)
        if (prev.t !== 'marker' && prev.t !== 'auto') plus(from + GAP / 2, cy, container, real);
      }
      if (it.t === 'step') {
        stepNode(it.s, x, nodeTop);
        // 条件节点:从前一段连线中点绕到后一段连线中点
        if (it.s.condition) {
          const prev = items[i - 1];
          const y = nodeTop - 12 - (prev?.t === 'step' && prev.s.condition ? 12 : 0);
          const x1 = x - GAP / 2 + 6;
          const x2 = x + w + GAP / 2 - 6;
          line([[x1, cy], [x1, y], [x2, y], [x2, cy - 1]], C_SKIP, { dash: '4 3', arrow: 'wfd-a-skip', width: 1.2 });
          text((x1 + x2) / 2, y, t('wfd.skip'), C_SKIP);
        }
        // 批复后的节点:同一行里往前找最近的经办节点画退回线(中间隔着分支就不画,实际目标取决于走哪条分支)
        if (it.s.kind !== 'approve') {
          for (let j = i - 1; j >= 0; j--) {
            const pj = items[j];
            if (pj.t === 'group') break;
            if ((pj.t === 'step' && pj.s.kind === 'handle') || pj.t === 'auto') {
              const targetX = xs[j] + NODE_W / 2;
              const y = nodeTop - 34 - (returns++ % 2) * 10;
              line([[x + w / 2, nodeTop], [x + w / 2, y], [targetX, y], [targetX, nodeTop - 1]], C_RETURN, { dash: '6 3', arrow: 'wfd-a-return', width: 1.3 });
              text((targetX + x + w / 2) / 2, y, t('wfd.return'), C_RETURN);
              break;
            }
          }
        }
        real++;
      } else if (it.t === 'auto') {
        html.push(
          <Tooltip key={k('a')} title={t('wfd.autoTip')}>
            <div style={{ position: 'absolute', left: x, top: nodeTop, width: NODE_W, height: NODE_H, borderRadius: 8, padding: '6px 10px', border: `1px dashed ${palette.auto.line}`, background: palette.auto.bg }}>
              <div style={{ fontSize: 11, color: palette.auto.text }}>{t('wfd.auto')} · {t('p2.kind.handle')}</div>
              <div style={{ fontWeight: 600, fontSize: 13, color: token.colorText }}>{t('wfd.autoName')}</div>
              <div style={{ fontSize: 12, color: token.colorTextSecondary }}>{t('wfd.assignee.initiator')}</div>
            </div>
          </Tooltip>,
        );
      } else if (it.t === 'marker') {
        if (container === ROOT) markerAt = { x: x + MARK / 2, y: cy + 14 };
        html.push(
          <Tooltip key={k('m')} title={t('wfd.approvedTip')}>
            <div style={{ position: 'absolute', left: x, top: cy - 13, width: MARK, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <div style={{ width: 26, height: 26, transform: 'rotate(45deg)', background: token.colorSuccess, borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <CheckOutlined style={{ transform: 'rotate(-45deg)', color: token.colorWhite, fontSize: 13 }} />
              </div>
              <div style={{ fontSize: 12, marginTop: 4, color: token.colorSuccessText, fontWeight: 600, whiteSpace: 'nowrap' }}>{t('wfd.approved')}</div>
            </div>
          </Tooltip>,
        );
      } else if (it.t === 'start' || it.t === 'end') {
        if (it.t === 'start') startAt = { x: x + CIRCLE / 2, y: cy + CIRCLE / 2 };
        html.push(
          <div key={k('c')} style={{ position: 'absolute', left: x, top: cy - CIRCLE / 2, width: CIRCLE, textAlign: 'center' }}>
            <div style={{ width: CIRCLE, height: CIRCLE, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', background: it.t === 'start' ? token.colorPrimary : token.colorSuccess, color: token.colorWhite, fontSize: 12, fontWeight: 600 }}>
              {it.t === 'start' ? <SendOutlined /> : <FlagOutlined />}
              <span>{t(it.t === 'start' ? 'wfd.start' : 'wfd.end')}</span>
            </div>
            {it.t === 'start' && signedCopy === 'onSubmit' && (
              <Tooltip title={t('wfd.signedOnSubmitTip')}>
                <div style={{ position: 'absolute', top: CIRCLE + 4, left: -20, width: CIRCLE + 40, fontSize: 11, color: token.colorWarningText }}>{t('wfd.signedOnSubmit')}</div>
              </Tooltip>
            )}
          </div>,
        );
      } else if (it.t === 'group') {
        placeGroup(it.g, x, y0, cy);
        real++;
      }
      xs[i] = x;
      x += w + GAP;
    });
    return { right: x - GAP, cy };
  };
  // 当前行各项的左边 x(退回线找目标用;placeRow 是顺序执行的,外层行与分支行交替使用时按行保存)
  let xs: number[] = [];

  const placeGroup = (g: DiagramGroup, x: number, y0: number, cy: number) => {
    const lanes = laneOf(g);
    const laneW = Math.max(...lanes.map(rowWidth));
    const laneX = x + GW + GAP;
    const busL = laneX - GAP / 2;
    const mergeLeft = laneX + laneW + GAP;
    const busR = mergeLeft - GAP / 2;
    diamond(x + GW / 2, cy, g, t('wfd.splitTip', { name: g.name }));
    line([[x + GW, cy], [busL, cy]], C_GROUP);
    let laneTop = y0;
    let lastCy = cy;
    const outer = xs;
    g.branches.forEach((b, bi) => {
      const lcy = laneTop + BAND + NODE_H / 2;
      lastCy = lcy;
      const container = `${g.key}/${b.key}`;
      // 分支标签:名称 + 条件
      html.push(
        <div
          key={k('b')} role="button" tabIndex={0} onClick={() => onSelect(g.key)}
          onKeyDown={(e) => { if (e.key === 'Enter') onSelect(g.key); }}
          title={`${b.name}${b.cond ? `:${b.cond}` : ''}`}
          style={{
            position: 'absolute', left: laneX, top: laneTop + 8, maxWidth: Math.max(laneW, 200), cursor: 'pointer',
            fontSize: 11, lineHeight: '18px', padding: '0 8px', borderRadius: 9, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            color: b.isDefault ? token.colorTextSecondary : token.purple7, background: b.isDefault ? token.colorFillSecondary : token.purple1,
            border: `1px solid ${b.isDefault ? token.colorBorder : token.purple3}`,
          }}
        >
          <b>{b.name || (b.isDefault ? t('wfd.otherwise') : t('wfd.branchN', { n: bi + 1 }))}</b>
          {b.cond ? ` · ${b.cond}` : b.isDefault && b.name && b.name !== t('wfd.otherwise') ? ` · ${t('wfd.otherwise')}` : ''}
        </div>,
      );
      if (!lanes[bi].length) {
        line([[busL, lcy], [busR, lcy]], C_EDGE);
        plus((busL + busR) / 2, lcy, container, 0);
      } else {
        line([[busL, lcy], [laneX - 1, lcy]], C_EDGE, { arrow: 'wfd-a-edge' });
        plus(laneX - GAP / 4 - 2, lcy, container, 0);
        xs = [];
        const { right } = placeRow(lanes[bi], laneX, laneTop, container);
        line([[right, lcy], [busR, lcy]], C_EDGE);
        plus(right + (busR - right) / 2, lcy, container, b.steps.length);
      }
      laneTop += BAND + NODE_H + LANE_GAP;
    });
    xs = outer;
    if (lastCy !== cy) {
      line([[busL, cy], [busL, lastCy]], C_GROUP);
      line([[busR, cy], [busR, lastCy]], C_GROUP);
    }
    line([[busR, cy], [mergeLeft - 1, cy]], C_GROUP, { arrow: 'wfd-a-group' });
    diamond(mergeLeft + GW / 2, cy, g, t('wfd.mergeTip'));
  };

  const mainH = Math.max(...main.map(heightOf));
  xs = [];
  const { right: mainRight, cy: mainCy } = placeRow(main, PAD, 4, ROOT);
  const contentW = mainRight + PAD;
  let contentH = 4 + mainH + 14;
  // 驳回:从「批复」画回「发起」—— 退回发起人修改,重新提交后直接回到驳回节点
  const m = markerAt as { x: number; y: number } | null;
  const st = startAt as { x: number; y: number } | null;
  if (m && st && nodes.some(hasApprove)) {
    const railY = 4 + mainH + 16;
    line([[m.x, mainCy + 18], [m.x, railY], [st.x, railY], [st.x, st.y + 1]], C_REJECT, { dash: '4 3', arrow: 'wfd-a-reject', width: 1.3 });
    text((m.x + st.x) / 2, railY, t('wfd.rejectBack'), token.colorErrorText);
    contentH = railY + 16;
  }

  // —— 4. 缩放:放不下先缩小,再不够就横向滚动 ——
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const fit = () => setScale(Math.max(MIN_SCALE, Math.min(1, el.clientWidth / contentW)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [contentW]);

  const arrow = (id: string, color: string) => (
    <marker id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0,0 L10,5 L0,10 z" fill={color} />
    </marker>
  );

  return (
    <div ref={wrapRef} style={{ overflowX: 'auto', overflowY: 'hidden' }}>
      <div style={{ width: contentW * scale, height: contentH * scale, margin: scale === 1 ? '0 auto' : undefined, position: 'relative' }}>
        <div style={{ width: contentW, height: contentH, transform: `scale(${scale})`, transformOrigin: '0 0', position: 'absolute', left: 0, top: 0 }}>
          <svg width={contentW} height={contentH} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }} aria-hidden>
            <defs>
              {arrow('wfd-a-edge', C_EDGE)}
              {arrow('wfd-a-skip', C_SKIP)}
              {arrow('wfd-a-return', C_RETURN)}
              {arrow('wfd-a-reject', C_REJECT)}
              {arrow('wfd-a-group', C_GROUP)}
            </defs>
            {svg}
          </svg>
          {html}
        </div>
      </div>
    </div>
  );
}

/** 图例 */
export function WorkflowLegend() {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const box = (line: string, bg: string, text: string, dashed = false) => (
    <span className="inline-flex items-center gap-1">
      <span style={{ width: 14, height: 12, borderRadius: 3, background: bg, border: `1px ${dashed ? 'dashed' : 'solid'} ${line}`, display: 'inline-block' }} />{text}
    </span>
  );
  const stroke = (color: string, text: string, dash: string) => (
    <span className="inline-flex items-center gap-1">
      <svg width={22} height={8} aria-hidden><line x1={0} y1={4} x2={22} y2={4} stroke={color} strokeWidth={1.5} strokeDasharray={dash} /></svg>{text}
    </span>
  );
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1" style={{ fontSize: 12, color: token.colorTextSecondary }}>
      {box(token.blue6, token.blue1, t('p2.kind.approve'))}
      {box(token.orange6, token.orange1, t('p2.kind.handle'))}
      {box(token.green6, token.green1, t('p2.kind.file'))}
      {box(token.colorTextTertiary, token.colorBgContainer, t('wfd.legendCond'), true)}
      <span className="inline-flex items-center gap-1"><BranchesOutlined style={{ color: token.purple5 }} />{t('wfd.legendBranch')}</span>
      {stroke(token.colorTextTertiary, t('wfd.skip'), '4 3')}
      {stroke(token.colorError, t('wfd.legendReject'), '4 3')}
      {stroke(token.purple6, t('wfd.return'), '6 3')}
    </span>
  );
}
