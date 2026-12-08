import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";

const ROOT_DIR = path.resolve(__dirname, "../../../..");

function findLocalVsCodeExecutable(): string | undefined {
  if (process.env["VSCODE_EXECUTABLE_PATH"]) {
    return process.env["VSCODE_EXECUTABLE_PATH"];
  }
  const candidates = [
    "/Applications/Visual Studio Code.app/Contents/MacOS/Code",
    "/Applications/Visual Studio Code.app/Contents/MacOS/Electron",
    "/Applications/Visual Studio Code - Insiders.app/Contents/MacOS/Code - Insiders",
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

async function main(): Promise<void> {
  const singlePanePath = path.join(ROOT_DIR, "extensions/single-pane");
  const simDomainPath = path.join(ROOT_DIR, "extensions/sim-domain");
  const samplesWorkspace = path.join(ROOT_DIR, "extensions/sim-domain/samples");
  const extensionTestsPath = path.join(__dirname, "suite.js");
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "team-ext-vscode-test-"));

  try {
    const vscodeExecutablePath = findLocalVsCodeExecutable();
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: [singlePanePath, simDomainPath],
      extensionTestsPath,
      launchArgs: [samplesWorkspace, "--disable-extensions", "--user-data-dir", userDataDir],
    });
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

void main().catch((err: unknown) => {
  console.error("VS Code Extension Host E2E tests failed:", err);
  process.exit(1);
});
