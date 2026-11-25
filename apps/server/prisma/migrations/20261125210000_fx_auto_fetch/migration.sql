-- AlterTable
ALTER TABLE "AssetChange" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "AssetRequest" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "Bid" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "Bom" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "BusinessPlan" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "BusinessTrip" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "CommissionSettlement" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ConstructionLog" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ContractApproval" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "CostAllocation" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "CostBudget" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "Currency" ALTER COLUMN "rateToBase" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "DailySettlement" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "DeliveryNote" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "DepositPayment" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "DormCheckin" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "DormCheckout" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "EquipmentUsage" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ExchangeRate" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'manual',
ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ExpenseClaimLine" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ExportRefund" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "FinalSettlement" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "FixedAsset" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "FundBill" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "GoodsReceipt" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "GroupMeal" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "HiringRequest" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "HrOnboard" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "HrResign" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "HrTransfer" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "Invoice" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "KitchenIssue" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "KitchenProduction" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "LaborTimesheet" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "LandedCost" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "LeaveRequest" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "LoanBill" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "MainContract" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "MarketingActivity" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "MaterialIssue" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "MaterialPlan" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "MaterialReturn" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "MemberTopup" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "NightAudit" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "Opportunity" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "OverseasTrip" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "OwnerMeasurement" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "PaymentRequest" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "Payroll" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "PermRequest" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "PoaRequest" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "PriceChange" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ProductionIssue" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ProductionOrder" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ProductionReceipt" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ProductionReturn" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ProgressReport" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ProjectSetup" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "Promotion" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "PurchaseInquiry" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "PurchaseOrder" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "PurchaseRequisition" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "PurchaseReturn" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "QualityInspection" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "Quotation" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "RetentionRelease" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "SafetyInspection" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "SalesContract" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "SalesReturn" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "SchedulePlan" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "SealRequest" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "ServiceTicket" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "StockCount" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "StockTransfer" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "StoreRequisition" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "SubContract" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "SubSettlement" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "SuppliesRequest" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "TravelClaim" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "Trip" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "TripExpense" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "TripPod" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "VariationOrder" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "VehicleService" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "VoucherLine" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "Waybill" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- AlterTable
ALTER TABLE "WorkReport" ALTER COLUMN "rate" SET DATA TYPE DECIMAL(18,10);

