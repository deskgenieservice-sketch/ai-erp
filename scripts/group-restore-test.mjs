// 「一次建好集团」+「还原 / 清空到出厂」端到端测试(docs/ARCHITECTURE.md §3、§19)
// ⚠️ 只能对临时库跑:会建下属公司、还原备份、最后把整个库清空到出厂状态。
//   服务端须用临时库的 DATABASE_URL 启动,并设 BACKUP_DIR 指向临时目录(本脚本会往里放一个坏文件测回滚)。
// 用法:node scripts/group-restore-test.mjs <API地址> <admin当前密码> <BACKUP_DIR>
// 一键跑:bash .tmp/group-restore-run.sh
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [API, PWD, BACKUP_DIR] = process.argv.slice(2);
if (!API || !PWD || !BACKUP_DIR) { console.error('用法:node scripts/group-restore-test.mjs <API地址> <admin当前密码> <BACKUP_DIR>'); process.exit(2); }
let token = '';
let fails = 0;

async function call(method, path, body, expectFail = false) {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!expectFail && j.code !== 0) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
  return expectFail ? { status: r.status, ...j } : j.data;
}
function check(ok, msg) { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; }
async function login(pwd = PWD) { token = ''; const r = await call('POST', '/auth/login', { username: 'admin', password: pwd }); token = r.token; return r; }
const orgs = () => call('GET', '/iam/orgs');

await login();
const st0 = await call('GET', '/setup/status');
const root = st0.company;

// ---------------- 一次建好集团 ----------------
const subs = [
  { nameZh: '加纳贸易子公司', country: 'GH', industries: ['trade'] },
  { nameZh: '几内亚工程子公司', code: 'GN-SUB', country: 'GN', industries: ['engineering'] },
];
const dup = await call('POST', '/setup/quick', { nameZh: root.nameZh, country: root.country ?? 'NG', industries: root.industries.length ? root.industries : ['general'], subsidiaries: [{ ...subs[1] }, { ...subs[1], nameZh: '重复' }] }, true);
check(dup.status === 400, `同批下属公司编码重复被拒 ${dup.status}`);

const q = await call('POST', '/setup/quick', { nameZh: root.nameZh, country: root.country ?? 'NG', industries: root.industries.length ? root.industries : ['general'], subsidiaries: subs });
console.log('quick.subsidiaries ->', JSON.stringify(q.subsidiaries));
const [gh, gn] = q.subsidiaries;
check(gh?.created && gh.code === 'GH01' && gh.baseCurrency === 'GHS', `加纳子公司 编码 ${gh?.code}(自动)本位币 ${gh?.baseCurrency}`);
check(gn?.created && gn.code === 'GN-SUB' && gn.baseCurrency === 'GNF', `几内亚子公司 编码 ${gn?.code} 本位币 ${gn?.baseCurrency}`);
check(gh?.depts > 0 && gh.positions > 0 && gn?.depts > 0 && gn.positions > 0, `子公司部门岗位 GH ${gh?.depts}/${gh?.positions} GN ${gn?.depts}/${gn?.positions}`);

let all = await orgs();
const ghFin = all.find((o) => o.code === 'GH01-FIN');
check(!!ghFin && ghFin.parentId === gh.id, `GH01-FIN 挂在加纳子公司下`);
check(!!all.find((o) => o.code === 'FIN' && o.parentId === root.id), '母公司 FIN 不受影响');
check(!all.find((o) => o.code === 'GN-SUB-SAL'), `工程子公司不建销售部(按自己的行业推荐)`);
const positions = await call('GET', '/iam/positions');
const ghMgr = positions.find((p) => p.code === 'GH01-FIN-MGR');
check(!!ghMgr && ghMgr.deptId === ghFin?.id && ghMgr.roleCodes?.length > 0, `岗位 GH01-FIN-MGR 带默认角色 ${ghMgr?.roleCodes}`);

const q2 = await call('POST', '/setup/quick', { nameZh: root.nameZh, country: root.country ?? 'NG', industries: root.industries.length ? root.industries : ['general'], subsidiaries: subs });
check(q2.subsidiaries.every((s) => !s.created && s.depts === 0 && s.positions === 0), `重复提交只补不重建 ${JSON.stringify(q2.subsidiaries.map((s) => [s.code, s.created, s.depts]))}`);

const st = await call('GET', '/setup/status');
check(st.subsidiaries?.length === 2 && st.subsidiaries.every((s) => s.depts > 0 && s.baseCurrency), `status 列出下属公司 ${st.subsidiaries?.map((s) => `${s.code}:${s.baseCurrency}:${s.depts}`)}`);

// 下属公司部门里加人
const people = await call('POST', '/setup/people', { items: [{ nameZh: '阿玛', deptId: ghFin.id }] });
check(people[0]?.positionId && people[0].deptId === ghFin.id, `子公司部门加人 ${people[0]?.username}`);

