// 推荐开通端到端测试:POST /setup/quick、/setup/people,部门 / 岗位 / 用户编码与英文名选填(docs/ARCHITECTURE.md §19)
// ⚠️ 只能对「全新 seed:prod 初始化」的空库跑(会改公司、建部门岗位人员);跑完库里留有测试数据,用完删库。
// 用法:node scripts/quick-setup-test.mjs <API地址,如 http://127.0.0.1:3101/api> <admin初始密码>
const API = process.argv[2];
const INIT = process.argv[3];
if (!API || !INIT) { console.error('用法:node scripts/quick-setup-test.mjs <API地址> <admin初始密码>'); process.exit(2); }
const NEWPWD = 'Setup@2026x';
let token = '';
let fails = 0;

async function call(method, path, body, expectFail = false) {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!expectFail && j.code !== 0) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
  return expectFail ? { status: r.status, ...j } : j.data;
}
function check(ok, msg) { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; }

// 登录 + 首登改密
let r = await call('POST', '/auth/login', { username: 'admin', password: INIT }).catch(() => null);
if (r) { token = r.token; if (r.mustChangePwd) { await call('POST', '/auth/change-password', { oldPassword: INIT, newPassword: NEWPWD }); } }
token = ''; r = await call('POST', '/auth/login', { username: 'admin', password: NEWPWD }); token = r.token;

let st = await call('GET', '/setup/status');
check(st.needed && !st.mode, `初始状态 needed=${st.needed} mode=${st.mode}`);
check(st.countries?.length > 50 && st.countries.some((c) => c.code === 'NG' && c.currency === 'NGN'), `国家清单 ${st.countries?.length} 个`);

// 反例:行业为空
const bad = await call('POST', '/setup/quick', { nameZh: 'X', country: 'NG', industries: [] }, true);
check(bad.status === 400, `行业为空被拒 ${bad.status}`);

// 一键开通
const t0 = Date.now();
const q = await call('POST', '/setup/quick', { nameZh: '测试国际工程有限公司', country: 'NG', industries: ['engineering', 'trade'] });
console.log('quick ->', JSON.stringify(q), `${Date.now() - t0}ms`);
check(q.baseCurrency === 'NGN' && /^\d{4}-\d{2}$/.test(q.startPeriod), `帐套 ${q.baseCurrency} ${q.startPeriod}`);
check(q.depts > 3 && q.positions > 5 && q.rolesApplied, `部门 ${q.depts} 岗位 ${q.positions} 角色已配 ${q.rolesApplied}`);

st = await call('GET', '/setup/status');
console.log('steps', st.steps.map((s) => `${s.key}:${s.done ? '✓' : '·'}`).join(' '), 'counts', JSON.stringify(st.counts));
check(st.mode === 'recommended' && st.company.nameEn === '测试国际工程有限公司', `模式 ${st.mode},英文名回退 ${st.company.nameEn}`);
check(st.counts.positionsWithoutRoles === 0, `无角色岗位 ${st.counts.positionsWithoutRoles}`);
check(st.company.modules.includes('eng_project') && st.company.modules.includes('trade_intl'), `模块 ${st.company.modules.length} 个`);

// 重复开通不重复建
const q2 = await call('POST', '/setup/quick', { nameZh: '测试国际工程有限公司', country: 'NG', industries: ['engineering', 'trade'] });
check(q2.depts === 0 && q2.positions === 0, `重复开通新建 部门${q2.depts} 岗位${q2.positions}`);

// 批量加人:财务经理(负责人级)、不选岗位、英文名
const orgs = await call('GET', '/iam/orgs');
const fin = orgs.find((o) => o.code === 'FIN');
const sal = orgs.find((o) => o.code === 'SAL');
const positions = await call('GET', '/iam/positions');
const finMgr = positions.find((p) => p.code === 'FIN-MGR');
const salMgr = positions.find((p) => p.code === 'SAL-MGR');
const people = await call('POST', '/setup/people', { items: [
  { nameZh: '张三', deptId: fin.id, positionId: finMgr.id },
  { nameZh: '李四', deptId: fin.id },
  { nameZh: 'John Okafor', deptId: sal.id },
] });
console.log('people ->', people.map((p) => `${p.nameZh}/${p.username}/leader=${p.leader}/pos=${positions.find((x) => x.id === p.positionId)?.code}`).join('  '));
check(people.length === 3 && people[0].leader && !people[1].leader, '财务经理自动设负责人,普通人不设');
check(positions.find((x) => x.id === people[1].positionId)?.level !== 'head', '不选岗位时挂普通岗位');
const orgs2 = await call('GET', '/iam/orgs');
check(orgs2.find((o) => o.id === fin.id).leaderId === people[0].id, '财务部负责人已写入');

