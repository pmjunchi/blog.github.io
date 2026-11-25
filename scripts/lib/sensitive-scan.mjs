// 敏感信息扫描：命中即阻止发布，只输出脱敏片段，绝不输出完整命中值。
import fs from "node:fs";
import path from "node:path";

/**
 * 内置规则。pattern 里如有命名分组 secret，只把该分组当作敏感值脱敏（关键字本身保留可见）。
 * 规则宁可误报，不可漏报；误报用 allow 白名单放行（见 README）。
 */
export const BUILTIN_RULES = [
  { id: "private-key", label: "私钥块", pattern: String.raw`-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----` },
  { id: "openai-style-key", label: "API key（sk- 前缀）", pattern: String.raw`(?<![A-Za-z0-9])sk-[A-Za-z0-9_\-]{20,}` },
  { id: "github-token", label: "GitHub token", pattern: String.raw`(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})` },
  { id: "aws-access-key", label: "AWS Access Key", pattern: String.raw`(?<![A-Z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Z0-9])` },
  { id: "google-api-key", label: "Google API key", pattern: String.raw`AIza[0-9A-Za-z_\-]{35}` },
  { id: "slack-token", label: "Slack token", pattern: String.raw`xox[abprs]-[A-Za-z0-9-]{10,}` },
  { id: "stripe-key", label: "Stripe key", pattern: String.raw`(?<![A-Za-z0-9])[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}` },
  { id: "huggingface-token", label: "Hugging Face token", pattern: String.raw`(?<![A-Za-z0-9])hf_[A-Za-z0-9]{30,}` },
  { id: "live-test-key", label: "API key（*_live_/*_test_ 前缀）", pattern: String.raw`(?<![A-Za-z0-9])[a-z]{2,10}_(?:live|test|prod)_[A-Za-z0-9._\-]{16,}` },
  { id: "jwt", label: "JWT / 签名令牌", pattern: String.raw`eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}` },
  { id: "bearer", label: "Bearer 令牌", pattern: String.raw`Bearer\s+(?<secret>[A-Za-z0-9._~+/\-]{16,}=*)`, flags: "i" },
  { id: "password-assignment", label: "密码赋值", pattern: String.raw`(?:password|passwd|pwd|passcode|密码|口令)\s*["']?\s*[:=：]\s*["']?(?<secret>[^\s"'，。,;；]{4,})`, flags: "i" },
  {
    id: "secret-assignment",
    label: "密钥/令牌赋值",
    pattern: String.raw`(?<![A-Za-z])(?:api[\s_\-]?key|apikey|secret[\s_\-]?key|client[\s_\-]?(?:secret|id)|app[\s_\-]?(?:secret|id|key)|access[\s_\-]?key(?:[\s_\-]?id)?|access[\s_\-]?token|refresh[\s_\-]?token|auth[\s_\-]?token|private[\s_\-]?key|token|secret)\s*["']?\s*[:=：]\s*["']?(?<secret>[A-Za-z0-9._\-+/=]{12,})`,
    flags: "i",
  },
  { id: "url-credential-param", label: "URL 中的密钥参数", pattern: String.raw`[?&][A-Za-z_]*(?:token|key|secret|signature|sig|password|pwd)=(?<secret>[^&\s#"')\]]{8,})`, flags: "i" },
  { id: "url-basic-auth", label: "URL 内嵌账号密码", pattern: String.raw`[a-z][a-z0-9+.\-]*://(?<secret>[^\s/:@]+:[^\s/@]+)@`, flags: "i" },
  {
    id: "webhook-url",
    label: "机器人 Webhook 地址",
    pattern: String.raw`https?://(?:open\.feishu\.cn/open-apis/bot/v2/hook|open\.larksuite\.com/open-apis/bot/v2/hook|oapi\.dingtalk\.com/robot/send|qyapi\.weixin\.qq\.com/cgi-bin/webhook/send|[a-z0-9.\-]*yunzhijia\.com/gateway/robot|hooks\.slack\.com/services|discord(?:app)?\.com/api/webhooks)(?<secret>[^\s)"'>\]]*)`,
    flags: "i",
  },
  { id: "cn-mobile", label: "手机号", pattern: String.raw`(?<![0-9A-Za-z])(?:\+?86[\- ]?)?1[3-9]\d{9}(?![0-9A-Za-z])` },
  { id: "email", label: "邮箱", pattern: String.raw`(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}` },
  { id: "cn-id-card", label: "身份证号", pattern: String.raw`(?<![0-9A-Za-z])[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])` },
  { id: "wechat-id", label: "微信号", pattern: String.raw`(?:微信号?|wechat|weixin|vx|v信)\s*[:：]\s*(?<secret>[A-Za-z][\-_A-Za-z0-9]{5,19})`, flags: "i" },
  { id: "account-assignment", label: "账号赋值", pattern: String.raw`(?:账号|帐号|用户名|username|login)\s*[:=：]\s*(?<secret>[^\s，。,;；]{3,})`, flags: "i" },
];

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/**
 * 读取规则：内置 + scripts/sensitive-rules.json（入库）+ scripts/sensitive-rules.local.json（不入库，放私人规则）。
 * 配置格式：{ "rules": [{ id, label, pattern, flags? }], "disable": ["rule-id"], "allow": { "literals": [], "patterns": [] } }
 */
