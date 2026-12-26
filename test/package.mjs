// Installs the packed file in an empty project, and loads it with `import` and `require`.
import console from "node:console";
import { execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const folder = mkdtempSync(join(tmpdir(), "enqrypt-package-"));
const run = (command, cwd) => execSync(command, { cwd, encoding: "utf8" });
try {
  // npm 11 gives a list, npm 12 an object: one package either way.
  const [packed] = Object.values(JSON.parse(run(`npm pack --json --pack-destination "${folder}"`)));
  const strange = packed.files
    .map((file) => file.path)
    .filter(
      (path) =>
        !/^(dist\/|src\/|native\/pipe-win32-x64\.node$|package\.json$|README\.md$|LICENSE$)/.test(
          path,
        ),
    );
  if (strange.length > 0) {
    throw new Error(`these files must not be published: ${strange.join(", ")}`);
  }
  writeFileSync(join(folder, "package.json"), '{ "private": true }');
  run(`npm install --offline --no-audit --no-fund "./${packed.filename}"`, folder);
  writeFileSync(
    join(folder, "both.mjs"),
    `import { createRequire } from "node:module";
import { EnQryptError } from "@cipherion/enqrypt";
const required = createRequire(import.meta.url)("@cipherion/enqrypt");
if (required.EnQryptError !== EnQryptError) throw new Error("import and require differ");
if (new EnQryptError("REFUSED", "x").code !== "REFUSED") throw new Error("it does not work");
if (process.platform === "win32") {
  const { loadNative } = await import(new URL("connection/pipe.js", import.meta.resolve("@cipherion/enqrypt")));
  if (loadNative()("\\\\\\\\.\\\\pipe\\\\not-there", "S-1-5-18") !== -2) throw new Error("the native part does not work");
}
`,
  );
  run("node both.mjs", folder);
  console.log(`package: ${packed.files.length} files, works with import and require`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
