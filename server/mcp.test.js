import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { isDeepStrictEqual } from "node:util";
import test from "node:test";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createMcpRouter } from "./mcp.js";
import { prescriptionRevision } from "./revision.js";
import { createPlansRouter } from "./plans.js";
import { exerciseGifUrl } from "../src/exercise-library.js";
import { animationUrlPattern, imageUrlPattern } from "../src/exercise-media.js";

const key = "mcp-test-key-not-a-real-secret-123456789";
const origin = "https://planner.example.com";
const plan = () => ({ version: 2, name: "Prueba", sessions: [{ id: 1, name: "Sesion", exercises: [
  { id: 2, name: "Sentadilla", plan: [{ week: 1, sets: "3" }, { week: 2, sets: "4" }] },
  { id: 3, name: "Remo", plan: [{ week: 1 }, { week: 2 }] },
] }] });

async function setup(t, options = {}) {
  const docs = [];
  const matching = (filter) => docs.filter((doc) => Object.entries(filter).every(([field, condition]) => {
    const value = field.split(".").reduce((value, key) => value?.[key], doc);
    return new RegExp(condition.$regex, condition.$options).test(value || "");
  }));
  const collection = {
    async countDocuments(filter) { return matching(filter).length; },
    find(filter, { projection }) {
      collection.lastListQuery = { filter, projection };
      let sorting, offset = 0, size;
      return {
        sort(value) { sorting = value; return this; },
        skip(value) { offset = value; return this; },
        limit(value) { size = value; return this; },
        async toArray() {
          return matching(filter).sort((a, b) => {
            for (const [field, direction] of Object.entries(sorting)) {
              if (a[field] > b[field]) return direction;
              if (a[field] < b[field]) return -direction;
            }
            return 0;
          }).slice(offset, offset + size).map((doc) => ({
            _id: doc._id, prescribedPlan: { name: doc.prescribedPlan?.name, student: doc.prescribedPlan?.student },
            createdAt: doc.createdAt, updatedAt: doc.updatedAt, studentToken: doc.studentToken,
          }));
        },
      };
    },
    async findOne(filter) { return structuredClone(docs.find((doc) => Object.entries(filter).every(([field, value]) => doc[field] === value)) || null); },
    async insertOne(doc) {
      const saved = structuredClone({ ...doc, _id: `plan-${docs.length + 1}` });
      docs.push(saved);
      return { insertedId: saved._id };
    },
    async updateOne(filter, update) {
      collection.beforeUpdate?.();
      const doc = docs.find((doc) => Object.entries(filter).every(([field, condition]) => {
        if (condition && typeof condition === "object") {
          return (!Object.hasOwn(condition, "$exists") || Object.hasOwn(doc, field) === condition.$exists) &&
            (!Object.hasOwn(condition, "$eq") || isDeepStrictEqual(doc[field], condition.$eq));
        }
        return doc[field] === condition;
      }));
      if (!doc) return { matchedCount: 0 };
      Object.assign(doc, structuredClone(update.$set));
      return { matchedCount: 1 };
    },
  };
  let clock = Date.now();
  const app = express();
  app.use("/api/mcp", createMcpRouter({ getPlans: () => collection, apiKey: key, publicOrigin: origin, now: () => clock, ...options }));
  app.use(express.json());
  app.use(createPlansRouter({ getPlans: () => collection }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/mcp`;
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  });
  const headers = { "x-api-key": key, host: new URL(origin).host };
  // Node fetch may replace Host; use HTTP directly to model the preserving proxy.
  const httpFetch = (input, init = {}) => new Promise((resolve, reject) => {
    const req = httpRequest(String(input), { method: init.method, headers: Object.fromEntries(new Headers(init.headers)) }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve(new Response([204, 205, 304].includes(res.statusCode) ? null : Buffer.concat(chunks), {
        status: res.statusCode, headers: res.headers,
      })));
    });
    req.on("error", reject);
    req.end(init.body);
  });
  const request = (init = {}) => httpFetch(url, { ...init, headers: { ...headers, ...init.headers } });
  const connect = async (authKey = key) => {
    const client = new Client({ name: "exeplanner-test", version: "1.0.0" });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { ...headers, "x-api-key": authKey } }, fetch: httpFetch }));
    return client;
  };
  const rest = async (path, { body, ...init } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      ...init, headers: { "content-type": "application/json", ...init.headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  return { docs, collection, request, connect, rest, advance: (ms) => { clock += ms; } };
}

const call = async (client, name, args) => {
  const response = await client.callTool({ name, arguments: args });
  return { ...JSON.parse(response.content[0].text), isError: Boolean(response.isError) };
};
const create = (client, value = plan()) => call(client, "create_plan", { plan: value });
const preview = async (client, prescriber, value, expectedRevision) => {
  const read = expectedRevision === undefined ? await call(client, "get_plan", { prescriber }) : null;
  return call(client, "preview_plan_update", { prescriber, plan: value, expectedRevision: expectedRevision ?? read.revision ?? "0".repeat(64) });
};

test("requisitos publican esquema completo, entrevista y dosis sin acceder a la base", async (t) => {
  const { connect } = await setup(t, { getPlans: () => { throw new Error("No debe consultar planes"); } });
  const client = await connect();
  const tools = (await client.listTools()).tools;
  for (const name of ["get_plan_requirements", "review_plan_completeness"]) {
    assert.equal(tools.find((tool) => tool.name === name).annotations.readOnlyHint, true);
  }
  assert.match(client.getInstructions(), /get_plan_requirements/);
  const requirements = await call(client, "get_plan_requirements", {});
  assert.equal(requirements.isError, false);
  assert.equal(requirements.fields.length, 11);
  for (const name of ["age", "sex", "weight", "height", "bodyFat", "injuries", "medicalNotes", "caseDescription", "goal"]) {
    const field = requirements.fields.find(({ path }) => path === `studentProfile.${name}`);
    assert.ok(field.question);
    assert.ok(requirements.planSchema.properties.studentProfile.properties[name].description);
    assert.ok(tools.find((tool) => tool.name === "create_plan").inputSchema.properties.plan.properties.studentProfile.properties[name].description);
  }
  assert.match(requirements.planSchema.properties.studentProfile.properties.weight.description, /no 90 kg/);
  assert.match(requirements.guidance, /No confundir ficha revisada con aptitud medica/);
  assert.deepEqual(requirements.exerciseRequirements.cardio.notApplicable, ["sets", "reps", "load", "rest"]);
  assert.ok(requirements.planSchema.properties.sessions.items.properties.exercises.items.properties.plan.items.properties.rest.description);
  const weekly = requirements.planSchema.properties.sessions.items.properties.exercises.items.properties.plan.items.properties;
  assert.match(weekly.load.description, /texto corto/);
  assert.match(weekly.load.description, /extensas en notes/);
  assert.match(weekly.notes.description, /mantener load corto/);
  for (const name of ["create_plan", "preview_plan_update", "update_plan", "review_plan_completeness"]) {
    const dose = tools.find((tool) => tool.name === name).inputSchema.properties.plan.properties.sessions.items.properties.exercises.items.properties.plan.items.properties;
    assert.equal(dose.load.description, weekly.load.description);
    assert.equal(dose.notes.description, weekly.notes.description);
  }
  assert.equal((await call(client, "review_plan_completeness", { plan: { version: 2 } })).isError, false);
});

test("revision de entrevista acepta borradores y resoluciones explicitas sin escribir", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const draft = { version: 2, studentProfile: { goal: "Bajar de peso" } };
  const result = await call(client, "review_plan_completeness", { plan: draft });
  assert.equal(result.isError, false);
  assert.equal(result.interviewReviewed, false);
  assert.equal(result.pendingFields.length, 10);
  assert.ok(result.pendingFields.includes("studentProfile.sex"));
  assert.ok(result.pendingFields.includes("studentProfile.bodyFat"));
  assert.ok(result.pendingFields.includes("studentProfile.injuries"));
  assert.ok(!result.pendingFields.includes("studentProfile.goal"));
  const fieldResolutions = Object.fromEntries(result.pendingFields.map((path) => [path, path === "studentProfile.sex" ? "declined" : "unknown"]));
  const resolved = await call(client, "review_plan_completeness", { plan: { ...draft, sessions: [] }, fieldResolutions });
  assert.equal(resolved.interviewReviewed, true);
  assert.deepEqual(resolved.pendingFields, []);
  assert.equal(resolved.fields.find(({ path }) => path === "studentProfile.sex").status, "declined");
  assert.equal(resolved.fields.find(({ path }) => path === "studentProfile.bodyFat").status, "unknown");
  assert.equal((await call(client, "review_plan_completeness", { plan: draft })).interviewReviewed, false);
  for (const args of [
    { plan: draft, fieldResolutions: { "studentProfile.sex": "provided" } },
    { plan: draft, fieldResolutions: { "studentProfile.fake": "unknown" } },
    { plan: { ...draft, fieldResolutions } },
    { plan: { ...draft, studentProfile: { age: 32 } } },
  ]) assert.equal((await call(client, "review_plan_completeness", args)).code, "INVALID_INPUT");
  assert.deepEqual(docs, []);
});

test("revision senala formatos y dosis aplicables sin confundir vacios con problemas clinicos", async (t) => {
  const { connect } = await setup(t);
  const client = await connect();
  const draft = plan();
  draft.studentProfile = { age: "32 anos", weight: "90 kg", height: "179 cm", bodyFat: "101", sex: "Masculino" };
  draft.sessions[0].exercises = [
    { id: 1, name: "Caminar", type: "cardio", description: "Caminar en plano", plan: [{ week: 1, metric: "30 minutos", intensity: "Conversacional" }] },
    { id: 2, name: "Movilidad", type: "mobility", description: "Mover despacio", plan: [{ week: 1, metric: "5 minutos", intensity: "Suave" }] },
    { id: 3, name: "Remo", plan: [{ week: 1 }] },
  ];
  const result = await call(client, "review_plan_completeness", { plan: draft });
  assert.equal(result.warnings.filter(({ code }) => code === "PROFILE_NUMBER_FORMAT").length, 4);
  assert.equal(result.warnings.filter(({ code }) => code === "EXERCISE_DOSE_MISSING").length, 4);
  assert.ok(result.warnings.filter(({ code }) => code.startsWith("EXERCISE_")).every(({ path }) => path.startsWith("sessions[0].exercises[2]")));
  draft.studentProfile = { age: "32", weight: "90", height: "179", bodyFat: "24.5", sex: "Masculino" };
  const valid = await call(client, "review_plan_completeness", { plan: draft, fieldResolutions: { "studentProfile.sex": "declined" } });
  assert.equal(valid.warnings.some(({ code }) => code === "PROFILE_NUMBER_FORMAT"), false);
  assert.equal(valid.fields.find(({ path }) => path === "studentProfile.sex").status, "provided");
});

test("completitud acompana lecturas y escrituras parciales sin persistir estados ni cambiar revisiones", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const created = await create(client);
  assert.equal(created.completeness.interviewReviewed, false);
  assert.ok(created.completeness.pendingFields.includes("studentProfile.bodyFat"));
  const before = structuredClone(docs[0]);
  const read = await call(client, "get_plan", { prescriber: created.studentUrl });
  assert.deepEqual(read.completeness, created.completeness);
  assert.equal(read.revision, created.revision);
  assert.deepEqual(docs[0], before);
  const candidate = structuredClone(read.prescribedPlan);
  candidate.studentProfile.injuries = "Molestias al subir y bajar escaleras; caminar en plano no molesta";
  const approval = await preview(client, created.prescriberUrl, candidate);
  assert.ok(!approval.completeness.pendingFields.includes("studentProfile.injuries"));
  assert.deepEqual(docs[0], before);
  const updated = await call(client, "update_plan", { prescriber: created.prescriberUrl, plan: candidate, approvalToken: approval.approvalToken });
  assert.equal(updated.isError, false);
  assert.deepEqual(updated.completeness, approval.completeness);
  assert.equal(docs[0].completeness, undefined);
  assert.equal(docs[0].fieldResolutions, undefined);
  assert.equal(docs[0].prescribedPlan.completeness, undefined);
  assert.equal(docs[0].prescribedPlan.fieldResolutions, undefined);
});

test("biblioteca MCP busca, pagina y lee definiciones locales sin modificar planes", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const catalog = JSON.parse(await readFile(new URL("../src/data/exercises.json", import.meta.url), "utf8"));
  const first = await call(client, "search_exercises", {});
  assert.equal(first.isError, false);
  assert.equal(first.total, catalog.length);
  assert.equal(first.exercises.length, 25);
  assert.equal(first.pages, Math.ceil(catalog.length / 25));
  assert.equal(first.filterOptions.category.length, 10);
  assert.equal(first.filterOptions.equipment.length, 28);
  assert.ok(first.attribution.licenseText.includes("MIT"));
  assert.match(first.attribution.media.license, /separate license/);
  assert.equal(first.exercises[0].name, catalog[0].name);
  assert.equal(first.exercises[0].description, catalog[0].description);
  assert.equal(first.exercises[0].gif_path, undefined);
  assert.deepEqual(first.exercises[0].media, { animationUrl: exerciseGifUrl(catalog[0]) });
  assert.ok(first.exercises.every((exercise) => !exercise.media || animationUrlPattern.test(exercise.media.animationUrl)));
  assert.doesNotMatch(JSON.stringify(first.exercises), /gif_path|data:image|https?:/);
  const second = await call(client, "search_exercises", { page: 2 });
  assert.equal(new Set([...first.exercises, ...second.exercises].map((exercise) => exercise.id)).size, 50);
  const filters = { category: "upper legs", equipment: "dumbbell", target: "glutes" };
  const filtered = await call(client, "search_exercises", filters);
  const expected = catalog.filter((exercise) => Object.entries(filters).every(([field, value]) => exercise[field] === value));
  assert.equal(filtered.total, expected.length);
  assert.ok(filtered.total > 0);
  assert.deepEqual(filtered.exercises.map((exercise) => exercise.id), expected.slice(0, 25).map((exercise) => exercise.id));
  const spanish = await call(client, "search_exercises", { query: "GL\u00daTEOS mancuerna", ...filters });
  assert.equal(spanish.total, expected.length);
  const details = await call(client, "get_exercise", { id: catalog[0].id });
  assert.equal(details.exercise.id, "0001");
  assert.deepEqual(details.exercise, first.exercises[0]);
  const cardio = await call(client, "search_exercises", { category: "cardio" });
  assert.ok(cardio.exercises.every((exercise) => exercise.type === "cardio"));
  assert.equal((await call(client, "get_exercise", { id: "does-not-exist" })).code, "NOT_FOUND");
  for (const args of [{ category: "invalid" }, { equipment: "invalid" }, { target: "invalid" }, { page: 0 }, { query: "x".repeat(201) }]) {
    assert.equal((await call(client, "search_exercises", args)).isError, true);
  }
  const empty = await call(client, "search_exercises", { query: "no-such-exercise-xyz" });
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.exercises, []);
  assert.deepEqual((await call(client, "search_exercises", { page: first.pages + 1 })).exercises, []);
  assert.equal(docs.length, 0);
});

test("biblioteca permite copiar una definicion a un plan sin alterar el catalogo", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const definition = await call(client, "get_exercise", { id: "0001" });
  const exercise = definition.exercise;
  const candidate = plan();
  candidate.sessions[0].exercises.push({ id: 4, name: exercise.name, description: exercise.description,
    type: exercise.type, media: exercise.media, plan: [{ week: 1, sets: "3" }, { week: 2, sets: "4" }],
  });
  const created = await create(client, candidate);
  assert.equal(created.isError, false);
  assert.equal(docs[0].prescribedPlan.sessions[0].exercises[2].id, 4);
  assert.equal(docs[0].prescribedPlan.sessions[0].exercises[2].name, exercise.name);
  assert.deepEqual(docs[0].prescribedPlan.sessions[0].exercises[2].media, exercise.media);
  assert.deepEqual(await call(client, "get_exercise", { id: "0001" }), definition);
});

test("listado global filtra antes de paginar y revela solo el enlace estudiante autorizado", async (t) => {
  const { connect, docs, collection } = await setup(t);
  const client = await connect();
  for (let index = 0; index < 30; index++) {
    docs.push({
      _id: `plan-${String(index).padStart(3, "0")}`, prescribedPlan: {
        name: index === 0 ? "Fuerza [A].*" : "Fuerza", student: "Juan Perez", studentProfile: { medicalNotes: "private-medical" },
      }, prescriberToken: `secret-p-${index}`, studentToken: `student-${String(index).padStart(4, "0")}`,
      execution: { private: true }, sessionDates: { private: true },
      createdAt: new Date("2026-01-01"), updatedAt: new Date("2026-12-01"),
    });
  }
  docs.push({ _id: "other", prescribedPlan: { name: "Fuerza", student: "Ana" }, updatedAt: new Date("2026-12-02") });
  const before = structuredClone(docs);
  const first = await call(client, "list_plans", { student: "  jUAN pEREZ  " });
  assert.equal(first.isError, false);
  assert.equal(first.total, 30);
  assert.equal(first.pages, 2);
  assert.equal(first.page, 1);
  assert.equal(first.plans.length, 25);
  assert.equal(first.plans[0].id, "plan-029");
  assert.deepEqual(Object.keys(first.plans[0]).sort(), ["createdAt", "id", "name", "student", "studentUrl", "updatedAt"]);
  assert.deepEqual(Object.keys(collection.lastListQuery.projection).sort(), ["_id", "createdAt", "prescribedPlan.name", "prescribedPlan.student", "studentToken", "updatedAt"]);
  assert.doesNotMatch(JSON.stringify(first), /private-medical|Token|prescriberUrl|secret-p-|execution|sessionDates/);
  assert.equal(first.plans[0].studentUrl, `${origin}/s/student-0029`);
  const read = await call(client, "get_plan", { prescriber: first.plans[0].studentUrl });
  assert.equal(read.isError, false);
  assert.equal(read.role, "student");
  assert.equal(read.id, first.plans[0].id);
  assert.equal(read.prescriberUrl, undefined);
  assert.equal((await preview(client, first.plans[0].studentUrl, plan())).code, "INVALID_LINK");
  const second = await call(client, "list_plans", { student: "juan", page: 2 });
  assert.equal(second.plans.length, 5);
  assert.equal(second.total, 30);
  assert.equal(second.plans[4].id, "plan-000");
  assert.equal(new Set([...first.plans, ...second.plans].map((doc) => doc.id)).size, 30);
  const literal = await call(client, "list_plans", { student: "perez", name: "[A].*" });
  assert.equal(literal.total, 1);
  assert.equal(literal.plans[0].id, "plan-000");
  assert.equal((await call(client, "list_plans", { name: ".*" })).total, 1);
  assert.equal((await call(client, "list_plans", { student: "Ana", name: "[A]" })).total, 0);
  const all = await call(client, "list_plans", {});
  assert.equal(all.total, 31);
  assert.equal(all.plans[0].id, "other");
  assert.equal(all.plans[0].studentUrl, null);
  const beyond = await call(client, "list_plans", { student: "Juan", page: 3 });
  assert.deepEqual(beyond.plans, []);
  assert.equal(beyond.total, 30);
  assert.equal((await call(client, "get_plan", { prescriber: first.plans[0].id })).isError, true);
  assert.equal((await preview(client, first.plans[0].id, plan())).isError, true);
  assert.deepEqual(docs, before);
});

test("busqueda tolera acentos, dieresis y ene con tilde en ambas direcciones sin cambiar nombres", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const names = ["Juan Perez Munoz", "Juan P\u00e9rez Mu\u00f1oz", "JUAN PE\u0301REZ MUN\u0303OZ"];
  for (let index = 0; index < 28; index++) docs.push({
    _id: String(index).padStart(3, "0"), prescribedPlan: {
      name: index % 2 ? "Rehabilitaci\u00f3n [A].*" : "Rehabilitacion [A].*",
      student: names[index % names.length],
    }, updatedAt: new Date("2026-12-01"),
  });
  docs.push({ _id: "other", prescribedPlan: { name: "Cardio", student: "Ana" } });
  const before = structuredClone(docs);
  for (const student of ["perez", "P\u00c9REZ", "pe\u0301rez", "munoz", "Mu\u00f1oz", "MUN\u0303OZ", "erez"]) {
    const result = await call(client, "list_plans", { student, name: "rehabilitacion [a].*" });
    assert.equal(result.total, 28, student);
    assert.equal(result.pages, 2);
    assert.equal(result.plans.length, 25);
    const second = await call(client, "list_plans", { student, name: "rehabilitaci\u00f3n [a].*", page: 2 });
    assert.equal(second.total, 28);
    assert.equal(second.plans.length, 3);
  }
  docs.push({ _id: "vowels", prescribedPlan: { name: "\u00c1\u00c9\u00cd\u00d3\u00da \u00dc", student: "Test" } });
  assert.equal((await call(client, "list_plans", { name: "aeiou u" })).total, 1);
  docs.push({ _id: "plain", prescribedPlan: { name: "aeiou u", student: "Test" } });
  assert.equal((await call(client, "list_plans", { name: "\u00e1\u00e9\u00ed\u00f3\u00fa \u00fc" })).total, 2);
  assert.equal((await call(client, "list_plans", { student: "\u0301" })).code, "INVALID_INPUT");
  assert.equal((await call(client, "list_plans", { name: "[b].*" })).total, 0);
  assert.deepEqual(docs.slice(0, before.length), before);
});

test("listado valida filtros, pagina y permisos; errores no filtran secretos", async (t) => {
  const { connect, request, collection } = await setup(t);
  const client = await connect();
  for (const args of [{ page: 0 }, { page: 1.5 }, { page: Number.MAX_SAFE_INTEGER }, { page: "1" },
    { student: { $ne: "" } }, { student: "x".repeat(201) }, { name: [] }, { prescriber: "unexpected" }]) {
    assert.equal((await call(client, "list_plans", args)).isError, true);
  }
  const empty = await call(client, "list_plans", {});
  assert.deepEqual(empty.plans, []);
  assert.equal(empty.total, 0);
  assert.equal(empty.pages, 0);
  const denied = await request({ method: "POST", headers: { "x-api-key": "", "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_plans", arguments: {} } }),
  });
  assert.equal(denied.status, 401);
  collection.countDocuments = async () => { throw new Error("mongodb://secret-password@host"); };
  const failed = await call(client, "list_plans", {});
  assert.equal(failed.code, "INTERNAL_ERROR");
  assert.doesNotMatch(JSON.stringify(failed), /secret-password|mongodb/);
  const unavailable = await setup(t, { getPlans: () => null });
  assert.equal((await call(await unavailable.connect(), "list_plans", {})).code, "UNAVAILABLE");
});

test("MCP deshabilitado sin clave y configuracion invalida falla cerrada", async (t) => {
  const { request } = await setup(t, { apiKey: "" });
  const response = await request();
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  for (const publicOrigin of [undefined, "http://external.example", `${origin}/ruta`, `${origin}?key=x`, "https://user:pass@example.com"]) {
    assert.throws(() => createMcpRouter({ getPlans: () => null, apiKey: key, publicOrigin }));
  }
  assert.throws(() => createMcpRouter({ apiKey: "corta", publicOrigin: origin }));
});

test("MCP exige cabecera por peticion, Host y Origin seguros y limita metodos/cuerpos", async (t) => {
  const { request, connect } = await setup(t);
  for (const supplied of ["", "incorrecta"]) {
    const response = await request({ method: "POST", headers: { "x-api-key": supplied } });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  }
  for (const headers of [{ host: "evil.example" }, { origin: "https://evil.example" }, { origin: "null" }]) {
    assert.equal((await request({ headers })).status, 403);
  }
  for (const method of ["GET", "DELETE", "PUT"]) assert.equal((await request({ method })).status, 405);
  assert.equal((await request({ headers: { origin }, method: "GET" })).status, 405);
  assert.equal((await request({ method: "POST", headers: { "content-type": "application/json" }, body: "{" })).status, 400);
  const invalidEnvelope = await request({ method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "1.0", id: 7, method: "tools/call", params: { name: "create_plan", arguments: {} } }),
  });
  const protocolError = await invalidEnvelope.json();
  assert.ok(protocolError.error);
  assert.equal(protocolError.result, undefined);
  assert.equal((await request({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ x: "x".repeat(2100000) }) })).status, 413);
  const client = await connect();
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ["create_plan", "get_exercise", "get_plan", "get_plan_requirements", "list_plans", "preview_plan_update", "review_plan_completeness", "search_exercises", "update_plan"]);
  for (const name of ["search_exercises", "get_exercise"]) {
    assert.equal(tools.find((tool) => tool.name === name).annotations.readOnlyHint, true);
  }
  assert.equal(tools.find((tool) => tool.name === "list_plans").annotations.readOnlyHint, true);
  const listing = tools.find((tool) => tool.name === "list_plans");
  for (const guidance of ["substrings literales continuos", "sin distinguir mayusculas ni acentos", "Juan Alberto Perez", "pedir confirmacion", "mismos filtros"]) {
    assert.ok(listing.description.includes(guidance), guidance);
  }
  assert.match(listing.inputSchema.properties.student.description, /Substring literal continuo/);
  assert.equal(tools.find((tool) => tool.name === "get_plan").annotations.readOnlyHint, true);
  assert.equal(tools.find((tool) => tool.name === "update_plan").annotations.destructiveHint, true);
  assert.equal((await request()).status, 405);
});

test("MCP limita solicitudes y sanea errores de base de datos", async (t) => {
  await t.test("limite", async (t) => {
    const { request } = await setup(t, { requestLimit: 1 });
    assert.equal((await request()).status, 405);
    assert.equal((await request()).status, 429);
  });
  await t.test("error interno", async (t) => {
    const { connect, collection } = await setup(t);
    collection.insertOne = () => { throw new Error("mongodb://secret-password@host"); };
    const result = await create(await connect());
    assert.equal(result.code, "INTERNAL_ERROR");
    assert.doesNotMatch(JSON.stringify(result), /secret-password|mongodb/);
  });
});

test("crear/consultar conserva esquema publico y restringe acceso a enlaces validos", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const example = JSON.parse(await readFile(new URL("../example.json", import.meta.url), "utf8"));
  const created = await create(client, example);
  assert.equal(created.isError, false);
  assert.match(created.prescriberUrl, /^https:\/\/planner.example.com\/p\/[\w-]{12}$/);
  assert.equal(docs[0].prescribedPlan.version, 2);
  assert.equal(Object.hasOwn(docs[0], "revision"), false);
  const got = await call(client, "get_plan", { prescriber: created.prescriberUrl });
  assert.equal(got.prescribedPlan.name, example.name);
  assert.equal(got.revision, created.revision);
  assert.equal(got.execution, undefined);
  assert.equal(got.role, "prescriber");
  for (const prescriber of [created.id, created.prescriberUrl.replace("planner.example.com", "evil.example"), `${created.prescriberUrl}?key=secret`]) {
    assert.equal((await call(client, "get_plan", { prescriber })).isError, true);
  }
  const second = await create(client);
  assert.notEqual(second.prescriberUrl, created.prescriberUrl);
  assert.equal((await call(client, "get_plan", { prescriber: second.prescriberUrl })).id, second.id);
});

test("enlace estudiante permite leer sin filtrar credenciales ni conceder edicion", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const created = await create(client);
  docs[0].execution = { "1:1:2": { sets: "5" } };
  docs[0].sessionDates = { "1:1": "2026-12-01" };
  const before = structuredClone(docs[0]);
  const approval = await preview(client, created.prescriberUrl, plan());
  for (const prescriber of [created.studentUrl, docs[0].studentToken]) {
    const got = await call(client, "get_plan", { prescriber });
    assert.equal(got.isError, false);
    assert.equal(got.role, "student");
    assert.equal(got.id, created.id);
    assert.deepEqual(got.prescribedPlan, docs[0].prescribedPlan);
    assert.equal(got.prescriberUrl, undefined);
    assert.equal(got.execution, undefined);
    assert.equal(got.sessionDates, undefined);
    assert.doesNotMatch(JSON.stringify(got), new RegExp(docs[0].prescriberToken));
    const withExecution = await call(client, "get_plan", { prescriber, includeExecution: true });
    assert.deepEqual(withExecution.execution, docs[0].execution);
    assert.deepEqual(withExecution.sessionDates, docs[0].sessionDates);
    assert.equal((await preview(client, prescriber, plan())).code, "INVALID_LINK");
    assert.equal((await call(client, "update_plan", {
      prescriber, plan: plan(), approvalToken: approval.approvalToken,
    })).code, "INVALID_LINK");
  }
  for (const prescriber of [
    created.studentUrl.replace("planner.example.com", "evil.example"),
    created.studentUrl.replace("/s/", "/p/"),
    created.prescriberUrl.replace("/p/", "/s/"),
    `${created.studentUrl}?key=secret`, `${created.studentUrl}#fragment`,
    `${origin}/s/unknownToken`,
  ]) assert.equal((await call(client, "get_plan", { prescriber })).code, "INVALID_LINK");
  assert.deepEqual(docs[0], before);
});

