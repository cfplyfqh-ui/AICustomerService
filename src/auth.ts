import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Env } from "./types";
import { safeEqual, sessionSecret } from "./util";

const COOKIE = "aic_session";

function b64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function sign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data))));
}

export async function readUser(c: Context<{ Bindings: Env }>): Promise<string | null> {
  const secret = sessionSecret(c.env.SESSION_SECRET, c.req.url);
  const raw = getCookie(c, COOKIE) || "";
  const dot = raw.lastIndexOf(".");
  if (!secret || dot <= 0) return null;
  const payload = raw.slice(0, dot);
  const signature = raw.slice(dot + 1);
  if (!safeEqual(await sign(secret, payload), signature)) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(b64urlToBytes(payload))) as { u?: string; exp?: number };
    if (!data.u || !data.exp || data.exp < Date.now() / 1000) return null;
    return data.u;
  } catch {
    return null;
  }
}

export async function setUser(c: Context<{ Bindings: Env }>, username: string): Promise<void> {
  const secret = sessionSecret(c.env.SESSION_SECRET, c.req.url);
  if (!secret) throw new Error("缺少 SESSION_SECRET");
  const payload = b64url(new TextEncoder().encode(JSON.stringify({
    u: username,
    exp: Math.floor(Date.now() / 1000) + 7 * 24 * 3600,
  })));
  setCookie(c, COOKIE, `${payload}.${await sign(secret, payload)}`, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: 7 * 24 * 3600,
  });
}

export function clearUser(c: Context<{ Bindings: Env }>): void {
  deleteCookie(c, COOKIE, { path: "/" });
}
