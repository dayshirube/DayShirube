/* Written by `python3 tools/secrets_vault.py patterns` from PATTERNS in tools/secret_patterns.py. Do not edit. */
"use strict";

const SECRET_PATTERNS = [
  ["stripe-key", "(?<v>(?:[rs]k_(?:live|test)_|whsec_)[a-zA-Z0-9_-]{12,})", "g"],
  ["private-key", "(?<v>-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]+?-----END [A-Z ]*PRIVATE KEY-----)", "g"],
  ["github-token", "(?<v>\\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}))", "g"],
  ["gitlab-token", "(?<v>\\bglpat-[A-Za-z0-9_.-]{20,})", "g"],
  ["npm-token", "(?<v>\\bnpm_[A-Za-z0-9]{36})", "g"],
  ["aws-access-key", "(?<v>\\b(?:AKIA|ASIA)[A-Z0-9]{16}\\b)", "g"],
  ["slack-token", "(?<v>\\bxox[abposr]-[A-Za-z0-9-]{10,})", "g"],
  ["api-key", "(?<![A-Za-z0-9_])(?<v>sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,})", "g"],
  ["google-api-key", "(?<v>\\bAIza[0-9A-Za-z_-]{35})", "g"],
  ["atlassian-token", "(?<v>\\bATATT[A-Za-z0-9_=-]{40,})", "g"],
  ["jwt", "(?<v>\\beyJ[A-Za-z0-9_-]{8,}\\.eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,})", "g"],
  ["url-password", "\\b[a-z][a-z0-9+.-]{1,20}://[^\\s:/@\\\"'`]{0,100}:(?!\\[REDACTED\\]|🔒|[•●*]{3}|<[\\w -]+>|\\$\\{|\\$[A-Za-z_]\\w*(?=[\\s\\\"'`]|$)|process\\.env|os\\.(?:environ|getenv)|(?:string|str|required|optional|undefined|null|none|true|false)(?=[\\s,;\\\"'`)}\\]]|$))(?<v>[^\\s@/\\\"'`]{3,200})@", "gi"],
  ["json-secret", "[\\\"'][\\w-]{0,40}(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[\\\"']\\s*:\\s*[\\\"'](?!\\[REDACTED\\]|🔒|[•●*]{3}|<[\\w -]+>|\\$\\{|\\$[A-Za-z_]\\w*(?=[\\s\\\"'`]|$)|process\\.env|os\\.(?:environ|getenv)|(?:string|str|required|optional|undefined|null|none|true|false)(?=[\\s,;\\\"'`)}\\]]|$))(?<v>[^\\s\\\"']{8,})[\\\"']", "gi"],
  ["azure-key", "(?:AccountKey|SharedAccessKey|Password|Pwd)=(?!\\[REDACTED\\]|🔒|[•●*]{3}|<[\\w -]+>|\\$\\{|\\$[A-Za-z_]\\w*(?=[\\s\\\"'`]|$)|process\\.env|os\\.(?:environ|getenv)|(?:string|str|required|optional|undefined|null|none|true|false)(?=[\\s,;\\\"'`)}\\]]|$))(?<v>[^;\\s`]{8,})", "gi"],
  ["sas-token", "[?&]sig=(?<v>[A-Za-z0-9%+/=]{20,})", "g"],
  ["bearer-token", "\\bBearer\\s+(?<v>[A-Za-z0-9._~+/=-]{20,})", "g"],
  ["password", "(?:password|passwd|pwd|(?<![A-Za-z])pw|パスワード|パスワ－ド|暗証番号)\\s*[:：=]\\s*`?(?!\\[REDACTED\\]|🔒|[•●*]{3}|<[\\w -]+>|\\$\\{|\\$[A-Za-z_]\\w*(?=[\\s\\\"'`]|$)|process\\.env|os\\.(?:environ|getenv)|(?:string|str|required|optional|undefined|null|none|true|false)(?=[\\s,;\\\"'`)}\\]]|$))(?<v>[^\\s`]{4,})", "gi"],
  ["password", "(?:パスワード|暗証番号|(?<![A-Za-z])(?:password|passwd|pw))\\s*(?:は|が|\\bis\\b)\\s*[「『\\\"'`]?(?=[!-~]*[0-9])(?=[!-~]*[A-Za-z])(?!https?:|v?\\d+(?:\\.\\d+)+|(?:argon2|bcrypt|scrypt|pbkdf2|sha|aes)[\\w-]*)(?<v>[!-.0-_a-~]{6,})", "gi"],
  ["pin", "暗証番号\\s*(?:は|が)\\s*(?<v>\\d{4,8})(?!\\d)", "g"],
  ["token", "(?<![A-Za-z0-9])(?:token|secret|api[_-]?key|client[_-]?secret|access[_-]?key|secret[_-]?key|private[_-]?key)\\s*[:：=]\\s*`?[\\\"']?(?!\\[REDACTED\\]|🔒|[•●*]{3}|<[\\w -]+>|\\$\\{|\\$[A-Za-z_]\\w*(?=[\\s\\\"'`]|$)|process\\.env|os\\.(?:environ|getenv)|(?:string|str|required|optional|undefined|null|none|true|false)(?=[\\s,;\\\"'`)}\\]]|$))(?<v>[^\\s`'\\\"]{12,})", "gi"],
  ["card-number", "(?<![\\w.-])(?<v>(?:4\\d{3}|5[1-5]\\d{2}|2[2-7]\\d{2}|35\\d{2}|6011)([ -]?)\\d{4}\\2\\d{4}\\2\\d{4}|3[47]\\d{2}([ -]?)\\d{6}\\3\\d{5})(?![\\w-])", "g"],
].map(([kind, source, flags]) => [kind, new RegExp(source, flags)]);
const SECRET_NEVER_SENT = ["api-key", "private-key", "stripe-key"];
