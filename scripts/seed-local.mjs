import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "./lib/password.mjs";

process.env.CI = "true";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = path.join(root, "node_modules", ".bin", "wrangler");
const DB_NAME = "ai-customer-service";
const username = (process.env.ADMIN_USERNAME || "admin").trim() || "admin";
const password = process.env.ADMIN_PASSWORD || "admin123";

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(wrangler, args, { cwd: root, env: process.env, stdio: "inherit" });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`wrangler ${args.join(" ")} 失败`));
    });
  });
}

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

const passwordHash = await hashPassword(password);
const adminSql = path.join(root, ".seed-admin.sql");
const kbSql = path.join(root, ".seed-kb.sql");
const kb = fs.readFileSync(path.join(root, "seed", "knowledge_base.txt"), "utf8");
fs.writeFileSync(adminSql, `DELETE FROM users;\nINSERT INTO users (username, password_hash) VALUES (${sqlString(username)}, ${sqlString(passwordHash)});\n`);
fs.writeFileSync(kbSql, `INSERT INTO app_kv (key, value) SELECT 'knowledge_base', ${sqlString(kb)} WHERE NOT EXISTS (SELECT 1 FROM app_kv WHERE key = 'knowledge_base');\n`);

try {
  await run(["d1", "execute", DB_NAME, "--local", `--file=${adminSql}`]);
  await run(["d1", "execute", DB_NAME, "--local", `--file=${kbSql}`]);
} finally {
  fs.rmSync(adminSql, { force: true });
  fs.rmSync(kbSql, { force: true });
}

console.log(`本地数据库已写入后台账号 ${username}`);
