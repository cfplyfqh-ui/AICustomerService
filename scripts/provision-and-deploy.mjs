import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";
import { hashPassword } from "./lib/password.mjs";

process.env.CI = "true";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = path.join(root, "node_modules", ".bin", "wrangler");
const DB_NAME = "ai-customer-service";
const BUCKET = "ai-customer-service-media";

function run(args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(wrangler, args, { cwd: root, env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      err += chunk;
      process.stderr.write(chunk);
    });
    child.on("close", (code) => {
      const result = { code: code ?? 1, out, err };
      if (result.code === 0 || opts.allowFail) resolve(result);
      else reject(new Error(`wrangler ${args.join(" ")} 失败，退出码 ${result.code}`));
    });
    child.stdin.end(opts.input ?? "");
  });
}

function parseJson(text) {
  const start = text.search(/[[{]/);
  if (start < 0) throw new Error(`输出里没有 JSON:\n${text}`);
  return JSON.parse(text.slice(start));
}

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function databaseIdOf(info) {
  if (!info || typeof info !== "object") return "";
  return info.uuid || info.database_id || info.result?.uuid || "";
}

const token = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
const username = (process.env.ADMIN_USERNAME || "admin").trim() || "admin";
const password = process.env.ADMIN_PASSWORD || "";

if (!token || !accountId) {
  console.error("缺少 GitHub Secret：CLOUDFLARE_API_TOKEN 或 CLOUDFLARE_ACCOUNT_ID");
  process.exit(1);
}
if (password.length < 6) {
  console.error("请在 GitHub Secrets 中设置 ADMIN_PASSWORD，且不少于 6 位");
  process.exit(1);
}

const listed = await run(["d1", "list", "--json"]);
const parsedList = parseJson(listed.out);
const databases = Array.isArray(parsedList) ? parsedList : (parsedList.result || parsedList.d1_databases || []);
let database = databases.find((item) => item.name === DB_NAME);
if (!database) {
  const created = await run(["d1", "create", DB_NAME]);
  const match = `${created.out}\n${created.err}`.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  database = { uuid: match ? match[0] : "", name: DB_NAME };
}
const databaseId = database.uuid || database.database_id || databaseIdOf(database);
if (!databaseId) {
  console.error("创建 D1 后没有拿到 database_id");
  process.exit(1);
}

const bucket = await run(["r2", "bucket", "create", BUCKET], { allowFail: true });
if (bucket.code !== 0 && !/already exist/i.test(`${bucket.out}\n${bucket.err}`)) {
  console.error("创建 R2 存储桶失败。如果账号从未使用过 R2，请先在 Cloudflare 控制台开通 R2，然后重新部署。");
  process.exit(1);
}

const tomlPath = path.join(root, "wrangler.toml");
const toml = fs.readFileSync(tomlPath, "utf8").replace(
  /database_id\s*=\s*"[^"]*"/,
  `database_id = "${databaseId}"`,
);
fs.writeFileSync(tomlPath, toml);

await run(["d1", "migrations", "apply", DB_NAME, "--remote"]);

const passwordHash = await hashPassword(password);
const adminSql = path.join(root, ".seed-admin.sql");
fs.writeFileSync(adminSql, `DELETE FROM users;\nINSERT INTO users (username, password_hash) VALUES (${sqlString(username)}, ${sqlString(passwordHash)});\n`);
try {
  await run(["d1", "execute", DB_NAME, "--remote", `--file=${adminSql}`]);
} finally {
  fs.rmSync(adminSql, { force: true });
}

const kb = fs.readFileSync(path.join(root, "seed", "knowledge_base.txt"), "utf8");
const kbSql = path.join(root, ".seed-kb.sql");
fs.writeFileSync(
  kbSql,
  `INSERT INTO app_kv (key, value) SELECT 'knowledge_base', ${sqlString(kb)} WHERE NOT EXISTS (SELECT 1 FROM app_kv WHERE key = 'knowledge_base');\n`,
);
try {
  await run(["d1", "execute", DB_NAME, "--remote", `--file=${kbSql}`]);
} finally {
  fs.rmSync(kbSql, { force: true });
}

let hasSecret = false;
const secrets = await run(["secret", "list"], { allowFail: true });
if (secrets.code === 0) {
  try {
    const parsed = parseJson(secrets.out);
    const names = (Array.isArray(parsed) ? parsed : (parsed.result || [])).map((item) => item.name);
    hasSecret = names.includes("SESSION_SECRET");
  } catch {
    hasSecret = false;
  }
}

await run(["deploy"]);

if (!hasSecret) {
  const bytes = webcrypto.getRandomValues(new Uint8Array(32));
  const sessionSecret = Buffer.from(bytes).toString("base64url");
  await run(["secret", "put", "SESSION_SECRET"], { input: sessionSecret });
}

console.log("部署完成。可在日志中的 workers.dev 地址访问，或在 Workers 控制台绑定自定义域名。");
