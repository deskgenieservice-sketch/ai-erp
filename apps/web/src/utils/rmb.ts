// 金额转中文大写(财务单据用)
// 规则:
//  1. 数字 零壹贰叁肆伍陆柒捌玖,位权 拾佰仟,节权 万 亿 万亿(每 4 位一节)
//  2. 节内连续的 0 只读一个「零」,节末的 0 不读;如 100200 → 壹拾万零贰佰
//  3. 某节为 0 被跳过、而后面还有非 0 的低位时补一个「零」;如 100000001 → 壹亿零壹
//  4. 精确到分(四舍五入);无角分时以「元整」结尾,有角无分以「整」结尾;负数前加「负」
const DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const POS = ['', '拾', '佰', '仟'];
const SECTION = ['', '万', '亿', '万亿'];

/** 把 0~9999 转成大写(不含节权);全 0 返回空串 */
function section(n: number): string {
  let out = '';
  let pendingZero = false;
  for (let i = 3; i >= 0; i--) {
    const d = Math.floor(n / 10 ** i) % 10;
    if (d === 0) {
      if (out) pendingZero = true;
      continue;
    }
    if (pendingZero) out += '零';
    pendingZero = false;
    out += DIGITS[d] + POS[i];
  }
  return out;
}

/** 非负整数(元)转大写 */
function integerPart(n: number): string {
  if (n === 0) return '';
  const parts: number[] = [];
  for (let x = n; x > 0; x = Math.floor(x / 10000)) parts.push(x % 10000);
  let out = '';
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (p === 0) continue;
    // 高位已有内容、本节不足 1000(千位为 0)时,中间需要补「零」
    if (out && p < 1000) out += '零';
    out += section(p) + SECTION[i];
  }
  return out;
}

export function toChineseAmount(n: number): string {
  if (!Number.isFinite(n)) return '';
  const cents = Math.round(Math.abs(n) * 100);
  if (cents === 0) return '零元整';
  // 超出支持范围(万亿级以上)直接返回数字,避免输出错误大写
  if (cents >= 1e18) return String(n);
  const yuan = Math.floor(cents / 100);
  const jiao = Math.floor(cents / 10) % 10;
  const fen = cents % 10;

  let out = n < 0 ? '负' : '';
  if (yuan > 0) out += integerPart(yuan) + '元';
  if (jiao === 0 && fen === 0) return out + '整';
  if (jiao > 0) out += DIGITS[jiao] + '角';
  // 有元无角却有分:补「零」,如 1.05 → 壹元零伍分
  else if (yuan > 0) out += '零';
  if (fen > 0) out += DIGITS[fen] + '分';
  else out += '整';
  return out;
}
