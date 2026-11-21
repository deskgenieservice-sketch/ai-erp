// 系统管理类页面词条:组织架构 / 审计日志 / 数据维护台 / 通用主数据
const pack = {
  'zh-CN': {
    org: {
      tree: '组织架构', addCompany: '新增公司', addChild: '新增下级', selectHint: '请在左侧选择组织节点',
      code: '编码', nameZh: '中文名称', nameEn: '英文名称', type: '类型', company: '公司', dept: '部门',
      parent: '上级', noParent: '无(顶级)', leader: '负责人', userCount: '人数',
      addTitle: '新增组织', editTitle: '编辑组织', sort: '排序', empty: '暂无组织数据',
    },
    audit: {
      time: '时间', operator: '操作人', action: '动作', target: '对象', detail: '详情', view: '查看', detailTitle: '操作详情',
      actionPrefix: '动作前缀,如 auth. / iam.', targetPlaceholder: '对象', dateRange: '日期范围', system: '系统',
    },
    maint: {
      dbSize: '数据库大小', uploadsSize: '附件占用', backupCount: '备份份数', autoBackup: '自动备份',
      autoBackupValue: '每日 {{time}},保留 {{days}} 天',
      backup: '备份', backupNow: '立即备份', backupDone: '备份完成,耗时 {{sec}} 秒', fileName: '文件名', kind: '类型', size: '大小',
      createdAt: '时间', download: '下载', kindDb: '数据库', kindFiles: '附件',
      reindex: '索引维护', reindexSearch: '重建检索索引', reindexKb: '重建知识库索引',
      orphan: '孤立附件', orphanDesc: '附件记录对应的单据已不存在,或 uploads 目录里没有记录引用的文件(超过 24 小时)', orphanCount: '孤立附件数', orphanSize: '占用空间', orphanPurge: '清理', orphanConfirm: '确认清理 {{count}} 个孤立附件(约 {{size}})?记录与磁盘文件将被永久删除,不可恢复。', orphanDone: '已清理 {{records}} 条记录、{{files}} 个文件,释放 {{size}}', orphanRecord: '记录', orphanFile: '文件',
      reindexSearchDone: '检索索引已重建,共 {{count}} 条', reindexKbDone: '知识库索引已重建:{{docs}} 篇文档,{{chunks}} 个分块,{{embedded}} 个已向量化',
      tables: '数据表', tableName: '表名', rows: '行数(约)', tableSize: '占用空间',
      restoreWarn: '数据恢复属高危操作,不在网页提供;请运维在服务器执行 bash scripts/restore.sh <备份文件>,恢复前先停服务并做一次备份。',
    },
    md: {
      active: '启用', inactive: '停用', enable: '启用', disable: '停用', aiTranslate: 'AI 翻译', translated: '已翻译',
      addTitle: '新增', editTitle: '编辑', statusAll: '全部状态', unknownEntity: '未知的主数据类型', needSource: '请先填写中文内容',
      keywordPlaceholder: '关键字',
    },
  },
  'en-US': {
    org: {
      tree: 'Organization', addCompany: 'Add company', addChild: 'Add child', selectHint: 'Select an organization node on the left',
      code: 'Code', nameZh: 'Name (ZH)', nameEn: 'Name (EN)', type: 'Type', company: 'Company', dept: 'Department',
      parent: 'Parent', noParent: 'None (top level)', leader: 'Leader', userCount: 'Headcount',
      addTitle: 'Add organization', editTitle: 'Edit organization', sort: 'Sort', empty: 'No organization data',
    },
    audit: {
      time: 'Time', operator: 'Operator', action: 'Action', target: 'Target', detail: 'Detail', view: 'View', detailTitle: 'Operation detail',
      actionPrefix: 'Action prefix, e.g. auth. / iam.', targetPlaceholder: 'Target', dateRange: 'Date range', system: 'System',
    },
    maint: {
      dbSize: 'Database size', uploadsSize: 'Attachments', backupCount: 'Backups', autoBackup: 'Auto backup',
      autoBackupValue: 'Daily at {{time}}, keep {{days}} days',
      backup: 'Backups', backupNow: 'Back up now', backupDone: 'Backup finished in {{sec}} s', fileName: 'File name', kind: 'Type', size: 'Size',
      createdAt: 'Time', download: 'Download', kindDb: 'Database', kindFiles: 'Files',
      reindex: 'Index maintenance', reindexSearch: 'Rebuild search index', reindexKb: 'Rebuild knowledge base index',
      orphan: 'Orphan attachments', orphanDesc: 'Attachment records whose document no longer exists, or files in the uploads folder (older than 24 hours) that no record refers to', orphanCount: 'Orphan attachments', orphanSize: 'Space used', orphanPurge: 'Clean up', orphanConfirm: 'Clean up {{count}} orphan attachments (about {{size}})? Records and files on disk will be permanently deleted and cannot be recovered.', orphanDone: 'Removed {{records}} records and {{files}} files, freed {{size}}', orphanRecord: 'Record', orphanFile: 'File',
      reindexSearchDone: 'Search index rebuilt: {{count}} entries', reindexKbDone: 'Knowledge base rebuilt: {{docs}} docs, {{chunks}} chunks, {{embedded}} embedded',
      tables: 'Tables', tableName: 'Table', rows: 'Rows (approx.)', tableSize: 'Size',
      restoreWarn: 'Restoring data is a high-risk operation and is not available in the web UI. Ops should run "bash scripts/restore.sh <backup file>" on the server, after stopping the services and taking a fresh backup.',
    },
    md: {
      active: 'Active', inactive: 'Inactive', enable: 'Enable', disable: 'Disable', aiTranslate: 'AI translate', translated: 'Translated',
      addTitle: 'Add', editTitle: 'Edit', statusAll: 'All statuses', unknownEntity: 'Unknown master data type', needSource: 'Please fill in the Chinese text first',
      keywordPlaceholder: 'Keyword',
    },
  },
};
export default pack;
