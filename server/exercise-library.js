import { readFile } from "node:fs/promises";
import { filterLibrary, libraryLabel } from "../src/exercise-library.js";

let libraryPromise;
export function loadServerExerciseLibrary() {
  if (!libraryPromise) {
    libraryPromise = Promise.all([
      readFile(new URL("../src/data/exercises.json", import.meta.url), "utf8"),
      readFile(new URL("../src/data/exercises-source.json", import.meta.url), "utf8"),
      readFile(new URL("../src/data/exercises.LICENSE.txt", import.meta.url), "utf8"),
    ]).then(([records, source, licenseText]) => {
      const exercises = JSON.parse(records);
      const metadata = JSON.parse(source);
      if (!Array.isArray(exercises) || !exercises.length || exercises.some((record) =>
        !record || ["id", "name", "category", "equipment", "target", "description"].some((field) => typeof record[field] !== "string"))) {
        throw new Error("Catalogo no valido");
      }
      const options = Object.fromEntries(["category", "equipment", "target"].map((field) => [field,
        [...new Set(exercises.map((record) => record[field]))].sort().map((value) => ({ value, label: libraryLabel(value) })),
      ]));
      return { exercises, options, attribution: {
        repository: metadata.repo, revision: metadata.revision, licenseText,
        media: { attribution: metadata.media.attribution, license: metadata.media.license },
      } };
    }).catch((error) => { libraryPromise = undefined; throw error; });
  }
  return libraryPromise;
}

export { filterLibrary, libraryLabel };
