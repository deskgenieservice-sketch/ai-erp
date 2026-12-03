// 车辆引用类型的显示(核心通用):显示车牌 + 名称,下拉再带核定载重;由 modules/index.tsx 引入即注册
import { registerRefKinds } from '../../utils/refKinds';
import { vehicleLabel } from './vehicleLabel';

registerRefKinds({
  vehicle: {
    label: (x, name) => vehicleLabel(x as never, name),
    optionLabel: (x, _l, name) => `${vehicleLabel(x as never, name)}${x.capacity ? ` · ${Number(x.capacity)}t` : ''}`,
  },
});