export function loadScanner(scriptsDir) {
  const configs = [path.join(scriptsDir, "sensitive-rules.json"), path.join(scriptsDir, "sensitive-rules.local.json")]
    .map((file) => ({ file, data: readJson(file) }))
    .filter((c) => c.data);

  const disabled = new Set(configs.flatMap((c) => c.data.disable ?? []));
  const rules = [...BUILTIN_RULES, ...configs.flatMap((c) => (c.data.rules ?? []).map((r) => ({ ...r, custom: true })))]
    .filter((r) => !disabled.has(r.id))
    .map((r) => {
      const flags = new Set((r.flags ?? "").split(""));
      flags.add("g");
      flags.add("u");
      return { ...r, regex: new RegExp(r.pattern, [...flags].join("")) };
    });
  const allowLiterals = configs.flatMap((c) => c.data.allow?.literals ?? []);
  const allowPatterns = configs.flatMap((c) => c.data.allow?.patterns ?? []).map((p) => new RegExp(p, "u"));
  const isAllowed = (value) => allowLiterals.includes(value) || allowPatterns.some((re) => re.test(value));

  return { rules, isAllowed, configFiles: configs.map((c) => c.file), scanText: (text, where) => scanText(text, where, rules, isAllowed) };
}

/** 脱敏：保留极少的首尾字符，中间用 * 代替；短值全部打码。 */
export function mask(value) {
  const chars = [...value];
  const n = chars.length;
  if (n <= 6) return "*".repeat(Math.max(n, 3));
  const head = Math.min(4, Math.floor(n / 4));
  const tail = Math.min(2, Math.floor(n / 8));
  return chars.slice(0, head).join("") + "*".repeat(Math.min(8, n - head - tail)) + (tail ? chars.slice(n - tail).join("") : "");
}

function findHits(line, rules, isAllowed) {
  const hits = [];
  for (const rule of rules) {
    rule.regex.lastIndex = 0;
    for (const m of line.matchAll(rule.regex)) {
      const secret = m.groups?.secret;
      const value = secret ?? m[0];
      if (!value || isAllowed(m[0]) || isAllowed(value)) continue;
      const start = secret ? m.index + m[0].lastIndexOf(secret) : m.index;
      hits.push({ rule, start, end: start + value.length, value });
    }
  }
  return hits;
}

/** 把一行里所有命中（重叠的先合并）都替换成脱敏值，再截取命中附近的片段。 */
function maskedSnippet(line, hits, focus) {
  const ranges = [];
  for (const h of [...hits].sort((a, b) => a.start - b.start)) {
    const last = ranges[ranges.length - 1];
    if (last && h.start <= last.end) {
      last.end = Math.max(last.end, h.end);
      last.members.push(h);
    } else {
      ranges.push({ start: h.start, end: h.end, members: [h] });
    }
  }
  let out = "";
  let cursor = 0;
  let focusPos = 0;
  for (const r of ranges) {
    out += line.slice(cursor, r.start);
    if (r.members.includes(focus)) focusPos = [...out].length;
    out += mask(line.slice(r.start, r.end));
    cursor = r.end;
  }
  out += line.slice(cursor);
  const chars = [...out];
  const from = Math.max(0, focusPos - 20);
  const to = Math.min(chars.length, focusPos + 40);
  return (from > 0 ? "…" : "") + chars.slice(from, to).join("").trim() + (to < chars.length ? "…" : "");
}

/** 返回 [{ where, line, ruleId, label, snippet }]，snippet 已脱敏。 */
export function scanText(text, where, rules, isAllowed) {
  const findings = [];
  const lines = String(text).split(/\r?\n/);
  lines.forEach((line, i) => {
    const hits = findHits(line, rules, isAllowed);
    for (const h of hits) {
      findings.push({ where, line: i + 1, ruleId: h.rule.id, label: h.rule.label, snippet: maskedSnippet(line, hits, h) });
    }
  });
  return findings;
}
