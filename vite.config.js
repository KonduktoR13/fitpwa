import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { defineConfig } from "vite";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]);
}

// Precache every built file, so the very first launch already works offline.
function serviceWorkerShell() {
  let outDir;
  return {
    name: "service-worker-shell",
    apply: "build",
    configResolved(config) { outDir = resolve(config.root, config.build.outDir); },
    closeBundle() {
      const worker = join(outDir, "sw.js");
      const source = readFileSync(worker, "utf8");
      const shell = files(outDir).filter((file) => file !== worker && !file.endsWith("icon-master.png")).sort();
      const hash = createHash("sha256").update(source);
      shell.forEach((file) => hash.update(file.slice(outDir.length)).update(readFileSync(file)));
      const paths = shell.map((file) => `./${relative(outDir, file)}`).map((path) => (path === "./index.html" ? "./" : path));
      writeFileSync(worker, source
        .replace("${PREFIX}__REVISION__", `\${PREFIX}${hash.digest("hex").slice(0, 12)}`)
        .replace("= __SHELL__", `= ${JSON.stringify(paths)}`));
    }
  };
}

export default defineConfig({
  base: "./",
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [serviceWorkerShell()]
});