test("copia ejercicios desde enlace estudiante a un destino autorizado sin modificar el origen", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const sourcePlan = plan();
  sourcePlan.sessions[0].exercises[0].name = "Ejercicio del origen";
  const source = await create(client, sourcePlan);
  const target = await create(client);
  const sourceBefore = structuredClone(docs[0]);
  const read = await call(client, "get_plan", { prescriber: source.studentUrl });
  const candidate = structuredClone(docs[1].prescribedPlan);
  candidate.sessions[0].exercises = read.prescribedPlan.sessions[0].exercises;
  const approval = await preview(client, target.prescriberUrl, candidate);
  const result = await call(client, "update_plan", {
    prescriber: target.prescriberUrl, plan: candidate, approvalToken: approval.approvalToken,
  });
  assert.equal(result.isError, false);
  assert.equal(docs[1].prescribedPlan.sessions[0].exercises[0].name, "Ejercicio del origen");
  assert.deepEqual(docs[0], sourceBefore);
});

test("validacion rechaza estructuras, fechas, duplicados y semanas inconsistentes", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const mutations = [
    (p) => { p.unknown = "secret-marker"; },
    (p) => { p.startDate = "2026-02-30"; },
    (p) => { p.name = "x".repeat(257); },
    (p) => { p.student = {}; },
    (p) => { p.sessions.push(structuredClone(p.sessions[0])); },
    (p) => { p.sessions[0].exercises[1].id = 2; },
    (p) => { p.sessions[0].exercises[0].plan[1].week = 1; },
    (p) => { p.sessions[0].exercises[0].plan.pop(); },
    (p) => { p.sessions[0].id = -1; },
    (p) => { p.sessions[0].exercises = []; },
    (p) => { p.sessions[0].exercises[0].plan = Array.from({ length: 53 }, (_, index) => ({ week: index + 1 })); },
  ];
  for (const mutate of mutations) {
    const value = plan(); mutate(value);
    const result = await create(client, value);
    assert.equal(result.isError, true, JSON.stringify(value));
    assert.doesNotMatch(JSON.stringify(result), /secret-marker/);
  }
  assert.equal(docs.length, 0);
});

