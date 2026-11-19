import { DownOutlined, RightOutlined } from '@ant-design/icons';
import { ReactNode, useState } from 'react';

/** 单据分组(基本信息/业务信息),可折叠,对应样例 */
export function DocSection({ title, children, extra }: { title: ReactNode; children: ReactNode; extra?: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div>
      <div className="erp-section-title" onClick={() => setOpen(!open)} role="button" aria-expanded={open}>
        <span className="flex-1">{title}</span>
        {extra}
        <span className="ml-2 text-gray-400">{open ? <DownOutlined /> : <RightOutlined />}</span>
      </div>
      <div style={{ display: open ? 'block' : 'none' }}>{children}</div>
    </div>
  );
}
