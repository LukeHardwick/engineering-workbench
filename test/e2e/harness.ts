import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

export const ROOT_DIR = path.resolve(__dirname, "../../../..");
export const SCREENSHOT_DIR = path.join(ROOT_DIR, "test/e2e/screenshots");

const VSCODE_DARK_THEME_CSS = `
:root {
  --vscode-foreground: #cccccc;
  --vscode-descriptionForeground: #9d9d9d;
  --vscode-editor-background: #1e1e1e;
  --vscode-sideBar-background: #252526;
  --vscode-widget-border: #3c3c3c;
  --vscode-panel-border: #3c3c3c;
  --vscode-input-background: #3c3c3c;
  --vscode-input-foreground: #cccccc;
  --vscode-input-border: #4b4b4b;
  --vscode-button-background: #0e639c;
  --vscode-button-foreground: #ffffff;
  --vscode-button-hoverBackground: #1177bb;
  --vscode-button-secondaryBackground: #3a3d41;
  --vscode-button-secondaryForeground: #ffffff;
  --vscode-badge-background: #4d4d4d;
  --vscode-badge-foreground: #ffffff;
  --vscode-list-hoverBackground: #2a2d2e;
  --vscode-list-activeSelectionBackground: #094771;
  --vscode-list-activeSelectionForeground: #ffffff;
  --vscode-textLink-foreground: #3794ff;
  --vscode-testing-iconPassed: #2ea043;
  --vscode-testing-iconFailed: #f85149;
  --vscode-errorForeground: #f48771;
  --vscode-font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --vscode-font-size: 13px;
  --vscode-editor-font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
`;

export interface MountWebviewOptions<TToHost, TToWebview> {
  readonly jsPath: string;
  readonly cssPath: string;
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly onMessage?: (
    msg: TToHost,
    postToWebview: (payload: TToWebview) => Promise<void>,
  ) => Promise<void> | void;
}

export interface MountedWebview<TToHost, TToWebview> {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly sentMessages: TToHost[];
  readonly postToWebview: (payload: TToWebview) => Promise<void>;
  readonly screenshot: (name: string) => Promise<string>;
  readonly assertNoErrors: () => void;
  readonly close: () => Promise<void>;
}

function findChromiumExecutable(): string | undefined {
  if (process.env["PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"]) {
    return process.env["PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"];
  }
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

export async function launchHeadlessBrowser(): Promise<Browser> {
  const executablePath = findChromiumExecutable();
  return chromium.launch({
    headless: true,
    executablePath,
  });
}

/**
 * Mounts a compiled VS Code extension webview bundle (dist/webview.js + dist/webview.css)
 * inside Playwright with a mocked acquireVsCodeApi() bridge and strict error capture.
 */
export async function mountWebview<TToHost, TToWebview>(
  browser: Browser,
  options: MountWebviewOptions<TToHost, TToWebview>,
): Promise<MountedWebview<TToHost, TToWebview>> {
  const { jsPath, cssPath, onMessage, viewport = { width: 1280, height: 820 } } = options;
  const jsSource = fs.readFileSync(jsPath, "utf8");
  const cssSource = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, "utf8") : "";

  const context = await browser.newContext({ viewport });
  const page = await context.newPage();

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const sentMessages: TToHost[] = [];

  page.on("pageerror", (err) => {
    pageErrors.push(err instanceof Error ? err.message : String(err));
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  const postToWebview = async (payload: TToWebview): Promise<void> => {
    await page.evaluate((data: unknown) => {
      window.dispatchEvent(new MessageEvent("message", { data }));
    }, payload);
  };

  await page.exposeFunction("__vscodePostMessage", async (msg: TToHost) => {
    sentMessages.push(msg);
    if (onMessage) {
      await onMessage(msg, postToWebview);
    }
  });

  await page.setContent(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>${VSCODE_DARK_THEME_CSS}</style>
  <style>${cssSource}</style>
</head>
<body>
  <div id="app"></div>
  <script>
    let __state = undefined;
    window.acquireVsCodeApi = () => ({
      postMessage(msg) { window.__vscodePostMessage(msg); },
      getState() { return __state; },
      setState(s) { __state = s; return s; }
    });
  </script>
</body>
</html>`);

  await page.addScriptTag({ content: jsSource });

  const screenshot = async (name: string): Promise<string> => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const outPath = path.join(SCREENSHOT_DIR, `${name}.png`);
    await page.screenshot({ path: outPath, fullPage: false });
    return outPath;
  };

  const assertNoErrors = (): void => {
    if (pageErrors.length > 0 || consoleErrors.length > 0) {
      throw new Error(
        `Webview runtime errors detected:\n  pageErrors: ${JSON.stringify(pageErrors)}\n  consoleErrors: ${JSON.stringify(consoleErrors)}`,
      );
    }
  };

  return {
    page,
    context,
    sentMessages,
    postToWebview,
    screenshot,
    assertNoErrors,
    close: () => context.close(),
  };
}