test("preview no escribe, reordenar preserva IDs/dosis/ejecuciones y aprobacion no se reutiliza", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const created = await create(client);
  docs[0].execution = { "1:1:2": { sets: "5" } };
  docs[0].sessionDates = { "1:1": "2026-12-01" };
  const value = plan(); value.sessions[0].exercises.reverse();
  const before = structuredClone(docs[0]);
  const approval = await preview(client, created.prescriberUrl, value);
  assert.deepEqual(docs[0], before);
  assert.equal(approval.impact.requiresDataLossConfirmation, false);
  const args = { prescriber: created.prescriberUrl, plan: value, approvalToken: approval.approvalToken };
  const result = await call(client, "update_plan", args);
  assert.equal(result.isError, false);
  assert.deepEqual(docs[0].execution, before.execution);
  assert.deepEqual(docs[0].sessionDates, before.sessionDates);
  assert.deepEqual(docs[0].prescribedPlan.sessions[0].exercises.map((e) => e.id), [3, 2]);
  assert.equal(docs[0].prescribedPlan.sessions[0].exercises[1].plan[1].sets, "4");
  assert.equal((await call(client, "update_plan", args)).code, "CONFLICT");
});

test("borrado de semanas requiere confirmacion y elimina solo registros afectados", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const created = await create(client);
  docs[0].execution = { "1:1:2": { reps: "10" }, "2:1:2": { sets: "5" } };
  docs[0].sessionDates = { "1:1": "2026-12-01", "2:1": "2026-12-02" };
  const value = plan(); value.sessions[0].exercises.forEach((e) => e.plan.pop());
  const approval = await preview(client, created.prescriberUrl, value);
  assert.deepEqual(approval.impact.removedExecutionKeys, ["2:1:2"]);
  assert.deepEqual(approval.impact.removedSessionDateKeys, ["2:1"]);
  const args = { prescriber: created.prescriberUrl, plan: value, approvalToken: approval.approvalToken };
  assert.equal((await call(client, "update_plan", args)).code, "CONFIRMATION_REQUIRED");
  assert.equal((await call(client, "update_plan", { ...args, confirmDataLoss: true })).isError, false);
  assert.deepEqual(docs[0].execution, { "1:1:2": { reps: "10" } });
  assert.deepEqual(docs[0].sessionDates, { "1:1": "2026-12-01" });
});

