import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const signing = JSON.parse(
  readFileSync(new URL("../signing.json", import.meta.url), "utf8")
);

/** What macOS must be able to say about every release, old and new. */
export function signingRequirement({ identifier, teamId } = signing) {
  if (!/^[A-Za-z0-9.-]+$/.test(identifier) || !/^[A-Z0-9]{10}$/.test(teamId))
    throw new Error("Unsafe signing identifier or team");
  // 1.2.840.113635.100.6.1.13 marks a Developer ID Application certificate.
  return `identifier "${identifier}" and anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${teamId}"`;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === "requirement") console.log(signingRequirement());
  else if (process.argv[2] === "identifier") console.log(signing.identifier);
  else throw new Error("Specify requirement or identifier");
}
