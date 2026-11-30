// 门店取价 / 日结价格核对的注册接口:门店是零售 / 餐饮 / 酒店的底座,不能反向依赖零售,
// 所以日结单取价(priceOf)与审核事实(settlementPriceFacts)由零售在加载时注册进来;没人注册就当「价格表里没价」。
import { ItemPrice, Prisma } from '@prisma/client';
import type { DocRecord, ReviewFact } from '../docengine/doc-def';

type Db = Prisma.TransactionClient;
/** 某门店某日某商品的现行价格(促销优先于标价);无价时 list / promo / price 为 null */
export interface StorePrice { list: ItemPrice | null; promo: ItemPrice | null; price: Prisma.Decimal | null; isPromo: boolean }
export type StorePriceResolver = (db: Db, storeId: string | null, itemId: string, at: Date, excludeDocId?: string) => Promise<StorePrice>;
export type SettlementFacts = (db: Db, d: DocRecord) => Promise<ReviewFact[]>;

let resolver: StorePriceResolver | null = null;
let factsFn: SettlementFacts | null = null;

/** 零售注册取价函数(重复注册报错) */
export function registerStorePriceResolver(fn: StorePriceResolver) {
  if (resolver) throw new Error('门店取价函数重复注册');
  resolver = fn;
}

/** 零售注册日结价格核对(重复注册报错) */
export function registerSettlementFacts(fn: SettlementFacts) {
  if (factsFn) throw new Error('日结价格核对重复注册');
  factsFn = fn;
}

/** 取价;没有注册取价函数时与「价格表里没价」同样的空值 */
export async function storePriceOf(db: Db, storeId: string | null, itemId: string, at: Date, excludeDocId?: string): Promise<StorePrice> {
  return resolver ? resolver(db, storeId, itemId, at, excludeDocId) : { list: null, promo: null, price: null, isPromo: false };
}

/** 日结价格核对;没有注册时没有额外事实 */
export async function storeSettlementFacts(db: Db, d: DocRecord): Promise<ReviewFact[]> {
  return factsFn ? factsFn(db, d) : [];
}
