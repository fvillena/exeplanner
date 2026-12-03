import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import test from "node:test";
import express from "express";
import { createPlansRouter } from "./plans.js";
import { prescriptionRevision } from "./revision.js";

const plan = () => ({ version: 2, name: "Prueba", sessions: [{ id: 1, exercises: [
  { id: 2, name: "Remo", plan: [{ week: 1, sets: "3" }, { week: 2, sets: "4" }] },
] }] });

async function setup(t) {
  const docs = [];
  const matches = (doc, filter) => Object.entries(filter).every(([field, condition]) => {
    if (field === "$or") return condition.some((part) => matches(doc, part));
    if (condition && typeof condition === "object") {
      return (!Object.hasOwn(condition, "$exists") || Object.hasOwn(doc, field) === condition.$exists) &&
        (!Object.hasOwn(condition, "$eq") || isDeepStrictEqual(doc[field], condition.$eq));
    }
    return doc[field] === condition;
  });
  const collection = {
    writes: 0,
    async findOne(filter) { return structuredClone(docs.find((doc) => matches(doc, filter)) || null); },
    async insertOne(value) {
      const doc = structuredClone({ ...value, _id: `plan-${docs.length + 1}` });
      docs.push(doc);
      return { insertedId: doc._id };
    },
    async updateOne(filter, update) {
      collection.beforeUpdate?.();
      const doc = docs.find((doc) => matches(doc, filter));
      if (!doc) return { matchedCount: 0 };
      collection.writes++;
      for (const [field, value] of Object.entries(update.$set || {})) {
        const keys = field.split(".");
        const parent = keys.slice(0, -1).reduce((value, key) => value[key] ??= {}, doc);
        parent[keys.at(-1)] = structuredClone(value);
      }
      for (const field of Object.keys(update.$unset || {})) {
        const keys = field.split(".");
        const parent = keys.slice(0, -1).reduce((value, key) => value?.[key], doc);
        if (parent) delete parent[keys.at(-1)];
      }
      return { matchedCount: 1 };
    },
  };
  const app = express();
  app.use(express.json());
  app.use(createPlansRouter({ getPlans: () => collection }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const request = async (path, { body, ...options } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      ...options, headers: { "content-type": "application/json", ...options.headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const created = await request("/api/plans", { method: "POST", body: plan() });
  const put = (candidate, revision = created.body.prescriptionRevision, headers = {}) => request(`/api/plans/${created.body.id}/prescription`, {
    method: "PUT", body: candidate, headers: { authorization: `Bearer ${created.body.prescriberToken}`,
      ...(revision === null ? {} : { "If-Match": revision }), ...headers },
  });
  return { docs, collection, request, created, put };
}

test("revision canonica SHA256 pura conserva arrays y no muta la prescripcion", () => {
  const value = { z: [{ b: 2, a: 1 }, 3], a: "texto" };
  const before = structuredClone(value);
  const reordered = { a: "texto", z: [{ a: 1, b: 2 }, 3] };
  assert.equal(prescriptionRevision(value), createHash("sha256").update(JSON.stringify(reordered)).digest("hex"));
  assert.equal(prescriptionRevision(value), prescriptionRevision(reordered));
  assert.notEqual(prescriptionRevision(value), prescriptionRevision({ ...value, z: [...value.z].reverse() }));
  assert.deepEqual(value, before);
});

test("REST crea y lee revisiones derivadas sin persistir campos ni mutar en GET", async (t) => {
  const { docs, request, created } = await setup(t);
  assert.equal(created.status, 201);
  assert.match(created.body.prescriptionRevision, /^[a-f0-9]{64}$/);
  const before = structuredClone(docs);
  for (const path of [
    `/api/prescriber/plans/${created.body.prescriberToken}`,
    `/api/student/plans/${created.body.studentToken}`,
    `/api/plans/access/${created.body.prescriberToken}`,
    `/api/plans/access/${created.body.studentToken}`,
  ]) {
    const read = await request(path);
    assert.equal(read.status, 200);
    assert.equal(read.body.prescriptionRevision, created.body.prescriptionRevision);
    if (!path.includes("/student/plans/")) assert.equal(read.headers.get("cache-control"), "no-store");
  }
  assert.deepEqual(docs, before);
  assert.equal(Object.hasOwn(docs[0], "prescriptionRevision"), false);
});

test("REST exige hash plano If-Match, rechaza revisiones antiguas y no muta al fallar", async (t) => {
  const { docs, created, put, collection } = await setup(t);
  const before = structuredClone(docs);
  assert.equal((await put(plan(), null)).status, 428);
  for (const revision of ["0".repeat(64), `"${created.body.prescriptionRevision}"`, "*", "invalid"]) {
    assert.equal((await put(plan(), revision)).status, 409);
  }
  assert.equal((await put(plan(), undefined, { authorization: "Bearer invalid" })).status, 401);
  assert.equal((await put({ version: 2 })).status, 400);
  assert.equal(collection.writes, 0);
  assert.deepEqual(docs, before);
  const candidate = { ...plan(), name: "Nueva" };
  const saved = await put(candidate);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, { ok: true, prescriptionRevision: prescriptionRevision(candidate) });
  const after = structuredClone(docs);
  assert.equal((await put(plan())).status, 409);
  assert.deepEqual(docs, after);
  assert.equal(Object.hasOwn(docs[0], "prescriptionRevision"), false);
});

test("ejecuciones y fechas no invalidan revision; PUT conserva registros validos y semantica de limpieza", async (t) => {
  const { docs, request, created, put } = await setup(t);
  const student = `/api/student/plans/${created.body.studentToken}`;
  assert.equal((await request(`${student}/execution`, { method: "PATCH", body: {
    week: 1, session: 1, exercise: 2, values: { sets: "8", studentComment: "Hecho" }, sessionDate: "2026-12-02",
  } })).status, 200);
  const read = await request(`/api/prescriber/plans/${created.body.prescriberToken}`);
  assert.equal(read.body.prescriptionRevision, created.body.prescriptionRevision);
  docs[0].execution["2:1:2"] = { sets: "9" };
  const execution = structuredClone(docs[0].execution["1:1:2"]);
  const candidate = plan();
  candidate.sessions[0].exercises[0].plan.pop();
  assert.equal((await put(candidate)).status, 200);
  assert.deepEqual(docs[0].execution, { "1:1:2": execution });
  assert.deepEqual(docs[0].sessionDates, { "1:1": "2026-12-02" });
});

test("CAS REST rechaza carreras de prescripcion o ejecucion sin pisar el cambio concurrente", async (t) => {
  for (const field of ["prescribedPlan", "execution"]) await t.test(field, async (t) => {
    const { docs, put, collection } = await setup(t);
    let concurrent;
    collection.beforeUpdate = () => {
      if (field === "prescribedPlan") docs[0].prescribedPlan.generalNotes = "Cambio MCP concurrente";
      else docs[0].execution["1:1:2"] = { sets: "10" };
      concurrent = structuredClone(docs);
    };
    const result = await put({ ...plan(), name: "Editor obsoleto" });
    assert.equal(result.status, 409);
    assert.equal(collection.writes, 0);
    assert.deepEqual(docs, concurrent);
  });
});

test("CAS REST distingue execution ausente de campo creado concurrentemente", async (t) => {
  const { docs, put, collection } = await setup(t);
  delete docs[0].execution;
  collection.beforeUpdate = () => { docs[0].execution = {}; };
  assert.equal((await put({ ...plan(), name: "Cambio" })).status, 409);
  collection.beforeUpdate = undefined;
  delete docs[0].execution;
  assert.equal((await put({ ...plan(), name: "Cambio" })).status, 200);
  assert.deepEqual(docs[0].execution, {});
});

test("CAS REST no sobrescribe fechas concurrentes y un guardado identico conserva revision", async (t) => {
  const { docs, created, put, collection } = await setup(t);
  collection.beforeUpdate = () => { docs[0].sessionDates["1:1"] = "2026-12-02"; };
  const saved = await put(plan());
  assert.equal(saved.status, 200);
  assert.equal(saved.body.prescriptionRevision, created.body.prescriptionRevision);
  assert.deepEqual(docs[0].sessionDates, { "1:1": "2026-12-02" });
});

test("REST valida media estricta en POST/PUT sin escrituras parciales y permite rutas inexistentes", async (t) => {
  const { docs, request, put, collection } = await setup(t);
  const animationUrl = "/exercise-media/videos/not-installed_123.gif";
  const imageUrl = "/exercise-media/images/not-installed_123.webp";
  const invalid = [null, {}, [], "", { unknown: animationUrl }, { animationUrl, unknown: true },
    { animationUrl: null }, { imageUrl: 1 }, { animationUrl: "" }, { imageUrl: "" }];
  for (const value of ["https://example.com/a.gif", "//example.com/a.gif", "/exercise-media/videos/../a.gif",
    "/exercise-media/videos/%61.gif", `${animationUrl}?a=1`, `${animationUrl}#a`, "data:image/gif;base64,AAAA",
    "/exercise-media/videos/a.mp4", "/exercise-media/videos/a.webm", "/exercise-media/videos/a.png",
    `/exercise-media/videos/${"a".repeat(490)}.gif`]) invalid.push({ animationUrl: value });
  for (const value of [animationUrl, "/exercise-media/images/a.svg", "/exercise-media/images/a.gif",
    "/exercise-media/images/../a.png", "https://example.com/a.png", "//example.com/a.png", "/exercise-media/images/%61.png",
    `${imageUrl}?x`, `${imageUrl}#x`, "data:image/png;base64,AAAA", `/exercise-media/images/${"a".repeat(490)}.jpg`]) invalid.push({ imageUrl: value });
  const before = structuredClone(docs);
  for (const media of invalid) {
    const candidate = plan(); candidate.sessions[0].exercises[0].media = media;
    assert.equal((await request("/api/plans", { method: "POST", body: candidate })).status, 400, JSON.stringify(media));
    assert.equal((await put(candidate)).status, 400, JSON.stringify(media));
    assert.deepEqual(docs, before);
  }
  const weekly = plan(); weekly.sessions[0].exercises[0].plan[0].media = { animationUrl };
  assert.equal((await put(weekly)).status, 400);
  assert.equal(collection.writes, 0);
  for (const media of [{ animationUrl }, ...["png", "jpg", "jpeg", "webp"].map((ext) => ({ imageUrl: `/exercise-media/images/a.${ext}` })), { animationUrl, imageUrl }]) {
    const candidate = plan(); candidate.sessions[0].exercises[0].media = media;
    const saved = await request("/api/plans", { method: "POST", body: candidate });
    assert.equal(saved.status, 201);
    const read = await request(`/api/student/plans/${saved.body.studentToken}`);
    assert.deepEqual(read.body.prescribedPlan, candidate);
  }
});

test("REST convierte weeks preservando medios estructurales sin copiarlos a dosis", async (t) => {
  const { request, docs } = await setup(t);
  const media = { animationUrl: "/exercise-media/videos/a.gif", imageUrl: "/exercise-media/images/a.png" };
  const candidate = { version: 2, weeks: [1, 2].map((number) => ({ number, days: [{ id: 5, name: "Dia", exercises: [
    { id: 8, name: "Remo", media, sets: String(number + 2) },
    { id: 9, name: "Manual", reps: "10" },
  ] }] })) };
  const saved = await request("/api/plans", { method: "POST", body: candidate });
  assert.equal(saved.status, 201);
  const exercises = docs[1].prescribedPlan.sessions[0].exercises;
  assert.deepEqual(exercises[0].media, media);
  assert.equal(Object.hasOwn(exercises[1], "media"), false);
  assert.deepEqual(exercises[0].plan.map((dose) => dose.sets), ["3", "4"]);
  for (const exercise of exercises) assert.ok(exercise.plan.every((dose) => !Object.hasOwn(dose, "media")));
  candidate.weeks[1].days[0].exercises[0].media = {};
  const before = structuredClone(docs);
  assert.equal((await request("/api/plans", { method: "POST", body: candidate })).status, 400);
  assert.deepEqual(docs, before);
});

test("cambiar solo medios invalida revision REST y preserva ejecuciones y fechas", async (t) => {
  const { docs, put, created, request } = await setup(t);
  docs[0].execution = { "1:1:2": { sets: "8" } };
  docs[0].sessionDates = { "1:1": "2026-12-02" };
  const before = structuredClone(docs[0]);
  const candidate = plan();
  candidate.sessions[0].exercises[0].media = { animationUrl: "/exercise-media/videos/a.gif", imageUrl: "/exercise-media/images/a.jpg" };
  const saved = await put(candidate);
  assert.equal(saved.status, 200);
  assert.notEqual(saved.body.prescriptionRevision, created.body.prescriptionRevision);
  assert.equal((await put(plan())).status, 409);
  delete candidate.sessions[0].exercises[0].media.animationUrl;
  const imageOnly = await put(candidate, saved.body.prescriptionRevision);
  assert.equal(imageOnly.status, 200);
  assert.notEqual(imageOnly.body.prescriptionRevision, saved.body.prescriptionRevision);
  assert.deepEqual((await request(`/api/student/plans/${created.body.studentToken}`)).body.prescribedPlan, candidate);
  assert.deepEqual(docs[0].execution, before.execution);
  assert.deepEqual(docs[0].sessionDates, before.sessionDates);
});
