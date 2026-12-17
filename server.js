
import express from "express";
import { chromium } from "playwright-core";
import { randomUUID } from "node:crypto";

const app = express();
app.use(express.json());

const sessions = new Map();

const {
  BROWSERLESS_TOKEN,
  SERVICE_SECRET
} = process.env;

app.use((req, res, next) => {
  if (req.headers.authorization !== `Bearer ${SERVICE_SECRET}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
});

app.post("/start", async (req, res) => {
  let browser;

  try {
    const { url, actions = [] } = req.body;

    if (!url || !url.startsWith("https://")) {
      return res.status(400).json({
        error: "A valid HTTPS URL is required"
      });
    }

    browser = await chromium.connectOverCDP(
      `wss://production-sfo.browserless.io?token=${BROWSERLESS_TOKEN}`
    );

    const context = browser.contexts()[0];
    const page = await context.newPage();

    await page.goto(url, {
      waitUntil: "domcontentloaded"
    });

    const cdp = await context.newCDPSession(page);

    const { liveURL, error } = await cdp.send(
      "Browserless.liveURL",
      {
        interactable: true,
        timeout: 120000
      }
    );

    if (error || !liveURL) {
      throw new Error(error || "Could not create live URL");
    }

    const id = randomUUID();

    const session = {
      browser,
      page,
      status: "running",
      error: null
    };

    sessions.set(id, session);

    res.json({
      success: true,
      sessionId: id,
      liveURL,
      status: "running"
    });

    (async () => {
      try {
        for (const action of actions) {
          if (action.type === "click") {
            await page.locator(action.selector).click();
          }

          if (action.type === "fill") {
            await page.locator(action.selector).fill(action.value);
          }

          if (action.type === "wait") {
            await page.waitForSelector(action.selector);
          }
        }

        session.status = "completed";
      } catch (error) {
        session.status = "failed";
        session.error = error.message;
      }
    })();

  } catch (error) {
    if (browser) await browser.close().catch(() => {});
    res.status(500).json({ error: error.message });
  }
});

app.get("/status/:id", (req, res) => {
  const session = sessions.get(req.params.id);

  if (!session) {
    return res.status(404).json({ error: "Not found" });
  }

  res.json({
    status: session.status,
    error: session.error
  });
});

app.post("/close", async (req, res) => {
  const session = sessions.get(req.body.sessionId);

  if (!session) {
    return res.status(404).json({ error: "Session not found" });
  }

  await session.browser.close();
  sessions.delete(req.body.sessionId);

  res.json({ success: true });
});

app.listen(process.env.PORT || 3000, "0.0.0.0");
