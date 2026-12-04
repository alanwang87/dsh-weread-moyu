import { SourceTextModule } from "node:vm";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
let failed = false;
for (const file of files) {
  try {
    new SourceTextModule(readFileSync(file, "utf8"), { identifier: file });
    console.log("OK  ", file);
  } catch (err) {
    failed = true;
    console.error("FAIL", file, "\n", err.stack);
  }
}
process.exit(failed ? 1 : 0);
