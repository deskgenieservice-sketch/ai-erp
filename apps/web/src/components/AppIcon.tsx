// 图标按名称渲染。只登记用到的图标,避免把整个图标库打进包里
// 新增应用用到新图标:在下面 import 并加进 ICONS 即可
import {
  AccountBookOutlined, ApartmentOutlined, AppstoreOutlined, AuditOutlined, BgColorsOutlined, BuildOutlined,
  CalculatorOutlined, CarOutlined, CheckSquareOutlined, DatabaseOutlined, DiffOutlined, DollarOutlined, EyeOutlined, FileDoneOutlined, FileProtectOutlined,
  FileSearchOutlined, FileTextOutlined, FlagOutlined, FundOutlined, GlobalOutlined, InboxOutlined, LineChartOutlined,
  NotificationOutlined, PartitionOutlined, PayCircleOutlined, PrinterOutlined, ProjectOutlined, QuestionCircleOutlined,
  ProfileOutlined, ReadOutlined, ReconciliationOutlined, RobotOutlined, RollbackOutlined, SafetyCertificateOutlined, ScanOutlined, ScheduleOutlined, SendOutlined,
  ShopOutlined, ShoppingCartOutlined, ShoppingOutlined, SolutionOutlined, TeamOutlined, TransactionOutlined, TrophyOutlined, UserOutlined, WalletOutlined,
} from '@ant-design/icons';
import type { ComponentType, CSSProperties } from 'react';

const ICONS: Record<string, ComponentType<{ style?: CSSProperties }>> = {
  AccountBookOutlined, ApartmentOutlined, AppstoreOutlined, AuditOutlined, BgColorsOutlined, BuildOutlined,
  CalculatorOutlined, CarOutlined, CheckSquareOutlined, DatabaseOutlined, DiffOutlined, DollarOutlined, EyeOutlined, FileDoneOutlined, FileProtectOutlined,
  FileSearchOutlined, FileTextOutlined, FlagOutlined, FundOutlined, GlobalOutlined, InboxOutlined, LineChartOutlined,
  NotificationOutlined, PartitionOutlined, PayCircleOutlined, PrinterOutlined, ProjectOutlined, QuestionCircleOutlined,
  ProfileOutlined, ReadOutlined, ReconciliationOutlined, RobotOutlined, RollbackOutlined, SafetyCertificateOutlined, ScanOutlined, ScheduleOutlined, SendOutlined,
  ShopOutlined, ShoppingCartOutlined, ShoppingOutlined, SolutionOutlined, TeamOutlined, TransactionOutlined, TrophyOutlined, UserOutlined, WalletOutlined,
};

/** 彩色圆角方块图标(对应样例工作台的应用图标) */
export function AppIcon({ name, color, size = 40, muted }: { name: string; color: string; size?: number; muted?: boolean }) {
  const Icon = ICONS[name] ?? AppstoreOutlined;
  const bg = muted ? '#bfbfbf' : color;
  return (
    <span
      style={{
        width: size, height: size, borderRadius: Math.max(6, size / 5), flex: 'none',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        background: `linear-gradient(135deg, ${bg}, ${bg}cc)`, boxShadow: muted ? 'none' : `0 3px 8px ${bg}40`,
      }}
    >
      <Icon style={{ color: '#fff', fontSize: size * 0.5 }} />
    </span>
  );
}