// 反例:岗位不属于该部门
const bad2 = await call('POST', '/setup/people', { items: [{ nameZh: '错', deptId: fin.id, positionId: salMgr.id }] }, true);
check(bad2.status === 400, `岗位不属于部门被拒 ${bad2.status}`);

st = await call('GET', '/setup/status');
check(st.steps.find((s) => s.key === 'people').done && st.steps.find((s) => s.key === 'finance').done, '人员、财务底座步骤已完成(不再卡负责人 / 银行)');

// 后台:部门、岗位、用户不填编码 / 英文名
const co = orgs2.find((o) => o.type === 'company');
const dept = await call('POST', '/iam/orgs', { nameZh: '测试部', type: 'dept', parentId: co.id });
check(/^DP\d{3}$/.test(dept.code) && dept.nameEn === '测试部', `新部门编码 ${dept.code} 英文名 ${dept.nameEn}`);
const pos = await call('POST', '/iam/positions', { nameZh: '测试员', deptId: dept.id });
check(pos.code === `${dept.code}-01` && pos.nameEn === '测试员', `新岗位编码 ${pos.code}`);
const pos2 = await call('POST', '/iam/positions', { nameZh: '测试员二', deptId: dept.id });
check(pos2.code === `${dept.code}-02`, `第二个岗位编码 ${pos2.code}`);
const user = await call('POST', '/iam/users', { nameZh: '王五', deptId: dept.id });
const users = await call('GET', `/iam/users?keyword=${encodeURIComponent('王五')}`);
check(users.items[0]?.nameEn === '王五', `新用户 ${user.username} 英文名 ${users.items[0]?.nameEn}`);
const badCo = await call('POST', '/iam/orgs', { nameZh: '子公司', type: 'company' }, true);
check(badCo.status === 400, `公司不填编码被拒 ${badCo.status}`);
// 编辑不传编码 = 不变
await call('PUT', `/iam/orgs/${dept.id}`, { nameZh: '测试部改', type: 'dept', parentId: co.id });
const orgs3 = await call('GET', '/iam/orgs');
const d3 = orgs3.find((o) => o.id === dept.id);
check(d3.code === dept.code && d3.nameEn === '测试部改', `编辑后编码 ${d3.code} 英文名 ${d3.nameEn}`);

// 表单原样带回自动英文名、只改中文名 → 英文名跟着变;填了真英文名 → 不再跟
await call('PUT', `/iam/orgs/${dept.id}`, { nameZh: '测试部二', nameEn: '测试部改', type: 'dept', parentId: co.id });
let d4 = (await call('GET', '/iam/orgs')).find((o) => o.id === dept.id);
check(d4.nameEn === '测试部二', `只改中文名英文名跟随 ${d4.nameEn}`);
await call('PUT', `/iam/orgs/${dept.id}`, { nameZh: '测试部二', nameEn: 'Test Dept', type: 'dept', parentId: co.id });
await call('PUT', `/iam/orgs/${dept.id}`, { nameZh: '测试部三', nameEn: 'Test Dept', type: 'dept', parentId: co.id });
d4 = (await call('GET', '/iam/orgs')).find((o) => o.id === dept.id);
check(d4.nameEn === 'Test Dept', `真英文名保留 ${d4.nameEn}`);
const pAll = await call('GET', '/iam/positions');
const p1 = pAll.find((x) => x.id === pos.id);
await call('PUT', `/iam/positions/${pos.id}`, { ...Object.fromEntries(Object.entries(p1).filter(([k]) => ['code', 'nameZh', 'nameEn', 'deptId', 'isActive', 'sort', 'duty', 'level'].includes(k))), nameZh: '测试员改' });
const p2 = (await call('GET', '/iam/positions')).find((x) => x.id === pos.id);
check(p2.nameEn === '测试员改' && p2.code === pos.code, `岗位改名英文名跟随 ${p2.nameEn}`);
const u1 = users.items[0];
await call('PUT', `/iam/users/${u1.id}`, { nameZh: '王五五', nameEn: '王五', deptId: dept.id });
const u2 = (await call('GET', `/iam/users?keyword=${encodeURIComponent('王五五')}`)).items[0];
check(u2?.nameEn === '王五五', `用户改名英文名跟随 ${u2?.nameEn}`);

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