test("aprobacion ligada al candidato, plan, firma, caducidad y estado del estudiante", async (t) => {
  const { connect, docs, advance } = await setup(t);
  const client = await connect();
  const first = await create(client);
  const second = await create(client);
  const value = plan(); value.name = "Edicion";
  const approval = await preview(client, first.prescriberUrl, value);
  const args = { prescriber: first.prescriberUrl, plan: value, approvalToken: approval.approvalToken };
  assert.equal((await call(client, "update_plan", { ...args, plan: { ...value, name: "Otro" } })).code, "INVALID_APPROVAL");
  assert.equal((await call(client, "update_plan", { ...args, prescriber: second.prescriberUrl })).code, "INVALID_APPROVAL");
  assert.equal((await call(client, "update_plan", { ...args, approvalToken: approval.approvalToken + "x" })).code, "INVALID_APPROVAL");
  docs[0].execution["1:1:2"] = { sets: "8" };
  assert.equal((await call(client, "update_plan", args)).code, "CONFLICT");
  const fresh = await preview(client, first.prescriberUrl, value);
  advance(600001);
  assert.equal((await call(client, "update_plan", { ...args, approvalToken: fresh.approvalToken })).code, "INVALID_APPROVAL");
});

test("compare-and-swap detecta carrera sin cambiar timestamp y admite campos legados ausentes", async (t) => {
  const { connect, docs, collection } = await setup(t);
  const client = await connect();
  const created = await create(client);
  delete docs[0].execution; delete docs[0].sessionDates; delete docs[0].updatedAt;
  const value = plan(); value.name = "Cambio";
  const approval = await preview(client, created.prescriberUrl, value);
  const args = { prescriber: created.prescriberUrl, plan: value, approvalToken: approval.approvalToken };
  assert.equal((await call(client, "update_plan", args)).isError, false);
  const next = await preview(client, created.prescriberUrl, plan());
  const timestamp = docs[0].updatedAt;
  collection.beforeUpdate = () => { docs[0].execution["1:1:2"] = { sets: "9" }; };
  assert.equal((await call(client, "update_plan", { ...args, plan: plan(), approvalToken: next.approvalToken })).code, "CONFLICT");
  assert.deepEqual(docs[0].updatedAt, timestamp);
  assert.equal(docs[0].execution["1:1:2"].sets, "9");
  assert.equal(docs[0].prescribedPlan.name, "Cambio");
});

