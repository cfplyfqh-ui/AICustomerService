import type { Hono } from "hono";
import { clearUser, readUser, setUser } from "../auth";
import { findUser, loadSettings, saveSettings, updateCredentials, writeKbText } from "../db";
import { parseSpreadsheet } from "../excel";
import { readForm, redirectMessage } from "../http";
import { cleanupImages } from "../media";
import { hashPassword, verifyPassword } from "../password";
import { countChunks } from "../rag";
import { collectSettings } from "../settings";
import { setTelegramWebhook, testTelegramConnectivity } from "../telegram";
import { testApiStatus } from "../ai";
import type { Env } from "../types";
import { escapeHtml, jsonScript } from "../util";
import adminTemplate from "../views/admin.html";
import loginTemplate from "../views/login.html";

type App = Hono<{ Bindings: Env }>;

function formString(form: Awaited<ReturnType<typeof readForm>>, name: string): string {
  const value = form[name];
  if (Array.isArray(value)) return String(value[value.length - 1] || "").trim();
  if (typeof value === "string") return value.trim();
  return "";
}

function renderLogin(error: string): string {
  const block = error
    ? `<div class="error-msg show"><i class="fas fa-exclamation-circle"></i> ${escapeHtml(error)}</div>`
    : "";
  return loginTemplate.replace("<!--ERROR-->", block);
}

async function renderAdmin(c: { env: Env; req: { url: string; query: (name: string) => string | undefined } }): Promise<string> {
  const settings = await loadSettings(c.env.DB);
  const boot = jsonScript({
    message: c.req.query("message") || "",
    origin: new URL(c.req.url).origin,
    settings,
  });
  return adminTemplate.replace(
    '<script id="boot-data" type="application/json">{}</script>',
    `<script id="boot-data" type="application/json">${boot}</script>`,
  );
}

export function registerAdmin(app: App): void {
  app.get("/login", async (c) => {
    if (await readUser(c)) return c.redirect("/admin");
    return c.html(renderLogin(""));
  });

  app.post("/login", async (c) => {
    const form = await readForm(c);
    const username = formString(form, "username");
    const password = formString(form, "password");
    const user = username ? await findUser(c.env.DB, username) : null;
    if (user && await verifyPassword(password, user.password_hash)) {
      await setUser(c, user.username);
      return c.redirect("/admin");
    }
    return c.html(renderLogin("用户名或密码错误，请重试"));
  });

  app.get("/logout", async (c) => {
    clearUser(c);
    return c.redirect("/login");
  });

  app.get("/admin", async (c) => {
    if (!await readUser(c)) return c.redirect("/login");
    return c.html(await renderAdmin(c));
  });

  app.post("/admin/save_settings", async (c) => {
    if (!await readUser(c)) return c.redirect("/login");
    const current = await loadSettings(c.env.DB);
    await saveSettings(c.env.DB, collectSettings(await readForm(c), current));
    return c.redirect(redirectMessage("配置已保存"));
  });

  app.post("/admin/check_api", async (c) => {
    if (!await readUser(c)) return c.redirect("/login");
    return c.redirect(redirectMessage(await testApiStatus(c.env.DB)));
  });

  app.post("/admin/test_telegram", async (c) => {
    if (!await readUser(c)) return c.redirect("/login");
    const current = await loadSettings(c.env.DB);
    await saveSettings(c.env.DB, collectSettings(await readForm(c), current));
    const result = await testTelegramConnectivity(c.env.DB);
    if (result.ok) return c.redirect(redirectMessage(`Telegram 连通成功：Bot @${result.bot_username || "unknown"}，群 ${result.group_title || "unknown"}`));
    return c.redirect(redirectMessage(`Telegram 连通失败：${result.description || "未知错误"}`));
  });

  app.post("/admin/set_telegram_webhook", async (c) => {
    if (!await readUser(c)) return c.redirect("/login");
    const current = await loadSettings(c.env.DB);
    await saveSettings(c.env.DB, collectSettings(await readForm(c), current));
    const result = await setTelegramWebhook(c.env.DB);
    if (result.ok) return c.redirect(redirectMessage(`Telegram webhook 已更新：${result.webhook_url || ""}`));
    return c.redirect(redirectMessage(`更新 Telegram webhook 失败：${result.description || "未知错误"}`));
  });

  app.post("/admin/change_password", async (c) => {
    const username = await readUser(c);
    if (!username) return c.redirect("/login");
    const form = await readForm(c);
    const newUsername = formString(form, "new_username");
    const newPassword = formString(form, "new_password");
    if (!newUsername && !newPassword) return c.redirect(redirectMessage("未作任何修改"));
    if (newPassword && newPassword.length < 6) return c.redirect(redirectMessage("密码长度不能少于6位"));
    try {
      await updateCredentials(
        c.env.DB,
        username,
        newUsername,
        newPassword ? await hashPassword(newPassword) : "",
      );
      if (newUsername) await setUser(c, newUsername);
      return c.redirect(redirectMessage("管理员凭证已修改"));
    } catch (error) {
      console.log("[admin] 修改凭证失败:", String(error));
      return c.redirect(redirectMessage("修改失败，可能用户名已存在"));
    }
  });

  app.post("/admin/upload_kb", async (c) => {
    if (!await readUser(c)) return c.redirect("/login");
    const form = await readForm(c);
    const file = form.kb_file;
    if (!(file instanceof File) || !file.name) return c.redirect(redirectMessage("请先选择文件"));
    const name = file.name.toLowerCase();
    const raw = new Uint8Array(await file.arrayBuffer());
    let content = "";
    try {
      if (name.endsWith(".txt")) content = new TextDecoder().decode(raw);
      else if (name.endsWith(".xlsx") || name.endsWith(".xls")) content = parseSpreadsheet(name, raw);
      else return c.redirect(redirectMessage("仅支持 txt / xls / xlsx 文件"));
    } catch (error) {
      console.log("[kb] 解析失败:", String(error));
      return c.redirect(redirectMessage("文件内容为空或解析失败"));
    }
    if (!content.trim()) return c.redirect(redirectMessage("文件内容为空或解析失败"));
    await writeKbText(c.env.DB, content);
    return c.redirect(redirectMessage(`知识库上传成功，解析到 ${countChunks(content)} 条知识片段`));
  });

  app.post("/admin/cleanup_images", async (c) => {
    if (!await readUser(c)) return c.redirect("/login");
    let days = Number.parseInt(formString(await readForm(c), "cleanup_days"), 10);
    if (!Number.isFinite(days) || days < 0) days = 30;
    const beforeTs = days === 0 ? 0 : Date.now() / 1000 - days * 86400;
    const result = await cleanupImages(c.env.MEDIA, beforeTs);
    const mb = result.freed_bytes / (1024 * 1024);
    const scope = days === 0 ? "全部图片" : `${days} 天前的图片`;
    return c.redirect(redirectMessage(`已清理${scope}：删除 ${result.deleted} 个文件，释放 ${mb.toFixed(2)} MB`));
  });
}
