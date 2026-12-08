import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// This release ships engineering-workbench only. sim-domain and starter-pack stay in the
// repo; add them back to RELEASE_EXTENSIONS when they are ready to ship.
const RELEASE_EXTENSIONS = [{ dir: "extensions/single-pane", name: "engineering-workbench" }];

const readVersion = (dir) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, dir, "package.json"), "utf8")).version;
const version = readVersion(RELEASE_EXTENSIONS[0].dir);
const bundleName = `engineering-workbench-v${version}`;
const releaseRoot = path.join(ROOT, "release");
const stageDir = path.join(releaseRoot, bundleName);
const zipPath = path.join(releaseRoot, `${bundleName}.zip`);

const vsixArtifacts = RELEASE_EXTENSIONS.map(({ dir, name }) => {
  const file = `${name}-${readVersion(dir)}.vsix`;
  return { src: path.join(ROOT, dir, file), dest: path.join(dir, file) };
});

const scripts = [
  "scripts/install-team-extensions.sh",
  "scripts/install-team-extensions.ps1",
];

fs.rmSync(stageDir, { recursive: true, force: true });
fs.rmSync(zipPath, { force: true });
fs.mkdirSync(stageDir, { recursive: true });

for (const item of vsixArtifacts) {
  if (!fs.existsSync(item.src)) {
    throw new Error(`Missing packaged VSIX: ${item.src}. Run 'npm run package' first.`);
  }
  const target = path.join(stageDir, item.dest);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(item.src, target);
}

for (const rel of scripts) {
  const src = path.join(ROOT, rel);
  const target = path.join(stageDir, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(src, target);
  if (rel.endsWith(".sh")) {
    fs.chmodSync(target, 0o755);
  }
}

const installReadme = `# Engineering Workbench — Offline Team Release (${bundleName})

## Install (Windows PowerShell)
\`\`\`powershell
.\\scripts\\install-team-extensions.ps1
\`\`\`

## Install (macOS / Linux)
\`\`\`bash
./scripts/install-team-extensions.sh
\`\`\`

## First-Time Setup in VS Code
1. Click the **Engineering Workbench** icon in the Activity Bar, then **Open Workbench**.
2. Run **\`Workbench: Configure Connection\`** to connect to your Jira, Bitbucket and Bamboo servers (Demo Mode works out of the box).
3. Run **\`Workbench: Doctor (Run Diagnostics)\`** anytime to verify connectivity, TLS/CA certs, Git remotes, and installed extensions.
`;

fs.writeFileSync(path.join(stageDir, "INSTALL.md"), installReadme, "utf8");

try {
  execFileSync("zip", ["-rq", zipPath, bundleName], { cwd: releaseRoot });
  const stat = fs.statSync(zipPath);
  console.log(
    `[release-bundle] Created ${path.relative(ROOT, zipPath)} (${(stat.size / 1024).toFixed(1)} KB)`,
  );
} catch {
  console.log(
    `[release-bundle] Staged folder at ${path.relative(ROOT, stageDir)} (zip CLI not available — compress folder manually)`,
  );
}