test("preview exige revision de lectura y rechaza candidatos basados en un origen antiguo sin firmar ni escribir", async (t) => {
  const { connect, docs } = await setup(t);
  const client = await connect();
  const created = await create(client);
  const read = await call(client, "get_plan", { prescriber: created.prescriberUrl });
  const candidate = structuredClone(read.prescribedPlan);
  candidate.name = "Candidato basado en lectura antigua";
  assert.equal((await preview(client, created.prescriberUrl, candidate, prescriptionRevision(read.prescribedPlan))).code, "CONFLICT");
  for (const expectedRevision of [undefined, "", "abc", "g".repeat(64), 123]) {
    const result = await call(client, "preview_plan_update", {
      prescriber: created.prescriberUrl, plan: candidate,
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
    });
    assert.equal(result.code, "INVALID_INPUT");
    assert.equal(result.approvalToken, undefined);
  }
  docs[0].prescribedPlan.generalNotes = "Cambio concurrente web";
  const before = structuredClone(docs[0]);
  const conflict = await preview(client, created.prescriberUrl, candidate, read.revision);
  assert.equal(conflict.code, "CONFLICT");
  assert.equal(conflict.approvalToken, undefined);
  assert.deepEqual(docs[0], before);
  const fresh = await call(client, "get_plan", { prescriber: created.prescriberUrl });
  const reconciled = { ...fresh.prescribedPlan, name: candidate.name };
  assert.equal((await preview(client, created.prescriberUrl, reconciled, fresh.revision)).isError, false);
  docs[0].execution["1:1:2"] = { sets: "7" };
  const executionBefore = structuredClone(docs[0]);
  assert.equal((await preview(client, created.prescriberUrl, reconciled, fresh.revision)).code, "CONFLICT");
  assert.deepEqual(docs[0], executionBefore);
});

