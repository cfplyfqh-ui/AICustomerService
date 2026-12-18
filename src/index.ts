import { Hono } from "hono";
import { cors } from "hono/cors";
import { registerAdmin } from "./routes/admin";
import { registerChat } from "./routes/chat";
import { registerHistory } from "./routes/history";
import { registerInbox } from "./routes/inbox";
import { registerKnowledge } from "./routes/knowledge";
import { registerPlatforms } from "./routes/platforms";
import type { Env } from "./types";

const app = new Hono<{ Bindings: Env }>();

app.use("*", async (c, next) => {
  console.log("[http]", c.req.method, c.req.path);
  await next();
});

app.use("/api/*", cors({
  origin: "*",
  allowMethods: ["GET", "POST", "OPTIONS"],
  allowHeaders: ["Content-Type"],
}));

app.get("/ping", (c) => c.text("pong"));
app.get("/", (c) => c.redirect("/admin"));

registerAdmin(app);
registerInbox(app);
registerHistory(app);
registerKnowledge(app);
registerChat(app);
registerPlatforms(app);

app.get("/static/*", (c) => c.env.ASSETS.fetch(c.req.raw));
app.get("/test_h5.html", (c) => c.env.ASSETS.fetch(c.req.raw));

app.notFound((c) => c.text("Not Found", 404));
app.onError((error, c) => {
  console.error("[error]", error);
  return c.text("Internal Server Error", 500);
});

export default app;
