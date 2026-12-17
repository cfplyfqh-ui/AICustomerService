import type { Context } from "hono";
import type { FormValues } from "./settings";

export async function readForm(c: Context): Promise<FormValues> {
  const data = await c.req.formData();
  const out: FormValues = {};
  for (const [key, value] of data.entries()) {
    const current = out[key];
    if (current === undefined) out[key] = value;
    else if (Array.isArray(current)) current.push(typeof value === "string" ? value : "");
    else if (typeof current === "string") out[key] = [current, typeof value === "string" ? value : ""];
  }
  return out;
}

export async function readJson(c: Context): Promise<Record<string, unknown>> {
  try {
    const data = await c.req.json();
    return data && typeof data === "object" ? data as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function redirectMessage(message: string): string {
  return `/admin?message=${encodeURIComponent(message)}`;
}