test("rotar clave invalida aprobaciones y base de datos ausente no escribe", async (t) => {
  const first = await setup(t);
  const client = await first.connect();
  const created = await create(client);
  const approval = await preview(client, created.prescriberUrl, plan());
  const rotated = await setup(t, { apiKey: "another-test-secret-key-123456789012345", getPlans: () => first.collection });
  // The test connection helper uses the old key, as would a revoked connector.
  await assert.rejects(rotated.connect(), (error) => error.code === 401);
  const rotatedClient = await rotated.connect("another-test-secret-key-123456789012345");
  assert.equal((await call(rotatedClient, "update_plan", {
    prescriber: created.prescriberUrl, plan: plan(), approvalToken: approval.approvalToken,
  })).code, "INVALID_APPROVAL");
  const unavailable = await setup(t, { getPlans: () => null });
  const result = await create(await unavailable.connect());
  assert.equal(result.code, "UNAVAILABLE");
});

test("HTTP MCP publica media opcional estricta y no vacia en todos los esquemas JSON", async (t) => {
  const { connect } = await setup(t);
  const client = await connect();
  const tools = (await client.listTools()).tools;
  const requirements = await call(client, "get_plan_requirements", {});
  const schemas = [requirements.planSchema, ...["create_plan", "review_plan_completeness", "preview_plan_update", "update_plan"]
    .map((name) => tools.find((tool) => tool.name === name).inputSchema.properties.plan)];
  for (const schema of schemas) {
    const exercise = schema.properties.sessions.items.properties.exercises.items;
    assert.equal(exercise.additionalProperties, false);
    assert.ok(!exercise.required.includes("media"));
    const media = exercise.properties.media;
    assert.equal(media.anyOf.length, 2);
    assert.deepEqual(media.anyOf.map((branch) => branch.required), [["animationUrl"], ["imageUrl"]]);
    for (const branch of media.anyOf) {
      assert.equal(branch.type, "object");
      assert.equal(branch.additionalProperties, false);
      for (const [field, pattern] of [["animationUrl", animationUrlPattern], ["imageUrl", imageUrlPattern]]) {
        assert.equal(branch.properties[field].type, "string");
        assert.equal(branch.properties[field].maxLength, 512);
        assert.equal(branch.properties[field].pattern, pattern.source);
      }
    }
    assert.equal(exercise.properties.plan.items.additionalProperties, false);
    assert.equal(exercise.properties.plan.items.properties.media, undefined);
  }
  for (const text of [requirements.exerciseRequirements.media, tools.find((tool) => tool.name === "get_exercise").description,
    tools.find((tool) => tool.name === "search_exercises").description]) {
    for (const fragment of ["nunca inferirla del ID", "raiz del origen publico", "conservar imageUrl", "expectedRevision", "licencia separada", "prescripcion completa"]) {
      assert.ok(text.includes(fragment), fragment);
    }
  }
});

