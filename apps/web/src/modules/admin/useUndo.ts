// 可撤销的编辑状态:每次修改压入历史,撤销 / 重做在历史里前后移动
// 连续输入同一个字段(tag 相同、间隔 < 800ms)合并成一步,避免一个字一步
// 状态放在 ref 里同步更新(不放进 setState 的更新函数:严格模式下更新函数会执行两次,历史会重复压栈)
import { useCallback, useRef, useState } from 'react';

const MERGE_MS = 800;
const LIMIT = 100;

export function useUndo<T>(initial: T) {
  const cur = useRef(initial);
  const past = useRef<T[]>([]);
  const future = useRef<T[]>([]);
  const last = useRef<{ tag?: string; at: number }>({ at: 0 });
  const [, render] = useState(0);
  const refresh = () => render((n) => n + 1);

  /** 修改;tag 用于合并连续输入(如 `${key}.name`),不传则每次都单独成一步 */
  const set = useCallback((updater: (prev: T) => T, tag?: string) => {
    const prev = cur.current;
    const next = updater(prev);
    if (next === prev) return;
    const now = Date.now();
    const merge = tag && last.current.tag === tag && now - last.current.at < MERGE_MS;
    if (!merge) past.current = [...past.current.slice(-(LIMIT - 1)), prev];
    future.current = [];
    last.current = { tag, at: now };
    cur.current = next;
    refresh();
  }, []);

  const undo = useCallback(() => {
    const prev = past.current.at(-1);
    if (prev === undefined) return;
    past.current = past.current.slice(0, -1);
    future.current = [cur.current, ...future.current];
    last.current = { at: 0 };
    cur.current = prev;
    refresh();
  }, []);

  const redo = useCallback(() => {
    const next = future.current[0];
    if (next === undefined) return;
    future.current = future.current.slice(1);
    past.current = [...past.current, cur.current];
    last.current = { at: 0 };
    cur.current = next;
    refresh();
  }, []);

  /** 换一份数据(切换单据类型 / 保存后重新载入):清空历史 */
  const reset = useCallback((value: T) => {
    past.current = [];
    future.current = [];
    last.current = { at: 0 };
    cur.current = value;
    refresh();
  }, []);

  return { state: cur.current, set, undo, redo, reset, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}
