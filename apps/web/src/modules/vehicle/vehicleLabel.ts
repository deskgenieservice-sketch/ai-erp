// 车辆显示:车牌 + 名称(名称就是车牌时只显示一次);name = 取双语名称的函数(format.pickName)
export function vehicleLabel(v: { plateNo: string; nameZh: string; nameEn: string }, name: (o: { nameZh: string; nameEn: string }) => string) {
  const n = name(v);
  return n && n !== v.plateNo ? `${v.plateNo} ${n}` : v.plateNo;
}