// 组织架构「新增公司」+ 同时建推荐部门岗位
const cn = await call('POST', '/iam/orgs', { code: 'CN-SUB', nameZh: '中国子公司', type: 'company', parentId: root.id, country: 'CN', industries: ['trade'] });
const ct = await call('POST', '/setup/company-templates', { companyId: cn.id });
all = await orgs();
check(ct.depts > 0 && all.some((o) => o.code === 'CN-SUB-FIN' && o.parentId === cn.id), `向导建公司后按推荐建部门 ${ct.depts}/${ct.positions},编码 CN-SUB-FIN`);
const ctRoot = await call('POST', '/setup/company-templates', { companyId: root.id });
check(ctRoot.depts === 0 && ctRoot.positions === 0, `顶级公司不加前缀,已建的全跳过 ${ctRoot.depts}/${ctRoot.positions}`);
const ctBad = await call('POST', '/setup/company-templates', { companyId: ghFin.id }, true);
check(ctBad.status === 404, `部门 id 当公司被拒 ${ctBad.status}`);

// ---------------- 还原 ----------------
const bk = await call('POST', '/system/maintenance/backup');
const dbName = bk.dbFile.split('/').pop();
check(/^db-\d{8}-\d{6}\.dump$/.test(dbName), `手动备份 ${dbName}`);
await new Promise((r) => setTimeout(r, 1100)); // 备份文件名精确到秒,避免下一份同名
const marker = await call('POST', '/iam/orgs', { nameZh: '备份之后建的部门', type: 'dept', parentId: root.id });

const wrongPwd = await call('POST', '/system/maintenance/restore', { db: dbName, password: 'wrong-pass', confirm: 'RESTORE' }, true);
check(wrongPwd.status === 400, `密码错被拒 ${wrongPwd.status}`);
const wrongWord = await call('POST', '/system/maintenance/restore', { db: dbName, password: PWD, confirm: 'restore' }, true);
check(wrongWord.status === 400, `确认词错被拒 ${wrongWord.status}`);
const badName = await call('POST', '/system/maintenance/restore', { db: '../x.dump', password: PWD, confirm: 'RESTORE' }, true);
check(badName.status === 400, `文件名越界被拒 ${badName.status}`);

// 还原期间其他请求返回 503:后台轮询
let saw503 = false;
let restoring = true;
const poll = (async () => { while (restoring) { const r = await fetch(`${API}/auth/me`, { headers: { authorization: `Bearer ${token}` } }); if (r.status === 503) saw503 = true; await new Promise((x) => setTimeout(x, 150)); } })();
const t0 = Date.now();
const rs = await call('POST', '/system/maintenance/restore', { db: dbName, password: PWD, confirm: 'RESTORE' });
restoring = false; await poll;
console.log('restore ->', JSON.stringify(rs), `${Date.now() - t0}ms`);
check(/^db-\d{8}-\d{6}\.dump$/.test(rs.preBackup), `还原前自动备份 ${rs.preBackup}`);
check(saw503, '还原期间其他请求返回 503');
await login();
all = await orgs();
check(!all.some((o) => o.id === marker.id), '还原后备份之后建的部门消失');
check(all.some((o) => o.code === 'GH01') && all.some((o) => o.code === 'CN-SUB'), '还原后下属公司都在');
const st2 = await call('GET', '/setup/status');
check(st2.subsidiaries?.length === 3, `还原后接口正常(下属公司 ${st2.subsidiaries?.length})`);

// 退回到还原前(用自动备份)
await call('POST', '/system/maintenance/restore', { db: rs.preBackup, password: PWD, confirm: 'RESTORE' });
await login();
check((await orgs()).some((o) => o.id === marker.id), '用自动备份还原回去,那个部门又回来了');

// 坏备份:校验不过 → 自动回滚,数据不变
writeFileSync(join(BACKUP_DIR, 'db-20000101-000000.dump'), 'not a dump');
const broken = await call('POST', '/system/maintenance/restore', { db: 'db-20000101-000000.dump', password: PWD, confirm: 'RESTORE' }, true);
console.log('broken ->', broken.status, broken.message);
check(broken.status === 500 && /退回|rolled back/.test(broken.message ?? ''), `坏备份报错并自动退回 ${broken.status}`);
await login();
check((await orgs()).some((o) => o.id === marker.id), '坏备份还原失败后数据原样');

// ---------------- 清空到出厂 ----------------
const rr = await call('POST', '/system/maintenance/factory-reset', { password: PWD, confirm: 'RESET' });
console.log('factory-reset ->', JSON.stringify(rr));
const lg = await login();
check(lg.mustChangePwd === true, `出厂后 admin 用原密码能登录,须改密 ${lg.mustChangePwd}`);
await call('POST', '/auth/change-password', { oldPassword: PWD, newPassword: PWD + 'x' });
await login(PWD + 'x');
const st3 = await call('GET', '/setup/status');
all = await orgs();
check(st3.needed && all.filter((o) => o.type === 'company').length === 1 && !st3.subsidiaries?.length, `出厂状态:引导待开通、只剩 1 家公司(共 ${all.length} 个组织)`);

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