test("HTTP MCP rechaza medios invalidos en crear/revisar/preview/update sin escribir y sigue operativo", async (t) => {
  const { connect, docs } = await setup(t, { requestLimit: 1000 });
  const client = await connect();
  const created = await create(client);
  const approval = await preview(client, created.prescriberUrl, plan());
  const animationUrl = "/exercise-media/videos/missing_123.gif";
  const imageUrl = "/exercise-media/images/missing_123.webp";
  const invalid = [null, {}, [], "", { animationUrl: "" }, { imageUrl: "" }, { animationUrl: 1 }, { imageUrl: null },
    { animationUrl, gif_path: "videos/a.gif" }, { imageUrl, extra: true }, { gifUrl: animationUrl }];
  for (const value of ["https://evil.example/a.gif", "//evil.example/a.gif", "/exercise-media/videos/../a.gif",
    "/exercise-media/videos/%61.gif", `${animationUrl}?x`, `${animationUrl}#x`, "data:image/gif;base64,AAAA",
    "/exercise-media/videos/a.mp4", "/exercise-media/videos/a.webm", "/exercise-media/videos/a.png",
    `/exercise-media/videos/${"a".repeat(490)}.gif`]) invalid.push({ animationUrl: value });
  for (const value of [animationUrl, "/exercise-media/images/a.svg", "/exercise-media/images/a.gif",
    "/exercise-media/images/../a.png", "/exercise-media/images/%61.png", "https://evil.example/a.png", "//evil.example/a.png",
    `${imageUrl}?x`, `${imageUrl}#x`, "data:image/png;base64,AAAA", `/exercise-media/images/${"a".repeat(490)}.png`]) invalid.push({ imageUrl: value });
  const before = structuredClone(docs);
  const candidates = invalid.map((media) => {
    const value = plan(); value.sessions[0].exercises[0].media = media; return value;
  });
  const weekly = plan(); weekly.sessions[0].exercises[0].plan[0].media = { animationUrl };
  candidates.push(weekly);
  for (const value of candidates) for (const name of ["create_plan", "review_plan_completeness", "preview_plan_update", "update_plan"]) {
    const result = await call(client, name, { plan: value, ...(name === "preview_plan_update" ? {
      prescriber: created.prescriberUrl, expectedRevision: approval.revision,
    } : name === "update_plan" ? { prescriber: created.prescriberUrl, approvalToken: approval.approvalToken } : {}) });
    assert.equal(result.code, "INVALID_INPUT", `${name}: ${JSON.stringify(value)}`);
    assert.equal(result.approvalToken, undefined);
    assert.deepEqual(docs, before);
  }
  for (const media of [{ animationUrl }, ...["png", "jpg", "jpeg", "webp"].map((ext) => ({ imageUrl: `/exercise-media/images/missing.${ext}` })), { animationUrl, imageUrl }]) {
    const value = plan(); value.sessions[0].exercises[0].media = media;
    const saved = await create(client, value);
    assert.equal(saved.isError, false);
    const read = await call(client, "get_plan", { prescriber: saved.studentUrl });
    assert.deepEqual(read.prescribedPlan.sessions[0].exercises[0].media, media);
    assert.equal(read.prescriberUrl, undefined);
  }
  assert.equal(Object.hasOwn(docs[0].prescribedPlan.sessions[0].exercises[0], "media"), false);
});

