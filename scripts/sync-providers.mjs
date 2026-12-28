import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const source = fileURLToPath(new URL("../providers/", import.meta.url));
const root = resolve(source, "../../");
for (const [project, subdir] of [
  ["stview/stview-app", "frontend"],
  ["stinspector", "frontend"],
  ["sky-view", "web"],
  ["st-georegister", "frontend"],
]) {
  const dir = resolve(root, project, subdir, "src/ion");
  const files = project === "st-georegister" ? ["client.mjs", "credits.mjs", "retry.mjs"] : readdirSync(source);
  for (const name of files) {
    const data = readFileSync(resolve(source, name));
    if (process.argv.includes("--write")) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(resolve(dir, name), data);
    } else if (!data.equals(readFileSync(resolve(dir, name))))
      throw Error("Provider mismatch in " + project + "/" + name);
  }
}
