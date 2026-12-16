// 每天从锦鲤岗位开放接口拉近 7 天发布的校招、实习在招岗位，生成 README.md 和 jobs.json。
// 只用 Node 自带模块。密钥从环境变量 JINLI_API_KEY 读，放在仓库 Actions secrets 里。
import { writeFile } from 'node:fs/promises';

const API = process.env.JINLI_API_BASE || 'https://api.jinliqiuzhi.com/v1';
const KEY = process.env.JINLI_API_KEY;
const SITE = 'https://jinliqiuzhi.com';
const WINDOW_DAYS = 7; // 只列 7 天内发布的岗位（照 jobright 的做法，2026-12-16 郭俊枫定「按推荐来」）
const MAX_JOBS = 300; // 表格总条数上限，同上
const PAGE_SIZE = 100; // 开放接口单页上限
const MAX_PAGES = 10; // 每天最多调 10 次接口，后台给这把密钥的月额度是 3000 次
const MAX_PER_COMPANY = 5; // 同一公司最多 5 条，避免一家批量发布的公司占满清单（12-16 首跑时一家占了几十条）
const UTM = 'utm_source=github&utm_medium=joblist&utm_campaign=2027_campus';

if (!KEY) throw new Error('缺少环境变量 JINLI_API_KEY');

const beijingDate = (date) => new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
const today = beijingDate(new Date());
const from = beijingDate(new Date(Date.now() - (WINDOW_DAYS - 1) * 86400_000));

async function page(n) {
  const params = new URLSearchParams({
    recruit_types: 'campus,intern', posted_from: from, posted_to: today, sort: 'recent', page: String(n), size: String(PAGE_SIZE),
  });
  const res = await fetch(`${API}/jobs?${params}`, {
    headers: { Authorization: `Bearer ${KEY}`, 'X-Request-Id': `github-joblist-${today}-${n}` },
  });
  if (!res.ok) throw new Error(`岗位接口 ${res.status}：${(await res.text()).slice(0, 300)}`);
  return res.json();
}

const jobs = [];
const perCompany = new Map();
for (let n = 1; n <= MAX_PAGES && jobs.length < MAX_JOBS; n++) {
  const body = await page(n);
  for (const job of body.items) {
    const company = job.brand || job.company;
    const count = perCompany.get(company) || 0;
    if (job.status !== 'open' || count >= MAX_PER_COMPANY) continue;
    perCompany.set(company, count + 1);
    jobs.push(job);
  }
  if (body.items.length < PAGE_SIZE) break;
}
const picked = jobs.slice(0, MAX_JOBS);
if (!picked.length) throw new Error(`${from}～${today} 没有拉到岗位，不覆盖旧清单`);

const TYPE = { campus: '校招', intern: '实习' };
const esc = (text) => String(text ?? '').replace(/\|/g, '｜').replace(/\s+/g, ' ').trim();
const deadlineOf = (job) => {
  const d = job.deadline;
  if (!d) return '—';
  if (d.policy === 'dated' && d.deadline) return String(d.deadline).slice(0, 10);
  return { until_filled: '招满即止', long_term: '长期', rolling: '滚动' }[d.policy] ?? '—';
};
const row = (job) => {
  const link = `${SITE}/jobs/${job.id}.html?${UTM}&utm_content=${encodeURIComponent(job.category || 'other')}`;
  return `| ${esc(job.brand || job.company)} | ${esc(job.title)} | ${esc((job.cities || []).slice(0, 3).join('、')) || '—'} | ${TYPE[job.recruit_type] ?? '—'} | ${job.posted_at ? beijingDate(new Date(job.posted_at)) : '—'} | ${deadlineOf(job)} | [投递](${link}) |`;
};

// 按一级职类分组，数量多的排前面；前 7 类单列，其余并进「其他」
const groups = new Map();
for (const job of picked) {
  const key = job.category || '其他';
  groups.set(key, [...(groups.get(key) || []), job]);
}
const ranked = [...groups.entries()].filter(([name]) => name !== '其他').sort((a, b) => b[1].length - a[1].length);
const rest = [...(groups.get('其他') || []), ...ranked.slice(7).flatMap(([, list]) => list)];
const sections = [...ranked.slice(0, 7), ...(rest.length ? [['其他', rest]] : [])];

// 同 GitHub 生成标题锚点的规则：转小写、去掉字母数字空格连字符以外的字符、空格换连字符
const anchor = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-');
const cta = `${SITE}/auto-apply.html?utm_source=github&utm_medium=readme_cta&utm_campaign=2027_campus`;
const readme = `# 2027 校招、秋招、实习岗位清单（每日更新）

最近 ${WINDOW_DAYS} 天企业官网新发布的校招和实习岗位，共 ${picked.length} 个，每天自动更新。

最近更新：${today}（北京时间）

> 一份简历批量投递这些岗位：[锦鲤求职 AI 自动网申](${cta})，AI 帮你在企业官网填表，登录、验证码和最终提交由你本人确认。

## 目录

${sections.map(([name, list]) => `- [${name}](#${anchor(name)})（${list.length}）`).join('\n')}

${sections.map(([name, list]) => `## ${name}

| 公司 | 岗位 | 城市 | 类型 | 发布日 | 截止 | 投递 |
|---|---|---|---|---|---|---|
${list.map(row).join('\n')}
`).join('\n')}
## 说明

- 岗位来自企业官网和官方招聘系统公开发布的信息，只列在招岗位。投递以企业官网为准。
- 每天北京时间 9 点左右更新，超过 ${WINDOW_DAYS} 天或已停招的岗位会移出。
- 岗位信息有误、需要下架，请提 Issue。
`;

await writeFile('README.md', readme);
await writeFile('jobs.json', `${JSON.stringify({ updated: today, from, jobs: picked.map(({ snippet, ...job }) => job) }, null, 2)}\n`);
console.log(`已生成 ${picked.length} 个岗位，${sections.length} 类`);
