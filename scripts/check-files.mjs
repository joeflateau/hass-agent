// Keep fixing/checking explicit-file-only, never fall back to the whole repository.
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";
const [tool, mode, ...files] = process.argv.slice(2);
if (!files.length || files.some((file) => !statSync(file).isFile()))
  throw new Error("Supply explicit file paths (no directories)");
if (tool === "lint") {
  const source = files.filter((file) => /\.(?:[cm]?js|tsx?|json)$/.test(file));
  if (source.length)
    execFileSync(
      resolve("node_modules/.bin/biome"),
      ["lint", ...(mode === "fix" ? ["--write"] : []), ...source],
      { stdio: "inherit" }
    );
  for (const file of files.filter((file) => file.endsWith(".sh")))
    execFileSync("bash", ["-n", file], { stdio: "inherit" });
} else if (tool === "format") {
  const source = files.filter((file) =>
    /\.(?:[cm]?js|tsx?|json|md|ya?ml)$/.test(file)
  );
  if (source.length)
    execFileSync(
      resolve("node_modules/.bin/prettier"),
      [mode === "fix" ? "--write" : "--check", ...source],
      { stdio: "inherit" }
    );
} else throw new Error("Unknown file checker");
const cFiles = files.filter((file) => file.endsWith(".c"));
if (cFiles.length)
  execFileSync(
    process.env.CLANG_FORMAT || "clang-format",
    [
      "--style=LLVM",
      ...(tool === "format" && mode === "fix"
        ? ["-i"]
        : ["--dry-run", "--Werror"]),
      ...cFiles,
    ],
    { stdio: "inherit" }
  );
const shellFiles = files.filter((file) => file.endsWith(".sh"));
if (tool === "format" && shellFiles.length)
  execFileSync(
    process.env.SHFMT || "shfmt",
    ["-i", "2", mode === "fix" ? "-w" : "-d", ...shellFiles],
    { stdio: "inherit" }
  );