-- 预置 ISO 4217 全部现行流通货币(默认停用、默认汇率 0;启用后由汇率自动抓取补齐)
INSERT INTO "Currency"(code, "nameZh", "nameEn", symbol, "rateToBase", "isBase", "isActive", sort) VALUES
('AED', '阿联酋迪拉姆', 'UAE Dirham', 'د.إ', 0, false, false, 100),
('AFN', '阿富汗尼', 'Afghan Afghani', '؋', 0, false, false, 101),
('ALL', '阿尔巴尼亚列克', 'Albanian Lek', 'L', 0, false, false, 102),
('AMD', '亚美尼亚德拉姆', 'Armenian Dram', '֏', 0, false, false, 103),
('AOA', '安哥拉宽扎', 'Angolan Kwanza', 'Kz', 0, false, false, 104),
('ARS', '阿根廷比索', 'Argentine Peso', '$', 0, false, false, 105),
('AUD', '澳大利亚元', 'Australian Dollar', 'A$', 0, false, false, 106),
('AWG', '阿鲁巴弗罗林', 'Aruban Florin', 'ƒ', 0, false, false, 107),
('AZN', '阿塞拜疆马纳特', 'Azerbaijani Manat', '₼', 0, false, false, 108),
('BAM', '波黑可兑换马克', 'Bosnia-Herzegovina Convertible Mark', 'KM', 0, false, false, 109),
('BBD', '巴巴多斯元', 'Barbadian Dollar', 'Bds$', 0, false, false, 110),
('BDT', '孟加拉塔卡', 'Bangladeshi Taka', '৳', 0, false, false, 111),
('BGN', '保加利亚列弗', 'Bulgarian Lev', 'лв', 0, false, false, 112),
('BHD', '巴林第纳尔', 'Bahraini Dinar', 'BD', 0, false, false, 113),
('BIF', '布隆迪法郎', 'Burundian Franc', 'FBu', 0, false, false, 114),
('BMD', '百慕大元', 'Bermudian Dollar', 'BD$', 0, false, false, 115),
('BND', '文莱元', 'Brunei Dollar', 'B$', 0, false, false, 116),
('BOB', '玻利维亚诺', 'Bolivian Boliviano', 'Bs.', 0, false, false, 117),
('BRL', '巴西雷亚尔', 'Brazilian Real', 'R$', 0, false, false, 118),
('BSD', '巴哈马元', 'Bahamian Dollar', 'B$', 0, false, false, 119),
('BTN', '不丹努尔特鲁姆', 'Bhutanese Ngultrum', 'Nu.', 0, false, false, 120),
('BWP', '博茨瓦纳普拉', 'Botswana Pula', 'P', 0, false, false, 121),
('BYN', '白俄罗斯卢布', 'Belarusian Ruble', 'Br', 0, false, false, 122),
('BZD', '伯利兹元', 'Belize Dollar', 'BZ$', 0, false, false, 123),
('CAD', '加拿大元', 'Canadian Dollar', 'C$', 0, false, false, 124),
('CDF', '刚果法郎', 'Congolese Franc', 'FC', 0, false, false, 125),
('CHF', '瑞士法郎', 'Swiss Franc', 'CHF', 0, false, false, 126),
('CLP', '智利比索', 'Chilean Peso', '$', 0, false, false, 127),
('COP', '哥伦比亚比索', 'Colombian Peso', '$', 0, false, false, 128),
('CRC', '哥斯达黎加科朗', 'Costa Rican Colon', '₡', 0, false, false, 129),
('CUP', '古巴比索', 'Cuban Peso', '$', 0, false, false, 130),
('CVE', '佛得角埃斯库多', 'Cape Verdean Escudo', '$', 0, false, false, 131),
('CZK', '捷克克朗', 'Czech Koruna', 'Kč', 0, false, false, 132),
('DJF', '吉布提法郎', 'Djiboutian Franc', 'Fdj', 0, false, false, 133),
('DKK', '丹麦克朗', 'Danish Krone', 'kr', 0, false, false, 134),
('DOP', '多米尼加比索', 'Dominican Peso', 'RD$', 0, false, false, 135),
('DZD', '阿尔及利亚第纳尔', 'Algerian Dinar', 'DA', 0, false, false, 136),
('EGP', '埃及镑', 'Egyptian Pound', 'E£', 0, false, false, 137),
('ERN', '厄立特里亚纳克法', 'Eritrean Nakfa', 'Nfk', 0, false, false, 138),
('ETB', '埃塞俄比亚比尔', 'Ethiopian Birr', 'Br', 0, false, false, 139),
('FJD', '斐济元', 'Fijian Dollar', 'FJ$', 0, false, false, 140),
('FKP', '福克兰群岛镑', 'Falkland Islands Pound', '£', 0, false, false, 141),
('GBP', '英镑', 'British Pound Sterling', '£', 0, false, false, 142),
('GEL', '格鲁吉亚拉里', 'Georgian Lari', '₾', 0, false, false, 143),
('GIP', '直布罗陀镑', 'Gibraltar Pound', '£', 0, false, false, 144),
('GMD', '冈比亚达拉西', 'Gambian Dalasi', 'D', 0, false, false, 145),
('GNF', '几内亚法郎', 'Guinean Franc', 'FG', 0, false, false, 146),
('GTQ', '危地马拉格查尔', 'Guatemalan Quetzal', 'Q', 0, false, false, 147),
('GYD', '圭亚那元', 'Guyanese Dollar', 'G$', 0, false, false, 148),
('HKD', '港元', 'Hong Kong Dollar', 'HK$', 0, false, false, 149),
('HNL', '洪都拉斯伦皮拉', 'Honduran Lempira', 'L', 0, false, false, 150),
('HTG', '海地古德', 'Haitian Gourde', 'G', 0, false, false, 151),
('HUF', '匈牙利福林', 'Hungarian Forint', 'Ft', 0, false, false, 152),
('IDR', '印度尼西亚盾', 'Indonesian Rupiah', 'Rp', 0, false, false, 153),
('ILS', '以色列新谢克尔', 'Israeli New Shekel', '₪', 0, false, false, 154),
('INR', '印度卢比', 'Indian Rupee', '₹', 0, false, false, 155),
('IQD', '伊拉克第纳尔', 'Iraqi Dinar', 'ع.د', 0, false, false, 156),
('IRR', '伊朗里亚尔', 'Iranian Rial', '﷼', 0, false, false, 157),
('ISK', '冰岛克朗', 'Icelandic Krona', 'kr', 0, false, false, 158),
('JMD', '牙买加元', 'Jamaican Dollar', 'J$', 0, false, false, 159),
('JOD', '约旦第纳尔', 'Jordanian Dinar', 'JD', 0, false, false, 160),
('JPY', '日元', 'Japanese Yen', '¥', 0, false, false, 161),
('KES', '肯尼亚先令', 'Kenyan Shilling', 'KSh', 0, false, false, 162),
('KGS', '吉尔吉斯斯坦索姆', 'Kyrgyzstani Som', 'с', 0, false, false, 163),
('KHR', '柬埔寨瑞尔', 'Cambodian Riel', '៛', 0, false, false, 164),
('KMF', '科摩罗法郎', 'Comorian Franc', 'CF', 0, false, false, 165),
('KPW', '朝鲜元', 'North Korean Won', '₩', 0, false, false, 166),
('KRW', '韩元', 'South Korean Won', '₩', 0, false, false, 167),
('KWD', '科威特第纳尔', 'Kuwaiti Dinar', 'KD', 0, false, false, 168),
('KYD', '开曼群岛元', 'Cayman Islands Dollar', 'CI$', 0, false, false, 169),
('KZT', '哈萨克斯坦坚戈', 'Kazakhstani Tenge', '₸', 0, false, false, 170),
('LAK', '老挝基普', 'Lao Kip', '₭', 0, false, false, 171),
('LBP', '黎巴嫩镑', 'Lebanese Pound', 'L£', 0, false, false, 172),
('LKR', '斯里兰卡卢比', 'Sri Lankan Rupee', 'Rs', 0, false, false, 173),
('LRD', '利比里亚元', 'Liberian Dollar', 'L$', 0, false, false, 174),
('LSL', '莱索托洛蒂', 'Lesotho Loti', 'L', 0, false, false, 175),
('LYD', '利比亚第纳尔', 'Libyan Dinar', 'LD', 0, false, false, 176),
('MAD', '摩洛哥迪拉姆', 'Moroccan Dirham', 'DH', 0, false, false, 177),
('MDL', '摩尔多瓦列伊', 'Moldovan Leu', 'L', 0, false, false, 178),
('MGA', '马达加斯加阿里亚里', 'Malagasy Ariary', 'Ar', 0, false, false, 179),
('MKD', '北马其顿代纳尔', 'Macedonian Denar', 'ден', 0, false, false, 180),
('MMK', '缅甸元', 'Myanmar Kyat', 'K', 0, false, false, 181),
('MNT', '蒙古图格里克', 'Mongolian Tugrik', '₮', 0, false, false, 182),
('MOP', '澳门元', 'Macanese Pataca', 'MOP$', 0, false, false, 183),
('MRU', '毛里塔尼亚乌吉亚', 'Mauritanian Ouguiya', 'UM', 0, false, false, 184),
('MUR', '毛里求斯卢比', 'Mauritian Rupee', 'Rs', 0, false, false, 185),
('MVR', '马尔代夫拉菲亚', 'Maldivian Rufiyaa', 'Rf', 0, false, false, 186),
('MWK', '马拉维克瓦查', 'Malawian Kwacha', 'MK', 0, false, false, 187),
('MXN', '墨西哥比索', 'Mexican Peso', 'Mex$', 0, false, false, 188),
('MYR', '马来西亚林吉特', 'Malaysian Ringgit', 'RM', 0, false, false, 189),
('MZN', '莫桑比克梅蒂卡尔', 'Mozambican Metical', 'MT', 0, false, false, 190),
('NAD', '纳米比亚元', 'Namibian Dollar', 'N$', 0, false, false, 191),
('NIO', '尼加拉瓜科多巴', 'Nicaraguan Cordoba', 'C$', 0, false, false, 192),
('NOK', '挪威克朗', 'Norwegian Krone', 'kr', 0, false, false, 193),
('NPR', '尼泊尔卢比', 'Nepalese Rupee', 'Rs', 0, false, false, 194),
('NZD', '新西兰元', 'New Zealand Dollar', 'NZ$', 0, false, false, 195),
('OMR', '阿曼里亚尔', 'Omani Rial', 'ر.ع.', 0, false, false, 196),
('PAB', '巴拿马巴波亚', 'Panamanian Balboa', 'B/.', 0, false, false, 197),
('PEN', '秘鲁索尔', 'Peruvian Sol', 'S/', 0, false, false, 198),
('PGK', '巴布亚新几内亚基那', 'Papua New Guinean Kina', 'K', 0, false, false, 199),
('PHP', '菲律宾比索', 'Philippine Peso', '₱', 0, false, false, 200),
('PKR', '巴基斯坦卢比', 'Pakistani Rupee', 'Rs', 0, false, false, 201),
('PLN', '波兰兹罗提', 'Polish Zloty', 'zł', 0, false, false, 202),
('PYG', '巴拉圭瓜拉尼', 'Paraguayan Guarani', '₲', 0, false, false, 203),
('QAR', '卡塔尔里亚尔', 'Qatari Riyal', 'QR', 0, false, false, 204),
('RON', '罗马尼亚列伊', 'Romanian Leu', 'lei', 0, false, false, 205),
('RSD', '塞尔维亚第纳尔', 'Serbian Dinar', 'din', 0, false, false, 206),
('RUB', '俄罗斯卢布', 'Russian Ruble', '₽', 0, false, false, 207),
('RWF', '卢旺达法郎', 'Rwandan Franc', 'FRw', 0, false, false, 208),
('SAR', '沙特里亚尔', 'Saudi Riyal', 'SR', 0, false, false, 209),
('SBD', '所罗门群岛元', 'Solomon Islands Dollar', 'SI$', 0, false, false, 210),
('SCR', '塞舌尔卢比', 'Seychellois Rupee', 'SR', 0, false, false, 211),
('SDG', '苏丹镑', 'Sudanese Pound', 'SDG', 0, false, false, 212),
('SEK', '瑞典克朗', 'Swedish Krona', 'kr', 0, false, false, 213),
('SGD', '新加坡元', 'Singapore Dollar', 'S$', 0, false, false, 214),
('SHP', '圣赫勒拿镑', 'Saint Helena Pound', '£', 0, false, false, 215),
('SLE', '塞拉利昂利昂', 'Sierra Leonean Leone', 'Le', 0, false, false, 216),
('SOS', '索马里先令', 'Somali Shilling', 'Sh', 0, false, false, 217),
('SRD', '苏里南元', 'Surinamese Dollar', 'Sr$', 0, false, false, 218),
('SSP', '南苏丹镑', 'South Sudanese Pound', 'SSP', 0, false, false, 219),
('STN', '圣多美和普林西比多布拉', 'Sao Tome and Principe Dobra', 'Db', 0, false, false, 220),
('SYP', '叙利亚镑', 'Syrian Pound', '£S', 0, false, false, 221),
('SZL', '斯威士兰里兰吉尼', 'Swazi Lilangeni', 'E', 0, false, false, 222),
('THB', '泰铢', 'Thai Baht', '฿', 0, false, false, 223),
('TJS', '塔吉克斯坦索莫尼', 'Tajikistani Somoni', 'SM', 0, false, false, 224),
('TMT', '土库曼斯坦马纳特', 'Turkmenistani Manat', 'm', 0, false, false, 225),
('TND', '突尼斯第纳尔', 'Tunisian Dinar', 'DT', 0, false, false, 226),
('TOP', '汤加潘加', 'Tongan Paanga', 'T$', 0, false, false, 227),
('TRY', '土耳其里拉', 'Turkish Lira', '₺', 0, false, false, 228),
('TTD', '特立尼达和多巴哥元', 'Trinidad and Tobago Dollar', 'TT$', 0, false, false, 229),
('TWD', '新台币', 'New Taiwan Dollar', 'NT$', 0, false, false, 230),
('TZS', '坦桑尼亚先令', 'Tanzanian Shilling', 'TSh', 0, false, false, 231),
('UAH', '乌克兰格里夫纳', 'Ukrainian Hryvnia', '₴', 0, false, false, 232),
('UGX', '乌干达先令', 'Ugandan Shilling', 'USh', 0, false, false, 233),
('UYU', '乌拉圭比索', 'Uruguayan Peso', '$U', 0, false, false, 234),
('UZS', '乌兹别克斯坦索姆', 'Uzbekistani Som', 'soʻm', 0, false, false, 235),
('VES', '委内瑞拉玻利瓦尔', 'Venezuelan Bolivar', 'Bs.S', 0, false, false, 236),
('VND', '越南盾', 'Vietnamese Dong', '₫', 0, false, false, 237),
('VUV', '瓦努阿图瓦图', 'Vanuatu Vatu', 'VT', 0, false, false, 238),
('WST', '萨摩亚塔拉', 'Samoan Tala', 'WS$', 0, false, false, 239),
('XAF', '中非法郎', 'Central African CFA Franc', 'FCFA', 0, false, false, 240),
('XCD', '东加勒比元', 'East Caribbean Dollar', 'EC$', 0, false, false, 241),
('XCG', '加勒比盾', 'Caribbean Guilder', 'Cg', 0, false, false, 242),
('XOF', '西非法郎', 'West African CFA Franc', 'CFA', 0, false, false, 243),
('XPF', '太平洋法郎', 'CFP Franc', '₣', 0, false, false, 244),
('YER', '也门里亚尔', 'Yemeni Rial', '﷼', 0, false, false, 245),
('ZAR', '南非兰特', 'South African Rand', 'R', 0, false, false, 246),
('ZMW', '赞比亚克瓦查', 'Zambian Kwacha', 'ZK', 0, false, false, 247),
('ZWG', '津巴布韦金元', 'Zimbabwe Gold', 'ZiG', 0, false, false, 248)
ON CONFLICT (code) DO NOTHING;
