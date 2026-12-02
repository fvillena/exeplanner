import { createHash } from "node:crypto";

const canonical = (value) => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, canonical(value[key])]),
  );
  return value;
};

export const prescriptionRevision = (plan) => createHash("sha256")
  .update(JSON.stringify(canonical(plan))).digest("hex");