test("roundtrip REST y HTTP MCP conserva ambos medios, dosis, permisos y registros", async (t) => {
  const { connect, docs, rest } = await setup(t);
  const client = await connect();
  const media = { animationUrl: "/exercise-media/videos/not-installed.gif", imageUrl: "/exercise-media/images/not-installed.jpeg" };
  const value = plan(); value.sessions[0].exercises[0].media = media;
  const created = await rest("/api/plans", { method: "POST", body: value });
  assert.equal(created.status, 201);
  const prescriber = `${origin}/p/${created.body.prescriberToken}`;
  docs[0].execution = { "1:1:2": { sets: "7", studentComment: "Hecho" } };
  docs[0].sessionDates = { "1:1": "2026-12-02" };
  const records = structuredClone({ execution: docs[0].execution, sessionDates: docs[0].sessionDates });
  const student = await call(client, "get_plan", { prescriber: `${origin}/s/${created.body.studentToken}` });
  assert.deepEqual(student.prescribedPlan.sessions[0].exercises[0].media, media);
  assert.equal(student.prescriberUrl, undefined);
  assert.equal((await preview(client, `${origin}/s/${created.body.studentToken}`, student.prescribedPlan)).code, "INVALID_LINK");
  const read = await call(client, "get_plan", { prescriber });
  read.prescribedPlan.sessions[0].exercises[0].plan[0].sets = "6";
  const approval = await preview(client, prescriber, read.prescribedPlan, read.revision);
  assert.equal(approval.isError, false);
  assert.equal(approval.impact.requiresDataLossConfirmation, false);
  assert.equal((await call(client, "update_plan", { prescriber, plan: read.prescribedPlan, approvalToken: approval.approvalToken })).isError, false);
  const restRead = await rest(`/api/prescriber/plans/${created.body.prescriberToken}`);
  assert.deepEqual(restRead.body.prescribedPlan, docs[0].prescribedPlan);
  assert.deepEqual(restRead.body.prescribedPlan.sessions[0].exercises[0].media, media);
  assert.equal(restRead.body.prescribedPlan.sessions[0].exercises[0].plan[0].sets, "6");
  assert.deepEqual(docs[0].execution, records.execution);
  assert.deepEqual(docs[0].sessionDates, records.sessionDates);

  const mcpCreated = await create(client, value);
  const token = new URL(mcpCreated.prescriberUrl).pathname.slice(3);
  const mcpRead = await rest(`/api/prescriber/plans/${token}`);
  const candidate = mcpRead.body.prescribedPlan;
  candidate.sessions[0].exercises[0].plan[1].reps = "12";
  const saved = await rest(`/api/plans/${mcpCreated.id}/prescription`, { method: "PUT", body: candidate,
    headers: { authorization: `Bearer ${token}`, "If-Match": mcpRead.body.prescriptionRevision } });
  assert.equal(saved.status, 200);
  const final = await call(client, "get_plan", { prescriber: mcpCreated.prescriberUrl });
  assert.deepEqual(final.prescribedPlan, candidate);
  assert.deepEqual(final.prescribedPlan.sessions[0].exercises[0].media, media);
  assert.equal(Object.hasOwn(final.prescribedPlan.sessions[0].exercises[1], "media"), false);
});

test("biblioteca asigna y quita solo animacion con firmas ligadas al medio y conflictos REST/MCP", async (t) => {
  const { connect, docs, rest, collection } = await setup(t);
  const client = await connect();
  const value = plan();
  value.sessions[0].exercises[0].media = { imageUrl: "/exercise-media/images/custom.png" };
  const created = await create(client, value);
  docs[0].execution = { "1:1:2": { reps: "8" } };
  docs[0].sessionDates = { "1:1": "2026-12-02" };
  const read = await call(client, "get_plan", { prescriber: created.prescriberUrl });
  const before = structuredClone(docs[0]);
  const search = await call(client, "search_exercises", {});
  const definition = await call(client, "get_exercise", { id: search.exercises[0].id });
  assert.deepEqual(definition.exercise.media, search.exercises[0].media);
  const candidate = structuredClone(read.prescribedPlan);
  candidate.sessions[0].exercises[0].media.animationUrl = definition.exercise.media.animationUrl;
  const approval = await preview(client, created.prescriberUrl, candidate, read.revision);
  assert.equal(approval.isError, false);
  assert.equal(approval.impact.requiresDataLossConfirmation, false);
  assert.deepEqual(approval.impact.sessionChanges[0].changedExerciseIds, [2]);
  assert.deepEqual(docs[0], before);
  for (const mutate of [
    (exercise) => { exercise.media.animationUrl = "/exercise-media/videos/other.gif"; },
    (exercise) => { delete exercise.media.animationUrl; },
    (exercise) => { delete exercise.media.imageUrl; },
    (exercise) => { delete exercise.media; },
  ]) {
    const tampered = structuredClone(candidate); mutate(tampered.sessions[0].exercises[0]);
    assert.equal((await call(client, "update_plan", { prescriber: created.prescriberUrl, plan: tampered, approvalToken: approval.approvalToken })).code, "INVALID_APPROVAL");
    assert.deepEqual(docs[0], before);
  }
  assert.equal((await call(client, "update_plan", { prescriber: created.prescriberUrl, plan: candidate, approvalToken: approval.approvalToken })).isError, false);
  const { media, ...unchanged } = docs[0].prescribedPlan.sessions[0].exercises[0];
  const { media: oldMedia, ...oldExercise } = before.prescribedPlan.sessions[0].exercises[0];
  assert.deepEqual(unchanged, oldExercise);
  assert.equal(media.imageUrl, oldMedia.imageUrl);
  const current = await call(client, "get_plan", { prescriber: created.prescriberUrl });
  const pending = await preview(client, created.prescriberUrl, current.prescribedPlan, current.revision);
  const token = new URL(created.prescriberUrl).pathname.slice(3);
  const restRead = await rest(`/api/prescriber/plans/${token}`);
  const imageOnly = restRead.body.prescribedPlan;
  delete imageOnly.sessions[0].exercises[0].media.animationUrl;
  const saved = await rest(`/api/plans/${created.id}/prescription`, { method: "PUT", body: imageOnly,
    headers: { authorization: `Bearer ${token}`, "If-Match": restRead.body.prescriptionRevision } });
  assert.equal(saved.status, 200);
  const afterRest = structuredClone(docs[0]);
  const stale = await preview(client, created.prescriberUrl, current.prescribedPlan, current.revision);
  assert.equal(stale.code, "CONFLICT");
  assert.equal(stale.approvalToken, undefined);
  assert.equal((await call(client, "update_plan", { prescriber: created.prescriberUrl, plan: current.prescribedPlan, approvalToken: pending.approvalToken })).code, "CONFLICT");
  assert.deepEqual(docs[0], afterRest);
  assert.deepEqual(docs[0].prescribedPlan.sessions[0].exercises[0].media, oldMedia);
  assert.deepEqual(docs[0].execution, before.execution);
  assert.deepEqual(docs[0].sessionDates, before.sessionDates);
  const fresh = await call(client, "get_plan", { prescriber: created.prescriberUrl });
  const next = await preview(client, created.prescriberUrl, fresh.prescribedPlan, fresh.revision);
  collection.beforeUpdate = () => { docs[0].prescribedPlan.sessions[0].exercises[0].media.imageUrl = "/exercise-media/images/concurrent.png"; };
  assert.equal((await call(client, "update_plan", { prescriber: created.prescriberUrl, plan: fresh.prescribedPlan, approvalToken: next.approvalToken })).code, "CONFLICT");
  assert.equal(docs[0].prescribedPlan.sessions[0].exercises[0].media.imageUrl, "/exercise-media/images/concurrent.png");
});
