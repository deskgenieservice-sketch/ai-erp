import type { Messages } from './zh-CN';

// 英文语言包:结构必须与中文包一致(类型约束),漏翻译会编译报错
const enUS: Messages = {
  common: {
    ok: 'OK', cancel: 'Cancel', save: 'Save', edit: 'Edit', delete: 'Delete', add: 'New', copy: 'Copy', close: 'Close',
    search: 'Search', reset: 'Reset', submit: 'Submit', withdraw: 'Withdraw', print: 'Print', refresh: 'Refresh', more: 'More',
    moveUp: 'Up', moveDown: 'Down', actions: 'Actions', confirmDelete: 'Delete this record?', saved: 'Saved', deleted: 'Deleted',
    networkError: 'Network error, please check that the server is running', loading: 'Loading…', empty: 'No data', all: 'All', yes: 'Yes', no: 'No',
    planned: 'Planned', plannedTip: 'This feature is planned for phase {{phase}}', required: 'Required', total: 'Total', seq: 'No.',
    viewAll: 'View all', back: 'Back', unsavedLeave: 'You have unsaved changes. Leave anyway?', logout: 'Sign out', profile: 'Profile',
    language: 'Language', amount: 'Amount', status: 'Status', time: 'Time', operator: 'Handler', comment: 'Comment', keyword: 'Keyword',
    searchApps: 'Search apps', notFound: 'Page not found', forbidden: 'You do not have access to this page', backHome: 'Back to Workbench',
  },
  app: { workbench: 'Workbench', appCenter: 'App Center', globalSearch: 'Search by document no. or keyword', notifications: 'To-do' },
  login: {
    title: 'Sign in', username: 'Username', password: 'Password', submit: 'Sign in', welcome: 'Welcome back',
    slogan: 'Integrated platform for engineering & trading enterprises', demoAccounts: 'Demo accounts (password Demo@123)',
    features: ['Unified workbench & workflow center', 'Document engine + approval workflow', 'Bilingual UI, customizable theme', 'AI-native: smart fill & approval assistant'],
  },
  menu: {
    workbench: 'Workbench', flow: 'Workflow', todo: 'My To-Do', done: 'Handled', mine: 'My Requests', launch: 'Start a Process',
    finance: 'Finance', expenseClaim: 'Expense Claims', trade: 'Trading', engineering: 'Engineering', office: 'Office & HR',
    system: 'System', theme: 'Theme', ai: 'AI Settings',
    cc: 'CC to Me', messages: 'Messages', search: 'Search', changePassword: 'Change Password', stock: 'Inventory', engDashboard: 'Project Dashboard', vouchers: 'Vouchers', trialBalance: 'Trial Balance', fxRevaluation: 'FX Revaluation', openingBalance: 'Opening Balances', ledger: 'Ledgers', periodClose: 'Period Close', statements: 'Financial Statements', financeSettings: 'Finance Settings', codeRules: 'Code Rules', printTemplates: 'Print Templates', projectRelations: 'Project Overview', gantt: 'Schedule Gantt', mdAccount: 'Chart of Accounts', cashier: 'Cashier', arap: 'AR/AP Settlement & Aging', assets: 'Asset Register & Depreciation', tax: 'Tax Ledger', mdTaxCode: 'Tax Codes', mdBankAccount: 'Bank & Cash Accounts', workflows: 'Approval Workflows', mdWarehouse: 'Warehouses',
    masterdata: 'Master Data', mdPartner: 'Partners', mdItem: 'Items', mdProject: 'Projects', mdCurrency: 'Currencies & FX', mdFxRate: 'Daily FX Rates',
    analytics: 'Analytics', knowledge: 'Knowledge', kb: 'Knowledge Base', ask: 'Ask Your Data', help: 'Help Center',
    iam: 'Access Control', orgs: 'Organization', users: 'Users', roles: 'Roles', audit: 'Audit Log', maintenance: 'Maintenance',
  },
  workbench: {
    favorites: 'Favorites', manageFav: 'Manage', doneFav: 'Done', addFav: 'Add to favorites', removeFav: 'Remove from favorites',
    myDocs: 'My Documents', flowStats: 'My Tasks', todo: 'To-Do', done: 'Handled', mine: 'My Requests', running: 'In approval',
    noDocs: 'No documents yet. Start one from "Start a Process".',
  },
  flow: {
    todo: 'My To-Do', done: 'Handled', mine: 'My Requests', launch: 'Start a Process', urgency: 'Priority', normal: 'Normal',
    title: 'Title', docType: 'Type', docNo: 'Doc No.', initiator: 'Applicant', currentStep: 'Current Step',
    receivedAt: 'Received', actedAt: 'Handled at', createdAt: 'Submitted', action: 'Result',
    approve: 'Approve', reject: 'Reject', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', transferred: 'Transferred', pending: 'Pending',
    approveTitle: 'Approval', commentPlaceholder: 'Enter your comment (required when rejecting)', viewFlow: 'View Flow',
    started: 'Submitted', waiting: 'Not reached', allFlows: 'All Processes', searchFlow: 'Search processes',
    st: { running: 'In approval', approved: 'Completed', rejected: 'Rejected', withdrawn: 'Withdrawn' },
    approveOk: 'Approved', rejectOk: 'Rejected',
  },
  doc: {
    basicInfo: 'Basic Information', bizInfo: 'Business Information', status: {
      draft: 'Draft', approving: 'In approval', approved: 'Completed', rejected: 'Rejected', withdrawn: 'Withdrawn',
    },
    autoNo: 'Generated on save', submitConfirm: 'The document will enter the approval workflow. Submit now?', submitted: 'Submitted for approval',
    withdrawConfirm: 'Withdraw this document? You can edit and resubmit it afterwards.', withdrawn: 'Withdrawn', lineInvalid: 'Line {{row}}: {{field}} is required',
  },
  expense: {
    title: 'Expense Claim', list: 'Expense Claims', docNo: 'Doc No.', company: 'Company', dept: 'Department', claimant: 'Claimant',
    docDate: 'Doc Date', status: 'Status', handler: 'Handler', source: 'Source', sourceManual: 'Manual entry',
    currency: 'Base Currency', totalAmount: 'Claim Amount (Base)', loanOffset: 'Loan Offset (Base)', payAmount: 'Payable (Base)',
    attachments: 'Attachments', reason: 'Purpose', remark: 'Remark',
    tabs: { lines: 'Expense Lines', payment: 'Payment', flow: 'Approval History' },
    line: { subject: 'Expense Account', project: 'Project', costDept: 'Cost Center', occurDate: 'Date', currency: 'Currency', rate: 'FX Rate', amount: 'Amount', baseAmount: 'Base Amount', description: 'Description' },
    payeeName: 'Payee', payeeBank: 'Bank', payeeAccount: 'Account No.',
    scopeMine: 'Mine', scopeAll: 'All',
  },
  ai: {
    collapse: 'Tuck away (conversation kept; reopen from the AI button on the right)',
    assistant: 'AI Assistant', placeholder: 'Ask anything, e.g. how to claim travel expenses for the Nigeria project?', send: 'Send',
    notConfigured: 'The AI model is not configured yet. An administrator can connect any OpenAI-compatible model in System → AI Settings.',
    fill: 'AI Fill', fillTitle: 'AI Smart Fill', fillHint: 'Paste an itinerary or invoice text, or just describe the expenses. AI will split them into lines. E.g.: Nov 10–12 site visit to the Abuja project, flight USD 450, hotel 2 nights NGN 85,000/night, taxi NGN 12,000',
    parse: 'Recognize', appendLines: 'Append to lines', parsed: '{{n}} line(s) recognized', review: 'AI Review', reviewing: 'AI is analyzing the document…',
    thinking: 'Thinking…', clear: 'Clear', welcome: 'Hi, I am your AI assistant. Ask me about processes, let me draft a purpose, or translate between Chinese and English.',
  },
  admin: {
    themeTitle: 'Theme & Branding', themeDesc: 'Applies to everyone. Changes preview live across the whole system; click "Save" to apply for all users.',
    presets: 'Presets', brand: 'Branding', colors: 'Colors', layout: 'Layout & Density',
    systemNameZh: 'System name (Chinese)', systemNameEn: 'System name (English)', companyNameZh: 'Company (Chinese)', companyNameEn: 'Company (English)',
    logoText: 'Logo text', primaryColor: 'Primary', headerBg: 'Header', siderBg: 'Sidebar', siderTheme: 'Sidebar style',
    pageBg: 'Page background', borderRadius: 'Corner radius', compact: 'Compact', watermark: 'Watermark',
    dark: 'Dark', light: 'Light', saveTheme: 'Save for everyone', resetTheme: 'Discard changes', previewArea: 'Component preview',
    themeSaved: 'Theme saved. Users will see it after refreshing.',
    aiTitle: 'AI Model Settings', aiDesc: 'Uses the local model on GB10 by default; switch Provider to DeepSeek, Qwen, Kimi, Zhipu, OpenAI or any OpenAI-compatible cloud model, enter the API key and save (stored encrypted). Reading photos requires a multimodal model.',
    aiStatus: 'Status', configured: 'Configured', notConfigured: 'Not configured', baseUrl: 'Base URL', model: 'Model',
    temperature: 'Temperature', hasKey: 'API Key', keyInEnv: 'Set in server environment', keyMissing: 'Not set (optional for local Ollama)',
    test: 'Test connection', testOk: 'Connected in {{ms}} ms', capabilities: 'AI Capability Roadmap', done: 'Done', plannedCap: 'Planned',
  },
};
export default enUS;
