// Builds the native part for Windows, and puts it where the package has it. It needs Rust.
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";

const folder = fileURLToPath(new URL(".", import.meta.url));
execFileSync("cargo", ["build", "--release", "--locked", "--target", "x86_64-pc-windows-msvc"], {
  cwd: folder,
  stdio: "inherit",
});
copyFileSync(
  `${folder}/target/x86_64-pc-windows-msvc/release/enqrypt_pipe.dll`,
  `${folder}/pipe-win32-x64.node`,
);
