import * as esbuild from "esbuild";
import sveltePlugin from "esbuild-svelte";

const isWatch = process.argv.includes("--watch");

function printBundleSizes(label, metafile) {
  if (!metafile?.outputs) return;
  const parts = Object.entries(metafile.outputs)
    .filter(([file]) => !file.endsWith(".map"))
    .map(([file, info]) => `${file}: ${(info.bytes / 1024).toFixed(1)} KB`);
  console.log(`[${label}] ${parts.join(" | ")}`);
}

/** @type {import('esbuild').BuildOptions} */
const extensionConfig = {
  entryPoints: ["src/extension.ts"],
  outfile: "dist/extension.js",
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  external: ["vscode"],
  sourcemap: true,
  minify: !isWatch,
  metafile: true,
  logLevel: "info",
};

/** @type {import('esbuild').BuildOptions} */
const webviewConfig = {
  entryPoints: ["src/webview/main.ts"],
  outfile: "dist/webview.js",
  bundle: true,
  platform: "browser",
  target: "es2022",
  format: "iife",
  conditions: ["svelte", "browser"],
  sourcemap: true,
  minify: !isWatch,
  metafile: true,
  logLevel: "info",
  plugins: [
    sveltePlugin({
      compilerOptions: {
        css: "external",
        runes: true,
      },
    }),
  ],
};

if (isWatch) {
  const [extCtx, webCtx] = await Promise.all([
    esbuild.context(extensionConfig),
    esbuild.context(webviewConfig),
  ]);
  await Promise.all([extCtx.watch(), webCtx.watch()]);
  console.log("Watching sim-domain extension host + Svelte 5 webview...");
} else {
  const [extResult, webResult] = await Promise.all([
    esbuild.build(extensionConfig),
    esbuild.build(webviewConfig),
  ]);
  printBundleSizes("sim-domain-host", extResult.metafile);
  printBundleSizes("sim-domain-webview", webResult.metafile);
}
