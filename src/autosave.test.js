import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { rolldown } from "rolldown";
import * as exerciseLibrary from "./exercise-library.js";
import * as exerciseMedia from "./exercise-media.js";
import { jsPDF } from "jspdf";

const entry = fileURLToPath(new URL("./main.jsx", import.meta.url));
const bundle = await rolldown({
  input: entry,
  external: (id) => id !== entry,
  transform: { jsx: { runtime: "classic" } },
   plugins: [{ name: "test-app", transform: (code) => `${code}\nexport { App as TestApp, AppRouter, LibraryView, TopbarActions, ReorderHandle, StudentExerciseDescription, StudentSummaryView, ExerciseLibrary, ExerciseAnimation, ExerciseDemonstration, AdminView, normalizePlan, toSchemaPlan };` }],
});
const { output } = await bundle.generate({ format: "cjs" });
const compiled = output[0].code;
await bundle.close();

function editor(props = {}, api = {}, component = "TestApp") {
  const hooks = [];
  const timers = new Map();
  const intervals = new Map();
  const listeners = new Map();
  const requests = [];
  const urls = [];
  const downloads = [];
  const alerts = [];
  let cursor = 0;
  let pendingEffects = [];
  let tree;
  const react = {
    createElement: (type, attributes, ...children) => ({ type, props: { ...attributes, children } }),
    useState(initial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial;
      return [hooks[index], (value) => { hooks[index] = typeof value === "function" ? value(hooks[index]) : value; }];
    },
    useRef(initial) {
      const index = cursor++;
      return hooks[index] ||= { current: initial };
    },
    useEffect(effect, dependencies) {
      const index = cursor++;
      const previous = hooks[index];
      if (!previous || dependencies.some((value, i) => !Object.is(value, previous.dependencies[i]))) {
        pendingEffects.push(() => {
          previous?.cleanup?.();
          hooks[index] = { dependencies, cleanup: effect() };
        });
      }
    },
    useEffectEvent(callback) {
      const index = cursor++;
      if (!hooks[index]) hooks[index] = { callback, event: (...args) => hooks[index].callback(...args) };
      hooks[index].callback = callback;
      return hooks[index].event;
    },
  };
  const credentials = { id: "plan-1", prescriberToken: "coach", studentToken: "student" };
  const stored = new Map();
  const storage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) };
  const modules = {
    react,
    "react-dom/client": { createRoot: () => ({ render() {} }) },
     jspdf: { jsPDF: api.jsPDF }, qrcode: {}, "lucide-react": {}, "./styles.css": {},
     "./exercise-library.js": { ...exerciseLibrary, loadExerciseLibrary: api.loadExerciseLibrary || exerciseLibrary.loadExerciseLibrary },
     "./exercise-media.js": exerciseMedia,
    "./api": {
      getAdminSession: api.getAdminSession,
      loginAdmin: api.loginAdmin,
      logoutAdmin: api.logoutAdmin,
      getAdminPlans: api.getAdminPlans,
      deleteAdminPlan: api.deleteAdminPlan,
      getPrescriberPlan: async (token) => {
        if (api.getPrescriberPlan) return api.getPrescriberPlan(token);
        return { prescribedPlan: props.serverPlan, prescriptionRevision: props.initialRevision || "revision-1", execution: props.initialExecution || {} };
      },
      publishPlan: async (plan) => {
        requests.push({ method: "POST", plan });
        return api.publishPlan ? api.publishPlan(plan) : { ...credentials, prescriptionRevision: "revision-1" };
      },
      updatePrescription: async (id, token, plan, revision) => {
        requests.push({ method: "PUT", id, token, plan, revision });
        return api.updatePrescription ? api.updatePrescription(plan) : { prescriptionRevision: "revision-next" };
      },
      resetPrescriberExecution: async () => { requests.push({ method: "RESET" }); return api.resetPrescriberExecution?.(); },
    },
  };
  const context = vm.createContext({
    exports: {}, require: (name) => modules[name], structuredClone, URLSearchParams,
    Blob, URL: { createObjectURL: (blob) => { downloads.push(blob); return "blob:test"; }, revokeObjectURL() {} },
    FileReader: class { readAsText(file) { this.result = file.text; this.onload(); } },
    alert: (message) => alerts.push(message),
    localStorage: storage, sessionStorage: storage,
    document: { getElementById: () => ({}), elementFromPoint: () => api.dropTarget, visibilityState: "visible",
      activeElement: api.activeElement, createElement: () => ({ click() {} }),
      addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: (name) => listeners.delete(name),
    },
    window: {
      confirm: api.confirm || (() => false),
      location: { pathname: api.pathname || "/", origin: "https://example.com", search: "", assign: (url) => urls.push(url) },
      history: { replaceState: (...args) => urls.push(args[2]) },
      innerHeight: 900, scrollBy() {},
      setTimeout: (callback, delay) => { const id = Symbol(); timers.set(id, { callback, delay }); return id; },
      clearTimeout: (id) => timers.delete(id),
      setInterval: (callback, delay) => { const id = Symbol(); intervals.set(id, { callback, delay }); return id; },
      clearInterval: (id) => intervals.delete(id),
      addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: (name) => listeners.delete(name),
    },
  });
  vm.runInContext(compiled, context);
  const render = () => {
    cursor = 0;
    pendingEffects = [];
    tree = context.exports[component](props);
    if (api.mountRefs) api.mountRefs(tree);
    pendingEffects.forEach((effect) => effect());
  };
  const find = (predicate, node = tree) => {
    if (!node || typeof node !== "object") return undefined;
    if (predicate(node)) return node;
    return (node.props?.children || []).flat(Infinity).filter(Boolean).map((child) => find(predicate, child)).find(Boolean);
  };
  render();
  return {
    requests, urls, timers, intervals, render, listeners, downloads, alerts, stored,
    unmount: () => hooks.forEach((hook) => hook?.cleanup?.()),
    componentType: (name) => context.exports[name],
    get document() { return context.document; },
    get plan() { return hooks[0]; },
    get pdfError() { return hooks[10].error; },
    find,
    move(kind, index, targetIndex) {
      find((node) => typeof node.type === "function" && node.props.kind === kind && node.props.index === index).props.onMove(index, targetIndex);
      render();
    },
    click(label) {
      const button = find((node) => node.type === "button" && node.props["aria-label"] === label);
      assert.ok(button, `Missing button: ${label}`);
      assert.equal(button.props.disabled, false);
      button.props.onClick();
      render();
    },
    change(name) {
      find((node) => node.type === "input" && node.props.id === "student-profile-input").props.onChange({ target: { value: name } });
      render();
    },
    async flush() {
      await new Promise((resolve) => setImmediate(resolve));
      render();
    },
    async save() {
      const scheduled = [...timers.values()];
      timers.clear();
      scheduled.forEach(({ callback }) => callback());
      await this.flush();
    },
    async retry() {
      find((node) => node.type === "button" && node.props.children.includes("Guardar")).props.onClick();
      await this.flush();
    },
    async poll() {
      for (const { callback } of intervals.values()) await callback();
      await this.flush();
    },
  };
}

test("admin requires a session before requesting plans and clears the password on failed login", async () => {
  const calls = [];
  const app = editor({}, {
    getAdminSession: async () => { throw Object.assign(new Error("No autorizado"), { status: 401 }); },
    getAdminPlans: async () => { calls.push("plans"); },
    loginAdmin: async (username, password) => { calls.push({ username, password }); throw new Error("Credenciales incorrectas"); },
  }, "AdminView");
  await app.flush();
  assert.deepEqual(calls, []);
  const header = app.find((node) => node.type === "header");
  assert.equal(header.props.className, "topbar student-topbar");
  assert.ok(app.find((node) => node.type === "a" && node.props.href === "/", header));
  for (const [id, value] of [["admin-username", "admin"], ["admin-password", "secret"]]) {
    app.find((node) => node.props?.id === id).props.onChange({ target: { value } });
    app.render();
  }
  await app.find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  app.render();
  assert.deepEqual(calls, [{ username: "admin", password: "secret" }]);
  assert.equal(app.find((node) => node.props?.id === "admin-password").props.value, "");
  assert.ok(app.find((node) => node.props?.role === "alert"));
});

test("admin lists paginated plans with safe links and removes them on logout", async () => {
  const pages = [];
  let loggedOut = false;
  const app = editor({}, {
    getAdminSession: async () => ({ ok: true }),
    getAdminPlans: async (page) => {
      pages.push(page);
      return { page, pages: 2, total: 26, plans: [{ id: "1", name: "Fuerza", student: "Ana", prescriberToken: "coach/token", studentToken: "student" }] };
    },
    logoutAdmin: async () => { loggedOut = true; },
  }, "AdminView");
  await app.flush();
  await app.flush();
  const link = app.find((node) => node.type === "a" && node.props.href === "/p/coach%2Ftoken");
  assert.equal(link.props.rel, "noreferrer");
  assert.ok(app.find((node) => node.type === "td" && node.props.children.includes("Ana")));
  app.find((node) => node.type === "button" && node.props.children.includes("Siguiente")).props.onClick();
  app.render();
  await app.flush();
  assert.deepEqual(pages, [1, 2]);
  await app.find((node) => node.type === "button" && node.props.children.includes("Cerrar sesión")).props.onClick();
  app.render();
  assert.equal(loggedOut, true);
  assert.equal(app.find((node) => node.type === "table"), undefined);
  assert.ok(app.find((node) => node.type === "form"));
});

test("admin successful login loads plans and empty results remain usable", async () => {
  let requested = false;
  const app = editor({}, {
    getAdminSession: async () => { throw Object.assign(new Error("No autorizado"), { status: 401 }); },
    loginAdmin: async () => ({ authenticated: true }),
    getAdminPlans: async () => { requested = true; return { page: 1, pages: 0, total: 0, plans: [] }; },
  }, "AdminView");
  await app.flush();
  await app.find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  app.render();
  await app.flush();
  assert.equal(requested, true);
  assert.ok(app.find((node) => node.type === "p" && node.props.children.includes("Todavía no hay planificaciones guardadas.")));
  assert.ok(app.find((node) => node.type === "button" && node.props.children.includes("Actualizar")));
});

test("admin returns to login if the session expires while paging", async () => {
  const app = editor({}, {
    getAdminSession: async () => ({ ok: true }),
    getAdminPlans: async () => { throw Object.assign(new Error("No autorizado"), { status: 401 }); },
  }, "AdminView");
  await app.flush();
  await app.flush();
  assert.ok(app.find((node) => node.type === "form"));
  assert.equal(app.find((node) => node.type === "table"), undefined);
  assert.ok(app.find((node) => node.props?.role === "alert"));
});

test("admin deletion requires confirmation and returns to previous page after removing its last plan", async () => {
  let confirmed = false;
  let removed = false;
  const pages = [];
  const app = editor({}, {
    getAdminSession: async () => ({}),
    confirm: (message) => { assert.match(message, /no se puede deshacer/); return confirmed; },
    deleteAdminPlan: async (id) => { assert.equal(id, "plan-1"); removed = true; },
    getAdminPlans: async (page) => {
      pages.push(page);
      return { page, total: removed ? 25 : 26, pages: removed ? 1 : 2,
        plans: removed && page === 2 ? [] : [{ id: "plan-1", name: "Fuerza" }] };
    },
  }, "AdminView");
  await app.flush();
  await app.flush();
  const remove = () => app.find((node) => node.props?.["aria-label"] === "Eliminar planificación Fuerza");
  await remove().props.onClick();
  assert.equal(removed, false);
  app.find((node) => node.type === "button" && node.props.children.includes("Siguiente")).props.onClick();
  app.render();
  await app.flush();
  confirmed = true;
  await remove().props.onClick();
  app.render();
  await app.flush();
  await app.flush();
  assert.equal(removed, true);
  assert.deepEqual(pages, [1, 2, 2, 1]);
});

test("admin deletion failure preserves the plan and shows the error", async () => {
  const app = editor({}, {
    getAdminSession: async () => ({}), confirm: () => true,
    getAdminPlans: async () => ({ page: 1, total: 1, pages: 1, plans: [{ id: "1", name: "Fuerza" }] }),
    deleteAdminPlan: async () => { throw new Error("No se pudo eliminar"); },
  }, "AdminView");
  await app.flush();
  await app.flush();
  await app.find((node) => node.props?.["aria-label"] === "Eliminar planificación Fuerza").props.onClick();
  app.render();
  assert.ok(app.find((node) => node.type === "table"));
  assert.ok(app.find((node) => node.props?.role === "alert" && node.props.children.includes("No se pudo eliminar")));
});

test("admin column filters reset pagination, combine and remain available for empty results", async () => {
  const calls = [];
  const app = editor({}, {
    getAdminSession: async () => ({}),
    getAdminPlans: async (page, filters) => {
      calls.push({ page, ...filters });
      return { page, total: filters.student ? 0 : 26, pages: filters.student ? 0 : 2, plans: filters.student ? [] : [{ id: "1", name: "Fuerza" }] };
    },
  }, "AdminView");
  await app.flush(); await app.flush();
  app.find((node) => node.type === "button" && node.props.children.includes("Siguiente")).props.onClick();
  app.render(); await app.flush();
  const input = (label) => app.find((node) => node.type === "input" && node.props["aria-label"] === label);
  assert.equal(input("Filtrar por creación"), undefined);
  assert.equal(input("Filtrar por última actualización"), undefined);
  assert.ok(app.find((node) => node.props?.["aria-label"] === "Ordenar por creación"));
  assert.ok(app.find((node) => node.props?.["aria-label"] === "Ordenar por última actualización"));
  input("Filtrar por estudiante").props.onChange({ target: { value: "Ana" } });
  app.render();
  assert.ok(input("Filtrar por estudiante"));
  await app.flush();
  assert.equal(calls.at(-1).page, 1);
  assert.equal(calls.at(-1).student, "Ana");
  assert.ok(app.find((node) => node.type === "p" && node.props.children.includes("No hay planificaciones que coincidan con los filtros.")));
  input("Filtrar por planificación").props.onChange({ target: { value: "Fuerza" } });
  app.render(); await app.flush();
  assert.equal(calls.at(-1).student, "Ana");
  assert.equal(calls.at(-1).name, "Fuerza");
  app.find((node) => node.type === "button" && node.props.children.includes("Limpiar filtros")).props.onClick();
  app.render(); await app.flush();
  assert.equal(input("Filtrar por estudiante").props.value, "");
  assert.equal(calls.at(-1).name, "");
});

test("admin date sorting toggles direction, resets page and preserves filters across pages", async () => {
  const calls = [];
  const app = editor({}, {
    getAdminSession: async () => ({}),
    getAdminPlans: async (page, filters, sorting) => {
      calls.push({ page, ...filters, ...sorting });
      return { page, total: 26, pages: 2, plans: [{ id: "1", name: "Fuerza" }] };
    },
  }, "AdminView");
  await app.flush(); await app.flush();
  const click = async (label) => {
    app.find((node) => node.props?.["aria-label"] === label).props.onClick();
    app.render(); await app.flush();
  };
  assert.equal(calls.at(-1).sortBy, "updatedAt");
  assert.equal(calls.at(-1).sortOrder, "desc");
  app.find((node) => node.props?.["aria-label"] === "Filtrar por estudiante").props.onChange({ target: { value: "Ana" } });
  app.render(); await app.flush();
  app.find((node) => node.type === "button" && node.props.children.includes("Siguiente")).props.onClick();
  app.render(); await app.flush();
  assert.equal(calls.at(-1).page, 2);
  await click("Ordenar por creación");
  assert.equal(calls.at(-1).page, 1);
  assert.equal(calls.at(-1).student, "Ana");
  assert.equal(calls.at(-1).sortBy, "createdAt");
  assert.equal(calls.at(-1).sortOrder, "desc");
  assert.ok(app.find((node) => node.type === "th" && node.props["aria-sort"] === "descending"));
  await click("Ordenar por creación");
  assert.equal(calls.at(-1).sortOrder, "asc");
  assert.ok(app.find((node) => node.type === "th" && node.props["aria-sort"] === "ascending"));
  app.find((node) => node.type === "button" && node.props.children.includes("Siguiente")).props.onClick();
  app.render(); await app.flush();
  assert.equal(calls.at(-1).sortBy, "createdAt");
  assert.equal(calls.at(-1).sortOrder, "asc");
  await click("Ordenar por última actualización");
  assert.equal(calls.at(-1).page, 1);
  assert.equal(calls.at(-1).sortBy, "updatedAt");
  assert.equal(calls.at(-1).sortOrder, "desc");
});

test("admin ignores stale results when typing a new column filter", async () => {
  let complete;
  const app = editor({}, {
    getAdminSession: async () => ({}),
    getAdminPlans: async (page, filters) => filters.student === "A" ? new Promise((resolve) => { complete = resolve; })
      : { page, total: 0, pages: 0, plans: [] },
  }, "AdminView");
  await app.flush(); await app.flush();
  const change = (value) => {
    app.find((node) => node.props?.["aria-label"] === "Filtrar por estudiante").props.onChange({ target: { value } });
    app.render();
  };
  change("A"); change("Ana"); await app.flush();
  complete({ page: 1, total: 1, pages: 1, plans: [{ id: "old", student: "Resultado obsoleto" }] });
  await app.flush();
  assert.equal(app.find((node) => node.type === "td" && node.props.children.includes("Resultado obsoleto")), undefined);
});

test("does not publish an untouched plan and debounces changes", async () => {
  const app = editor();
  assert.equal(app.timers.size, 0);
  app.change("Ana");
  app.change("Ana Maria");
  assert.equal(app.timers.size, 1);
  assert.equal([...app.timers.values()][0].delay, 800);
  await app.save();
  assert.equal(app.requests.length, 1);
  assert.equal(app.requests[0].plan.student, "Ana Maria");
  assert.deepEqual(app.urls, ["https://example.com/p/coach"]);
  assert.equal(app.timers.size, 0);
});

test("updates the published plan instead of creating another one", async () => {
  const app = editor();
  app.change("Ana");
  await app.save();
  app.change("Maria");
  await app.save();
  assert.deepEqual(app.requests.map(({ method }) => method), ["POST", "PUT"]);
  assert.equal(app.requests[1].token, "coach");
  assert.equal(app.requests[1].plan.student, "Maria");
});

test("preserves edits made while the first publication is in flight", async () => {
  let complete;
  const app = editor({}, { publishPlan: () => new Promise((resolve) => { complete = resolve; }) });
  app.change("Ana");
  await app.save();
  app.change("Maria");
  assert.equal(app.timers.size, 0);
  complete({ id: "plan-1", prescriberToken: "coach", studentToken: "student" });
  await app.flush();
  await app.save();
  assert.deepEqual(app.requests.map(({ method }) => method), ["POST", "PUT"]);
  assert.equal(app.requests[1].plan.student, "Maria");
});

test("a failed save does not loop and can be retried manually", async () => {
  let fail = true;
  const app = editor({}, { publishPlan: () => {
    if (fail) throw new Error("Sin conexion");
    return { id: "plan-1", prescriberToken: "coach", studentToken: "student" };
  } });
  app.change("Ana");
  await app.save();
  assert.equal(app.timers.size, 0);
  fail = false;
  await app.retry();
  assert.equal(app.requests.length, 2);
  assert.equal(app.urls.length, 1);
});

test("autosaving an existing plan preserves student execution", async () => {
  const original = editor();
  original.change("Ana");
  await original.save();
  const app = editor({
    initialPlan: original.plan,
    serverPlan: original.requests[0].plan,
    sharedEditor: true,
    prescriberToken: "coach",
    planId: "plan-1",
    initialExecution: { "1:2:1": { sets: "4" } },
  });
  assert.equal(app.timers.size, 0);
  app.change("Maria");
  await app.save();
  assert.deepEqual(app.requests.map(({ method }) => method), ["PUT"]);
});

test("PDF-only rendering never schedules a save", () => {
  const app = editor({ pdfOnly: true });
  assert.equal(app.timers.size, 0);
  assert.equal(app.requests.length, 0);
});

async function syncedEditor(api = {}) {
  const original = editor();
  original.change("Ana");
  await original.save();
  const data = { prescribedPlan: original.requests[0].plan, prescriptionRevision: "revision-1", execution: {} };
  let remote = structuredClone(data);
  const app = editor({ initialPlan: original.plan, serverPlan: data.prescribedPlan,
    initialRevision: data.prescriptionRevision, sharedEditor: true, prescriberToken: "coach", planId: "plan-1",
  }, { getPrescriberPlan: async () => structuredClone(remote), ...api });
  return { app, data, setRemote: (value) => { remote = value; } };
}

test("prescriber polling applies external changes without saving them back", async () => {
  const { app, data, setRemote } = await syncedEditor();
  assert.equal([...app.intervals.values()][0].delay, 5000);
  assert.equal(app.timers.size, 0);
  setRemote({ ...data, prescribedPlan: { ...data.prescribedPlan, student: "Desde MCP" }, prescriptionRevision: "revision-2" });
  await app.poll();
  assert.equal(app.plan.student, "Desde MCP");
  assert.equal(app.timers.size, 0);
  assert.equal(app.requests.length, 0);
  app.change("Desde web");
  await app.save();
  assert.equal(app.requests[0].revision, "revision-2");
});

test("external change preserves dirty draft and pauses autosave until confirmed reload", async () => {
  let confirm = false;
  const { app, data, setRemote } = await syncedEditor({ confirm: () => confirm });
  app.change("Borrador local");
  setRemote({ ...data, prescribedPlan: { ...data.prescribedPlan, student: "Desde MCP" }, prescriptionRevision: "revision-2" });
  await app.poll();
  assert.equal(app.plan.student, "Borrador local");
  assert.equal(app.timers.size, 0);
  assert.ok(app.find((node) => node.props.role === "alert"));
  const reload = () => app.find((node) => node.type === "button" && node.props.children.includes("Cargar version del servidor")).props.onClick();
  await reload(); await app.flush();
  assert.equal(app.plan.student, "Borrador local");
  confirm = true;
  await reload(); await app.flush();
  assert.equal(app.plan.student, "Desde MCP");
  assert.equal(app.find((node) => node.props.role === "alert"), undefined);
  assert.equal(app.requests.length, 0);
});

for (const status of [409, 428]) test(`${status} preserves local edits and blocks automatic and manual overwrite`, async () => {
  const { app } = await syncedEditor({ updatePrescription: async () => { throw Object.assign(new Error("Conflicto"), { status }); } });
  app.change("Cambio local");
  await app.save();
  assert.equal(app.requests.length, 1);
  assert.equal(app.plan.student, "Cambio local");
  app.change("Otro cambio local");
  await app.save();
  await app.retry();
  assert.equal(app.requests.length, 1);
  assert.ok(app.find((node) => node.props.role === "alert"));
});

test("polling ignores responses started before a save and skips hidden or saving tabs", async () => {
  let resolveRead;
  let reads = 0;
  const { app, data } = await syncedEditor({ getPrescriberPlan: () => {
    reads++;
    return new Promise((resolve) => { resolveRead = resolve; });
  } });
  app.document.visibilityState = "hidden";
  await app.poll();
  assert.equal(reads, 0);
  app.document.visibilityState = "visible";
  const pending = app.poll();
  app.change("Nueva edicion");
  await app.save();
  resolveRead({ ...data, prescribedPlan: { ...data.prescribedPlan, student: "Respuesta antigua" } });
  await pending;
  assert.equal(app.plan.student, "Nueva edicion");
  assert.equal(app.find((node) => node.props.role === "alert"), undefined);
});

test("execution-only refresh leaves a pending prescription edit free to autosave", async () => {
  const { app, data, setRemote } = await syncedEditor();
  app.change("Edicion local");
  setRemote({ ...data, execution: { "1:2:1": { sets: "7" } } });
  await app.poll();
  assert.equal(app.plan.student, "Edicion local");
  assert.equal(app.timers.size, 1);
  await app.save();
  assert.deepEqual(app.requests.map((request) => request.method), ["PUT"]);
});

test("focus and visibility refresh safely, and a failed poll does not discard the draft", async () => {
  let fail = true;
  let reads = 0;
  const { app, data } = await syncedEditor({ getPrescriberPlan: async () => {
    reads++;
    if (fail) throw new Error("Sin conexion");
    return { ...data, prescribedPlan: { ...data.prescribedPlan, student: "Remoto" }, prescriptionRevision: "revision-2" };
  } });
  await app.listeners.get("focus")(); await app.flush();
  assert.equal(app.plan.student, "Ana");
  assert.ok(app.find((node) => node.props.role === "status" && node.props.className === "error-banner"));
  fail = false;
  app.document.visibilityState = "hidden";
  await app.listeners.get("visibilitychange")(); await app.flush();
  assert.equal(reads, 1);
  app.document.visibilityState = "visible";
  await app.listeners.get("visibilitychange")(); await app.flush();
  assert.equal(app.plan.student, "Remoto");
  assert.equal(app.timers.size, 0);
});

test("polling skips an in-flight save and preserves newer local edits", async () => {
  let complete;
  let reads = 0;
  const { app } = await syncedEditor({ getPrescriberPlan: async () => { reads++; },
    updatePrescription: () => new Promise((resolve) => { complete = resolve; }),
  });
  app.change("Guardando");
  await app.save();
  app.change("Cambio durante guardado");
  await app.poll();
  assert.equal(reads, 0);
  complete({ prescriptionRevision: "revision-2" });
  await app.flush();
  assert.equal(app.plan.student, "Cambio durante guardado");
  assert.equal(app.timers.size, 1);
});

test("remote refresh preserves selection by week number and session/exercise IDs", async () => {
  const original = editor({ initialPlan: reorderPlan() });
  original.change("Ana");
  await original.save();
  const remote = structuredClone(original.requests[0].plan);
  const app = editor({ initialPlan: original.plan, serverPlan: remote, initialRevision: "revision-1",
    sharedEditor: true, prescriberToken: "coach", planId: "plan-1",
  }, { getPrescriberPlan: async () => ({ prescribedPlan: remote, prescriptionRevision: "revision-2" }) });
  app.find((node) => node.type === "button" && node.props.children.flat(Infinity).some((child) => typeof child === "object" && child?.props?.children.includes("Sesion 20"))).props.onClick();
  app.render();
  remote.sessions.reverse();
  remote.sessions.find((session) => session.id === 20).exercises.reverse();
  await app.poll();
  const selected = app.find((node) => node.type === "button" && node.props.className === "session-tab-active");
  assert.ok(selected.props.children.flat(Infinity).some((child) => typeof child === "object" && child.props?.children.includes("Sesion 20")));
  assert.equal(app.timers.size, 0);
});

test("explicit reload invalidates polling responses started while it was pending", async () => {
  const pending = [];
  const { app, data } = await syncedEditor({ getPrescriberPlan: () => new Promise((resolve) => pending.push(resolve)), confirm: () => true });
  app.change("Borrador");
  const check = app.poll();
  pending.shift()({ ...data, prescriptionRevision: "revision-2" });
  await check;
  const reload = app.find((node) => node.type === "button" && node.props.children.includes("Cargar version del servidor")).props.onClick();
  const overlappingPoll = app.poll();
  pending.shift()({ ...data, prescribedPlan: { ...data.prescribedPlan, student: "Mas reciente" }, prescriptionRevision: "revision-3" });
  await reload; await app.flush();
  pending.shift()({ ...data, prescribedPlan: { ...data.prescribedPlan, student: "Antiguo" }, prescriptionRevision: "revision-2" });
  await overlappingPoll;
  assert.equal(app.plan.student, "Mas reciente");
  assert.equal(app.find((node) => node.props.role === "alert"), undefined);
});

test("failed student rejection does not prevent pending prescription autosave", async () => {
  const original = editor();
  original.change("Ana"); await original.save();
  const [weekNumber, sessionId, exerciseId] = [original.plan.weeks[0].number, original.plan.weeks[0].days[0].id, original.plan.weeks[0].days[0].exercises[0].id];
  const app = editor({ initialPlan: original.plan, serverPlan: original.requests[0].plan, initialRevision: "revision-1",
    sharedEditor: true, prescriberToken: "coach", planId: "plan-1",
    initialExecution: { [`${weekNumber}:${sessionId}:${exerciseId}`]: { sets: "7" } },
  }, { resetPrescriberExecution: async () => { throw new Error("Sin conexion"); } });
  app.change("Cambio pendiente");
  await app.find((node) => node.type === "button" && node.props.children.includes("Rechazar cambio del estudiante")).props.onClick();
  await app.flush();
  assert.equal(app.timers.size, 1);
  await app.save();
  assert.deepEqual(app.requests.map((request) => request.method), ["RESET", "PUT"]);
});

function reorderPlan() {
  return {
    version: 2, name: "Plan", student: "Ana", studentProfile: {},
    startDate: "2026-11-22", generalNotes: "",
    weeks: [1, 2].map((number) => ({
      id: number + 100, number,
      days: [10, 20, 30].map((id) => ({
        id, name: `Sesion ${id}`,
        exercises: [1, 2, 3].map((index) => ({
          id: id + index, name: `Ejercicio ${id + index}`, type: "strength",
          sets: `${number + index}`, reps: "10", load: `${number * index} kg`,
        })),
      })),
    })),
  };
}

test("PDF wraps load values within their cells and reserves space before rest, notes and the next row", async () => {
  for (const weekCount of [4, 8]) {
    const initialPlan = reorderPlan();
    const load = "Carga progresiva de 12 a 18 kg por mancuerna segun tolerancia";
    initialPlan.studentProfile = {
      age: "", sex: "", weight: "", height: "", bodyFat: "", injuries: "",
      medicalNotes: "", caseDescription: "", goal: "",
    };
    initialPlan.weeks = Array.from({ length: weekCount }, (_, index) => ({
      ...structuredClone(initialPlan.weeks[0]), number: index + 1,
    }));
    for (const week of initialPlan.weeks) {
      week.days = week.days.slice(0, 1);
      week.days[0].exercises = week.days[0].exercises.slice(0, 2);
       Object.assign(week.days[0].exercises[0], { load, rest: "90", notes: "Nota posterior" });
       week.days[0].exercises[0].media = { animationUrl: "/exercise-media/videos/pdf-example.gif", imageUrl: "/exercise-media/images/pdf-example.png" };
    }
    const original = editor({ initialPlan });
    original.change("Ana PDF");
    await original.save();
    let pdf;
    let saved = false;
    const texts = [];
    const borders = [];
    const app = editor({ initialPlan: original.plan, serverPlan: original.requests[0].plan, pdfOnly: true }, {
      jsPDF: function (options) {
        pdf = new jsPDF(options);
        const text = pdf.text.bind(pdf);
        pdf.text = (value, x, y, ...args) => {
          texts.push({ value, x, y, width: pdf.getTextWidth(String(value)), page: pdf.getCurrentPageInfo().pageNumber });
          return text(value, x, y, ...args);
        };
        const line = pdf.line.bind(pdf);
        pdf.line = (x1, y1, x2, y2, ...args) => {
          borders.push({ x1, y1, x2, y2, page: pdf.getCurrentPageInfo().pageNumber });
          return line(x1, y1, x2, y2, ...args);
        };
         pdf.save = () => { saved = true; };
         pdf.addImage = () => assert.fail("PDF must not render animation or static media in this phase");
        return pdf;
      },
    });
    await app.find((node) => node.type === "button" && node.props.children.includes("Descargar PDF")).props.onClick();
    assert.ok(saved, `PDF generation must finish successfully: ${app.pdfError}`);
    const colWidth = (pdf.internal.pageSize.getWidth() - 32) / (weekCount + 1);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(9);
    const expectedLines = pdf.splitTextToSize(load, colWidth - 4);
    assert.ok(expectedLines.length > 1);
    const labels = texts.filter(({ value }) => value === "Carga:");
    assert.equal(labels.length, weekCount * 2);
    for (const label of labels.filter((_, index) => index < weekCount)) {
      const column = Math.floor((label.x - 16) / colWidth);
      const left = 16 + column * colWidth;
      const cellTexts = texts.filter((item) => item.page === label.page && item.y > label.y && item.x >= left && item.x < left + colWidth);
      const loadLines = cellTexts.slice(0, expectedLines.length);
      assert.deepEqual(loadLines.map(({ value }) => value), expectedLines);
      for (const item of loadLines) {
        assert.ok(item.x >= left + 2 - 0.01);
        assert.ok(item.x + item.width <= left + colWidth - 2 + 0.01);
      }
      const rest = cellTexts.find(({ value }) => String(value).startsWith("Descanso:"));
      const note = cellTexts.find(({ value }) => value === "Nota");
      assert.ok(rest.y > loadLines.at(-1).y);
      assert.ok(note.y > rest.y);
      const bottom = borders.find((border) => border.page === label.page && border.y1 === border.y2 && border.y1 > label.y);
      assert.ok(bottom.y1 > note.y, "Row border must leave room for wrapped load and following details");
    }
  }
});

test("session reordering preserves selection, IDs and weekly prescriptions", async () => {
  const initialPlan = reorderPlan();
  const app = editor({ initialPlan });
  app.move("session", 0, 2);
  for (const [index, week] of app.plan.weeks.entries()) {
    assert.deepEqual(Array.from(week.days, (day) => day.id), [20, 30, 10]);
    assert.equal(week.days[2], initialPlan.weeks[index].days[0]);
  }
  assert.equal(app.find((node) => node.props?.className === "title-input").props.value, "Sesion 10");
  await app.save();
  assert.deepEqual(Array.from(app.requests[0].plan.sessions, (session) => session.id), [20, 30, 10]);
  app.move("session", 2, 1);
  assert.deepEqual(Array.from(app.plan.weeks[0].days, (day) => day.id), [20, 10, 30]);
});

test("exercise reordering affects only its session across all weeks and persists order", async () => {
  const initialPlan = reorderPlan();
  const app = editor({ initialPlan });
  app.move("exercise", 0, 2);
  for (const [index, week] of app.plan.weeks.entries()) {
    assert.deepEqual(Array.from(week.days[0].exercises, (exercise) => exercise.id), [12, 13, 11]);
    assert.equal(week.days[0].exercises[2], initialPlan.weeks[index].days[0].exercises[0]);
    assert.equal(week.days[1], initialPlan.weeks[index].days[1]);
  }
  assert.equal(app.find((node) => node.props?.className === "selected-exercise-name").props.value, "Ejercicio 11");
  await app.save();
  const exercises = app.requests[0].plan.sessions[0].exercises;
  assert.deepEqual(Array.from(exercises, (exercise) => exercise.id), [12, 13, 11]);
  assert.deepEqual(Array.from(exercises, (exercise) => exercise.order), [1, 2, 3]);
  assert.deepEqual(Array.from(exercises[2].plan, (item) => item.load), ["1 kg", "2 kg"]);
  app.move("exercise", 2, 1);
  assert.deepEqual(Array.from(app.plan.weeks[0].days[0].exercises, (exercise) => exercise.id), [12, 11, 13]);
});

test("single-item lists disable the drag handle", () => {
  const app = editor({ kind: "session", index: 0, count: 1, name: "Sesion" }, {}, "ReorderHandle");
  assert.equal(app.find((node) => node.type === "button").props.disabled, true);
});

test("reordering a saved plan does not reset student execution", async () => {
  const original = editor({ initialPlan: reorderPlan() });
  original.change("Maria");
  await original.save();
  const app = editor({
    initialPlan: original.plan, serverPlan: original.requests[0].plan,
    sharedEditor: true, prescriberToken: "coach", planId: "plan-1",
    initialExecution: { "1:10:11": { sets: "4" } },
  });
  app.move("session", 0, 1);
  app.move("exercise", 0, 1);
  await app.save();
  assert.deepEqual(app.requests.map(({ method }) => method), ["PUT"]);
  const session = app.requests[0].plan.sessions.find((item) => item.id === 10);
  assert.deepEqual(Array.from(session.exercises, (exercise) => exercise.id), [12, 11, 13]);
});

test("dragging an unselected item preserves the current selection", () => {
  const app = editor({ initialPlan: reorderPlan() });
  app.move("session", 2, 0);
  app.move("exercise", 2, 0);
  assert.equal(app.find((node) => node.props?.className === "title-input").props.value, "Sesion 10");
  assert.equal(app.find((node) => node.props?.className === "selected-exercise-name").props.value, "Ejercicio 11");
});

test("drag handles support keyboard reordering and respect boundaries", () => {
  for (const [kind, key] of [["session", "ArrowRight"], ["exercise", "ArrowDown"]]) {
    const moves = [];
    const app = editor({ kind, index: 0, count: 3, name: "Item", onMove: (...args) => moves.push(args) }, {}, "ReorderHandle");
    const button = app.find((node) => node.type === "button");
    button.props.onKeyDown({ key, preventDefault() {} });
    button.props.onKeyDown({ key: kind === "session" ? "ArrowLeft" : "ArrowUp", preventDefault() {} });
    assert.deepEqual(moves, [[0, 1]]);
  }
});

test("pointer dragging commits only on drop and cancellation leaves order unchanged", () => {
  const moves = [];
  const list = {};
  const target = { parentElement: list, dataset: { reorderKind: "exercise", reorderIndex: "2" }, classList: { add() {}, remove() {} } };
  const app = editor({ kind: "exercise", index: 0, count: 3, name: "Item", onMove: (...args) => moves.push(args) }, { dropTarget: { closest: () => target } }, "ReorderHandle");
  const button = app.find((node) => node.type === "button");
  const start = { button: 0, isPrimary: true, clientX: 10, clientY: 10, pointerId: 1,
    currentTarget: { closest: () => ({ parentElement: list }), setPointerCapture() {} } };
  button.props.onPointerDown(start);
  button.props.onPointerMove({ clientX: 10, clientY: 150 });
  assert.deepEqual(moves, []);
  button.props.onPointerUp();
  assert.deepEqual(moves, [[0, 2]]);
  button.props.onPointerDown(start);
  button.props.onPointerMove({ clientX: 10, clientY: 150 });
  button.props.onPointerCancel();
  button.props.onPointerUp();
  assert.deepEqual(moves, [[0, 2]]);
});

test("long student descriptions can expand and collapse without losing their links", () => {
  const example = JSON.parse(readFileSync(new URL("../example2.json", import.meta.url), "utf8"));
  const description = example.sessions[0].exercises[0].description;
  assert.ok(description.length > 1500);
  const app = editor({ description }, {}, "StudentExerciseDescription");
  const toggle = () => app.find((node) => node.type === "button");
  const displayed = () => app.find((node) => typeof node.type === "function").props.children[0];
  assert.equal(toggle().props["aria-expanded"], false);
  assert.ok(displayed().length <= 183);
  assert.ok(displayed().endsWith("..."));
  toggle().props.onClick();
  app.render();
  assert.equal(toggle().props["aria-expanded"], true);
  assert.equal(displayed(), description);
  assert.ok(displayed().includes("https://www.mayoclinic.org/"));
  toggle().props.onClick();
  app.render();
  assert.equal(toggle().props["aria-expanded"], false);
  assert.ok(displayed().length <= 183);
});

test("short and empty descriptions do not offer expansion", () => {
  for (const description of [undefined, "", "Una descripcion breve.", "a".repeat(180)]) {
    const app = editor({ description }, {}, "StudentExerciseDescription");
    assert.equal(app.find((node) => node.type === "button"), undefined);
    if (description) {
      assert.equal(app.find((node) => typeof node.type === "function").props.children[0], description);
    }
  }
});

test("mobile actions toggle opens and closes without changing the plan", async () => {
  const app = editor({ children: "Actions" }, {}, "TopbarActions");
  const toggle = () => app.find((node) => node.props?.className === "outline-btn mobile-actions-toggle");
  assert.equal(toggle().props["aria-expanded"], false);
  assert.equal(toggle().props["aria-controls"], "planner-actions");
  assert.equal(app.find((node) => node.props?.id === "planner-actions").props.className, "top-actions");
  toggle().props.onClick();
  app.render();
  assert.equal(toggle().props["aria-expanded"], true);
  assert.equal(app.find((node) => node.props?.id === "planner-actions").props.className, "top-actions is-open");
  toggle().props.onClick();
  app.render();
  assert.equal(toggle().props["aria-expanded"], false);
  assert.equal(app.listeners.has("pointerdown"), false);
  await app.save();
  assert.equal(app.requests.length, 0);
});

test("mobile actions close on Escape with focus restored, outside tap and action selection", () => {
  const app = editor({}, {}, "TopbarActions");
  const toggle = () => app.find((node) => node.props?.className === "outline-btn mobile-actions-toggle");
  const open = () => { toggle().props.onClick(); app.render(); };
  let focused = 0;
  toggle().props.ref.current = { focus: () => focused++ };
  app.find((node) => node.props?.className === "topbar-actions").props.ref.current = { contains: (target) => target === "inside" };
  open();
  app.listeners.get("keydown")({ key: "Tab" });
  app.render();
  assert.equal(toggle().props["aria-expanded"], true);
  app.listeners.get("keydown")({ key: "Escape" });
  app.render();
  assert.equal(toggle().props["aria-expanded"], false);
  assert.equal(focused, 1);
  open();
  app.listeners.get("pointerdown")({ target: "inside" });
  app.render();
  assert.equal(toggle().props["aria-expanded"], true);
  app.listeners.get("pointerdown")({ target: "outside" });
  app.render();
  assert.equal(toggle().props["aria-expanded"], false);
  for (const action of ["button", "a"]) {
    open();
    app.find((node) => node.props?.id === "planner-actions").props.onClick({ target: { closest: () => action } });
    app.render();
    assert.equal(toggle().props["aria-expanded"], false);
  }
});

test("planner wraps existing actions in the responsive menu", () => {
  const app = editor();
  const actions = app.find((node) => node.type === app.componentType("TopbarActions"));
  assert.ok(actions);
  assert.ok(app.find((node) => node.props?.href === "/library", actions));
  assert.ok(app.find((node) => node.type === "button" && node.props.children.includes(" Exportar"), actions));
});

test("library route renders a standalone read-only view without mounting the editor", async () => {
  for (const pathname of ["/library", "/library/"]) {
    const router = editor({}, { pathname }, "AppRouter");
    const view = router.find((node) => node.type === router.componentType("LibraryView"));
    assert.ok(view);
    assert.equal(router.timers.size, 0);
    assert.equal(router.requests.length, 0);
  }
  const app = editor({}, {}, "LibraryView");
  assert.ok(app.find((node) => node.type === "main"));
  assert.ok(app.find((node) => node.type === "a" && node.props.href === "/"));
  const library = app.find((node) => node.type === app.componentType("ExerciseLibrary"));
  assert.ok(library);
  assert.equal(library.props.onAdd, undefined);
  await app.save();
  assert.equal(app.requests.length, 0);
});

test("planner links to standalone library in a new tab without changing the draft", async () => {
  const app = editor();
  const before = app.plan;
  const link = app.find((node) => node.type === "a" && node.props.href === "/library");
  assert.ok(link);
  assert.equal(link.props.target, "_blank");
  assert.equal(link.props.rel, "noreferrer");
  await app.save();
  assert.equal(app.plan, before);
  assert.equal(app.requests.length, 0);
});

test("standalone library supports browsing and filtering without add actions or saves", async () => {
  const records = Array.from({ length: 31 }, (_, index) => ({ id: `${index}`, name: `Curl ${index}`, description: "Flexiona los brazos.", category: "upper arms", equipment: "barbell", target: "biceps", gif_path: "videos/0001-example.gif" }));
  const app = editor({}, { loadExerciseLibrary: async () => records }, "ExerciseLibrary");
  await app.flush();
  assert.ok(app.find((node) => node.type === "h1" && node.props.children.includes("Biblioteca de ejercicios")));
  assert.equal(app.find((node) => node.type === "button" && node.props.children.includes("Añadir a la sesión")), undefined);
  assert.ok(app.find((node) => node.type === "summary" && node.props.children.includes("Ver instrucciones")));
  assert.ok(app.find((node) => node.type === app.componentType("ExerciseAnimation")));
  app.find((node) => node.type === "button" && node.props.children.includes("Siguiente")).props.onClick();
  app.render();
  assert.ok(app.find((node) => node.type === "h3" && node.props.children.includes("Curl 30")));
  app.find((node) => node.type === "input").props.onChange({ target: { value: "no existe" } });
  app.render();
  assert.ok(app.find((node) => node.type === "p" && node.props.children.includes("No hay ejercicios que coincidan con los filtros.")));
  app.find((node) => node.type === "button" && node.props.children.includes("Limpiar filtros")).props.onClick();
  app.render();
  assert.ok(app.find((node) => node.type === "h3" && node.props.children.includes("Curl 0")));
  await app.save();
  assert.equal(app.requests.length, 0);
  assert.equal(app.timers.size, 0);
});

test("library open and cancellation leave the plan untouched", async () => {
  const app = editor();
  const before = app.plan;
  app.find((node) => node.type === "button" && node.props.children.includes(" Añadir desde biblioteca")).props.onClick();
  app.render();
  const library = app.find((node) => typeof node.type === "function" && node.props.modal === true);
  assert.ok(library.props.modal);
  library.props.onClose();
  app.render();
  assert.equal(app.plan, before);
  await app.save();
  assert.equal(app.requests.length, 0);
});

test("library adds independent editable copies with local IDs across weeks and saves normally", async () => {
  const initialPlan = reorderPlan();
  const app = editor({ initialPlan });
  const record = { id: "0011", name: "Running", description: "Corre de forma controlada.", category: "cardio", gif_path: "videos/0011-example.gif" };
  const add = () => {
    app.find((node) => node.type === "button" && node.props.children.includes(" Añadir desde biblioteca")).props.onClick();
    app.render();
    app.find((node) => typeof node.type === "function" && node.props.modal === true).props.onAdd(record);
    app.render();
  };
  add();
  const firstId = app.plan.weeks[0].days[0].exercises[3].id;
  assert.ok(Number.isInteger(firstId) && firstId > 102);
  assert.equal(app.plan.weeks[1].days[0].exercises[3].id, firstId);
  assert.notEqual(app.plan.weeks[0].days[0].exercises[3], app.plan.weeks[1].days[0].exercises[3]);
  for (const [index, week] of app.plan.weeks.entries()) {
    assert.equal(week.days[1], initialPlan.weeks[index].days[1]);
    assert.equal(week.days[0].exercises[0], initialPlan.weeks[index].days[0].exercises[0]);
    assert.equal(week.days[0].exercises[3].type, "cardio");
    assert.equal(week.days[0].exercises[3].sets, "");
    assert.equal(week.days[0].exercises[3].media.animationUrl, "/exercise-media/videos/0011-example.gif");
    assert.equal(week.days[0].exercises[3].media.imageUrl, undefined);
  }
  add();
  assert.notEqual(app.plan.weeks[0].days[0].exercises[4].id, firstId);
  assert.equal(app.requests.length, 0);
  assert.ok([...app.timers.values()].some(({ delay }) => delay === 800));
  app.find((node) => node.type === "input" && node.props.className === "selected-exercise-name").props.onChange({ target: { value: "Carrera" } });
  app.render();
  await app.save();
  assert.deepEqual(app.requests.map(({ method }) => method), ["POST"]);
  const saved = app.requests[0].plan.sessions[0].exercises[4];
  assert.equal(saved.name, "Carrera");
  assert.equal(saved.description, record.description);
  assert.equal(saved.type, "cardio");
  assert.equal(saved.gif_path, undefined);
  assert.equal(saved.media.animationUrl, "/exercise-media/videos/0011-example.gif");
  assert.ok(saved.plan.every((prescription) => !Object.hasOwn(prescription, "media")));
  assert.equal(saved.plan.length, 2);
});

const animationUrl = "/exercise-media/videos/0001-example.gif";
const imageUrl = "/exercise-media/images/0001-example.webp";
const otherAnimationUrl = "/exercise-media/videos/0002-other.gif";
const animationRecord = { id: "0001", name: "Catalog name", gif_path: "videos/0001-example.gif" };
const plain = (value) => JSON.parse(JSON.stringify(value));
const textButton = (app, label) => app.find((node) => node.type === "button" &&
  (node.props["aria-label"] === label || (label === "Cambiar" && node.props["aria-label"] === "Cambiar animación") || node.props.children.includes(label)));
const pressText = (app, label) => {
  const button = textButton(app, label);
  assert.ok(button, `Missing button: ${label}`);
  assert.notEqual(button.props.disabled, true);
  button.props.onClick();
  app.render();
};
const animationSelector = (app) => app.find((node) => node.type === app.componentType("ExerciseLibrary") && typeof node.props.onSelectAnimation === "function");

function mediaPlan() {
  const plan = reorderPlan();
  plan.studentProfile = { age: "", sex: "", weight: "", height: "", bodyFat: "", injuries: "", medicalNotes: "", caseDescription: "", goal: "" };
  for (const week of plan.weeks) {
    Object.assign(week.days[0].exercises[0], { description: "Prescribed instructions", media: { animationUrl, imageUrl } });
    week.days[0].exercises[1].name = week.days[0].exercises[0].name;
  }
  return plan;
}

test("media survives conversion, JSON export/import and duplication without leaking into weekly doses", async () => {
  const app = editor({ initialPlan: mediaPlan() });
  const toSchemaPlan = app.componentType("toSchemaPlan");
  const normalizePlan = app.componentType("normalizePlan");
  const schema = toSchemaPlan(app.plan);
  const restored = normalizePlan(schema);
  assert.deepEqual(plain(toSchemaPlan(restored)), plain(schema));
  assert.equal(schema.version, 2);
  for (const week of restored.weeks) {
    assert.deepEqual(plain(week.days[0].exercises[0].media), { animationUrl, imageUrl });
    assert.equal(week.days[0].exercises[0].id, 11);
    assert.equal(week.days[0].exercises[1].media, undefined);
  }
  const exercise = schema.sessions[0].exercises[0];
  assert.ok(exercise.plan.every((dose) => !Object.hasOwn(dose, "media")));
  assert.deepEqual(Array.from(exercise.plan, (dose) => dose.load), ["1 kg", "2 kg"]);
  assert.doesNotMatch(JSON.stringify(schema), /gif_path|gifUrl|videoUrl|base64/);
  pressText(app, " Exportar");
  const exported = JSON.parse(await app.downloads[0].text());
  assert.deepEqual(exported, plain(schema));
  const imported = editor();
  imported.find((node) => node.type === "input" && node.props.type === "file").props.onChange({ target: { files: [{ text: JSON.stringify(exported) }] } });
  imported.render();
  assert.deepEqual(plain(toSchemaPlan(imported.plan)), exported);
  await imported.save();
  assert.deepEqual(plain(imported.requests[0].plan), exported);
  pressText(app, " Duplicar planificación");
  const storedPlan = JSON.parse(app.stored.get("exeplanner-new-plan"));
  assert.deepEqual(plain(toSchemaPlan(storedPlan)), plain(schema));
  assert.equal(app.requests.length, 0);
});

test("invalid imported media or media in weekly prescriptions leaves the draft and save queue untouched", () => {
  const invalidMedia = [null, {}, [], "gif", { animationUrl: "" }, { imageUrl: "" }, { gifUrl: animationUrl },
    { animationUrl, extra: true }, { animationUrl: "https://evil.example/a.gif" }, { imageUrl: "/exercise-media/images/a.svg" }];
  const app = editor({ initialPlan: mediaPlan() });
  const before = app.plan;
  const schema = plain(app.componentType("toSchemaPlan")(before));
  for (const media of invalidMedia) {
    const imported = structuredClone(schema);
    imported.sessions[0].exercises[0].media = media;
    app.find((node) => node.type === "input" && node.props.type === "file").props.onChange({ target: { files: [{ text: JSON.stringify(imported) }] } });
    app.render();
    assert.equal(app.plan, before);
    assert.equal(app.timers.size, 0);
  }
  schema.sessions[0].exercises[0].plan[0].media = { animationUrl };
  app.find((node) => node.type === "input" && node.props.type === "file").props.onChange({ target: { files: [{ text: JSON.stringify(schema) }] } });
  app.render();
  assert.equal(app.plan, before);
  assert.equal(app.alerts.length, invalidMedia.length + 1);
  assert.equal(app.requests.length, 0);
});

test("animation selector cancellation and selecting the same or an unsafe path never save", async () => {
  const app = editor({ initialPlan: mediaPlan() });
  const before = app.plan;
  pressText(app, "Cambiar");
  assert.equal(animationSelector(app).props.onAdd, undefined);
  animationSelector(app).props.onClose(); app.render();
  assert.equal(app.plan, before);
  pressText(app, "Cambiar");
  animationSelector(app).props.onSelectAnimation(animationRecord); app.render();
  assert.equal(app.plan, before);
  pressText(app, "Cambiar");
  animationSelector(app).props.onSelectAnimation({ ...animationRecord, gif_path: "videos/../unsafe.gif" }); app.render();
  assert.equal(app.plan, before);
  await app.save();
  assert.equal(app.requests.length, 0);
});

test("changing and removing an animation preserves static media, IDs, names and weekly doses", async () => {
  const initialPlan = mediaPlan();
  const app = editor({ initialPlan });
  pressText(app, "Cambiar");
  animationSelector(app).props.onSelectAnimation({ ...animationRecord, gif_path: "videos/0002-other.gif" }); app.render();
  assert.equal(animationSelector(app), undefined);
  for (const [index, week] of app.plan.weeks.entries()) {
    assert.deepEqual(plain(week.days[0].exercises[0]), { ...initialPlan.weeks[index].days[0].exercises[0], media: { animationUrl: otherAnimationUrl, imageUrl } });
    assert.equal(week.days[0].exercises[1], initialPlan.weeks[index].days[0].exercises[1]);
    assert.equal(week.days[1], initialPlan.weeks[index].days[1]);
  }
  assert.equal(app.requests.length, 0);
  assert.equal([...app.timers.values()][0].delay, 800);
  await app.save();
  assert.deepEqual(app.requests.map((request) => request.method), ["POST"]);
  pressText(app, "Quitar animación");
  for (const week of app.plan.weeks) assert.deepEqual(plain(week.days[0].exercises[0].media), { imageUrl });
  await app.save();
  assert.deepEqual(app.requests.map((request) => request.method), ["POST", "PUT"]);
  assert.deepEqual(plain(app.requests[1].plan.sessions[0].exercises[0].media), { imageUrl });
  assert.ok(!app.requests.some((request) => request.method === "RESET"));
});

test("animation-only updates of a published plan use ordinary autosave and retain pending student execution", async () => {
  const initialPlan = mediaPlan();
  const schema = editor({ initialPlan }).componentType("toSchemaPlan")(initialPlan);
  const app = editor({ initialPlan, serverPlan: schema, initialRevision: "media-revision", sharedEditor: true,
    prescriberToken: "coach", planId: "plan-1", initialExecution: { "1:10:11": { sets: "7" } },
  });
  assert.equal(app.timers.size, 0);
  pressText(app, "Cambiar");
  animationSelector(app).props.onSelectAnimation({ ...animationRecord, gif_path: "videos/0002-other.gif" }); app.render();
  await app.save();
  assert.deepEqual(app.requests.map((request) => request.method), ["PUT"]);
  assert.equal(app.requests[0].revision, "media-revision");
  assert.deepEqual(plain(app.requests[0].plan.sessions[0].exercises[0].media), { animationUrl: otherAnimationUrl, imageUrl });
  assert.ok(textButton(app, "Rechazar cambio del estudiante"));
});

test("library additions without a safe GIF do not invent media metadata", async () => {
  for (const gif_path of [undefined, "videos/../unsafe.gif", "https://evil.example/a.gif"]) {
    const app = editor({ initialPlan: reorderPlan() });
    pressText(app, " Añadir desde biblioteca");
    app.find((node) => node.type === app.componentType("ExerciseLibrary")).props.onAdd({ ...animationRecord, gif_path }); app.render();
    for (const week of app.plan.weeks) assert.equal(Object.hasOwn(week.days[0].exercises.at(-1), "media"), false);
    await app.save();
    assert.equal(Object.hasOwn(app.requests[0].plan.sessions[0].exercises.at(-1), "media"), false);
  }
});

test("animation selection follows captured session and exercise IDs after reordering and selection changes", () => {
  const app = editor({ initialPlan: reorderPlan() });
  pressText(app, "Elegir de la biblioteca");
  const select = animationSelector(app).props.onSelectAnimation;
  app.move("exercise", 0, 2);
  app.move("session", 0, 2);
  app.find((node) => node.type === "button" && node.props.className === "" && node.props.children.flat(Infinity).some((child) => child?.props?.children.includes("Sesion 20"))).props.onClick();
  app.render();
  select(animationRecord); app.render();
  for (const week of app.plan.weeks) {
    const session = week.days.find((day) => day.id === 10);
    assert.equal(session.exercises.find((exercise) => exercise.id === 11).media.animationUrl, animationUrl);
    assert.ok(session.exercises.filter((exercise) => exercise.id !== 11).every((exercise) => !exercise.media));
    assert.ok(week.days.filter((day) => day.id !== 10).every((day) => day.exercises.every((exercise) => !exercise.media)));
  }
});

test("a deleted selector target cannot assign animation to another exercise", async () => {
  const app = editor({ initialPlan: reorderPlan() });
  pressText(app, "Elegir de la biblioteca");
  const select = animationSelector(app).props.onSelectAnimation;
  pressText(app, " Eliminar ejercicio");
  await app.save();
  const before = app.plan;
  select(animationRecord); app.render();
  assert.equal(app.plan, before);
  assert.equal(app.timers.size, 0);
  assert.ok(app.plan.weeks.every((week) => week.days[0].exercises.every((exercise) => !exercise.media)));
});

test("removing the only animation omits media and invalid persisted animation can be removed without losing static media", () => {
  for (const media of [{ animationUrl }, { animationUrl: "https://evil.example/a.gif", imageUrl }]) {
    const plan = reorderPlan();
    for (const week of plan.weeks) week.days[0].exercises[0].media = { ...media };
    const app = editor({ initialPlan: plan });
    assert.equal(app.find((node) => node.type === "img"), undefined);
    pressText(app, "Quitar animación");
    for (const week of app.plan.weeks) {
      const exercise = week.days[0].exercises[0];
      if (media.imageUrl) assert.deepEqual(plain(exercise.media), { imageUrl });
      else assert.equal(Object.hasOwn(exercise, "media"), false);
    }
  }
});

test("library demonstration mode filters without selection and disables records without safe animations", async () => {
  const selected = [];
  const records = [animationRecord, { id: "2", name: "Unsafe", gif_path: "videos/../evil.gif" }, { id: "3", name: "Missing" }];
  const app = editor({ onSelectAnimation: (record) => selected.push(record) }, { loadExerciseLibrary: async () => records }, "ExerciseLibrary");
  await app.flush();
  assert.equal(textButton(app, "Añadir a la sesión"), undefined);
  for (const record of records) {
    const card = app.find((node) => node.type === "article" && node.props.key === record.id);
    const button = app.find((node) => node.type === "button" && node.props.children.includes("Usar como demostración"), card);
    assert.equal(button.props.disabled, record !== animationRecord);
  }
  app.find((node) => node.type === "input").props.onChange({ target: { value: "Catalog" } }); app.render();
  assert.deepEqual(selected, []);
  pressText(app, "Usar como demostración");
  assert.deepEqual(selected, [animationRecord]);
  assert.equal(app.requests.length, 0);
});

test("manual exercise creation still uses defaults rather than the click event", () => {
  const app = editor();
  app.find((node) => node.type === "button" && node.props.children.includes(" Añadir ejercicio")).props.onClick({ type: "click" });
  app.render();
  assert.equal(app.plan.weeks[0].days[0].exercises[1].name, "Nuevo ejercicio");
  assert.equal(app.plan.weeks[0].days[0].exercises[1].type, "strength");
});

test("library filtering handles accents, Spanish instructions and combined filters", () => {
  const records = [
    { id: "1", name: "Barbell curl", description: "Flexión de brazos", category: "upper arms", equipment: "barbell", target: "biceps" },
    { id: "2", name: "Running", description: "Corre", category: "cardio", equipment: "body weight", target: "cardio" },
  ];
  assert.equal(exerciseLibrary.filterLibrary(records, "FLEXION BARRA", "upper arms", "barbell")[0], records[0]);
  assert.equal(exerciseLibrary.filterLibrary(records, "running", "", "")[0], records[1]);
  assert.equal(exerciseLibrary.filterLibrary(records, "", "cardio", "barbell").length, 0);
  assert.equal(exerciseLibrary.libraryLabel("unknown"), "unknown");
});

test("target filter includes glutes, combines filters and clears without changing the plan", async () => {
  const records = JSON.parse(readFileSync(new URL("./data/exercises.json", import.meta.url), "utf8"));
  const glutes = exerciseLibrary.filterLibrary(records, "", "", "", "glutes");
  assert.ok(glutes.length > 30);
  assert.ok(glutes.every((record) => record.target === "glutes"));
  const searchResults = exerciseLibrary.filterLibrary(records, "GLUTEOS", "", "");
  assert.ok(glutes.every((record) => searchResults.includes(record)));
  assert.ok(exerciseLibrary.filterLibrary(records, "", "upper arms", "", "glutes").length === 0);
  const app = editor({ sessionName: "Sesión", onAdd() { assert.fail("Filtering must not add exercises"); } }, {
    loadExerciseLibrary: async () => records,
  }, "ExerciseLibrary");
  await app.flush();
  assert.ok(app.find((node) => node.type === "option" && node.props.value === "glutes" && node.props.children.includes("Glúteos")));
  const targetSelect = () => app.find((node) => node.type === "label" && node.props.children.includes("Músculo objetivo")).props.children.find((node) => node?.type === "select");
  app.find((node) => node.type === "button" && node.props.children.includes("Siguiente")).props.onClick();
  app.render();
  targetSelect().props.onChange({ target: { value: "glutes" } });
  app.render();
  assert.equal(targetSelect().props.value, "glutes");
  assert.equal(app.find((node) => node.type === "button" && node.props.children.includes("Anterior")).props.disabled, true);
  app.find((node) => node.type === "button" && node.props.children.includes("Limpiar filtros")).props.onClick();
  app.render();
  assert.equal(targetSelect().props.value, "");
  assert.equal(app.requests.length, 0);
});

test("body region selector includes all 10 catalog categories and preserves options when combined", async () => {
  const records = JSON.parse(readFileSync(new URL("./data/exercises.json", import.meta.url), "utf8"));
  const categories = [...new Set(records.map((record) => record.category))].sort();
  assert.deepEqual(categories, ["back", "cardio", "chest", "lower arms", "lower legs", "neck", "shoulders", "upper arms", "upper legs", "waist"]);
  const app = editor({ sessionName: "Sesión", onAdd() { assert.fail("Filtering must not add exercises"); } }, {
    loadExerciseLibrary: async () => records,
  }, "ExerciseLibrary");
  await app.flush();
  const select = (label) => app.find((node) => node.type === "label" && node.props.children.includes(label)).props.children.find((node) => node?.type === "select");
  for (const category of categories) {
    const label = exerciseLibrary.libraryLabel(category);
    assert.notEqual(label, category);
    assert.ok(app.find((node) => node.type === "option" && node.props.value === category && node.props.children.includes(label), select("Zona corporal")));
    const expected = records.filter((record) => record.category === category);
    assert.deepEqual(exerciseLibrary.filterLibrary(records, "", category, ""), expected);
    const sample = expected[0];
    const combined = exerciseLibrary.filterLibrary(records, "", category, sample.equipment, sample.target);
    assert.ok(combined.includes(sample));
    assert.ok(combined.every((record) => record.category === category && record.equipment === sample.equipment && record.target === sample.target));
  }
  select("Músculo objetivo").props.onChange({ target: { value: "glutes" } });
  app.render();
  for (const category of categories) {
    assert.ok(app.find((node) => node.type === "option" && node.props.value === category, select("Zona corporal")));
  }
  select("Zona corporal").props.onChange({ target: { value: "upper legs" } });
  app.render();
  assert.equal(select("Zona corporal").props.value, "upper legs");
  app.find((node) => node.type === "button" && node.props.children.includes("Limpiar filtros")).props.onClick();
  app.render();
  assert.equal(select("Zona corporal").props.value, "");
  assert.equal(select("Músculo objetivo").props.value, "");
  assert.equal(app.requests.length, 0);
});

test("equipment selector includes all 28 catalog values, translated and filterable", async () => {
  const records = JSON.parse(readFileSync(new URL("./data/exercises.json", import.meta.url), "utf8"));
  const values = [...new Set(records.map((record) => record.equipment))];
  assert.equal(values.length, 28);
  const app = editor({ sessionName: "Sesión", onAdd() {} }, {
    loadExerciseLibrary: async () => records,
  }, "ExerciseLibrary");
  await app.flush();
  const select = () => app.find((node) => node.type === "label" && node.props.children.includes("Equipamiento")).props.children.find((node) => node?.type === "select");
  for (const equipment of values) {
    const label = exerciseLibrary.libraryLabel(equipment);
    assert.notEqual(label, equipment);
    assert.ok(app.find((node) => node.type === "option" && node.props.value === equipment && node.props.children.includes(label), select()));
    const expected = records.filter((record) => record.equipment === equipment);
    assert.deepEqual(exerciseLibrary.filterLibrary(records, "", "", equipment), expected);
    const sample = expected[0];
    const combined = exerciseLibrary.filterLibrary(records, "", sample.category, equipment, sample.target);
    assert.ok(combined.includes(sample));
    assert.ok(combined.every((record) => record.category === sample.category && record.equipment === equipment && record.target === sample.target));
  }
  select().props.onChange({ target: { value: "kettlebell" } });
  app.render();
  assert.equal(select().props.value, "kettlebell");
  app.find((node) => node.type === "button" && node.props.children.includes("Limpiar filtros")).props.onClick();
  app.render();
  assert.equal(select().props.value, "");
});

test("library load failure offers a working retry and filters reset pagination", async () => {
  let calls = 0;
  const records = Array.from({ length: 31 }, (_, index) => ({ id: `${index}`, name: `Curl ${index}`, description: "Flexión", category: "upper arms", equipment: "barbell", target: "biceps" }));
  const app = editor({ sessionName: "Sesión 1", onAdd() {} }, {
    loadExerciseLibrary: async () => { if (++calls === 1) throw new Error("offline"); return records; },
  }, "ExerciseLibrary");
  await app.flush();
  assert.ok(app.find((node) => node.props?.role === "alert"));
  app.find((node) => node.type === "button" && node.props.children.includes("Reintentar")).props.onClick();
  app.render();
  await app.flush();
  assert.equal(calls, 2);
  assert.equal(app.find((node) => node.props?.role === "alert"), undefined);
  const scrolls = [];
  app.find((node) => node.props?.className === "library-heading").props.ref.current = {
    scrollIntoView: (options) => scrolls.push(options),
  };
  app.find((node) => node.type === "button" && node.props.children.includes("Siguiente")).props.onClick();
  app.render();
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0].block, "start");
  assert.ok(app.find((node) => node.type === "h3" && node.props.children.includes("Curl 30")));
  app.find((node) => node.type === "input").props.onChange({ target: { value: "Curl 0" } });
  app.render();
  assert.ok(app.find((node) => node.type === "h3" && node.props.children.includes("Curl 0")));
});

test("catalog is complete and contains Spanish instructions and safe GIF references", () => {
  const records = JSON.parse(readFileSync(new URL("./data/exercises.json", import.meta.url), "utf8"));
  assert.equal(records.length, 1324);
  assert.equal(new Set(records.map(({ id }) => id)).size, records.length);
  for (const record of records) {
    assert.deepEqual(Object.keys(record).sort(), ["category", "description", "equipment", "gif_path", "id", "name", "target"]);
    assert.ok(Object.values(record).every((value) => typeof value === "string" && value.trim()));
    assert.match(record.id, /^\d{4}$/);
    assert.match(record.gif_path, /^videos\/[A-Za-z0-9_-]+\.gif$/);
    assert.equal(exerciseLibrary.exerciseGifUrl(record), `/exercise-media/${record.gif_path}`);
    const gif = readFileSync(new URL(`../public/exercise-media/${record.gif_path}`, import.meta.url));
    assert.match(gif.subarray(0, 6).toString("ascii"), /^GIF8[79]a$/);
  }
  const license = readFileSync(new URL("./data/exercises.LICENSE.txt", import.meta.url), "utf8");
  assert.ok(license.includes("MIT License") && license.includes("MEDIA EXCEPTION"));
});

test("GIF preview is always shown with native lazy loading and handles retry", () => {
  const record = { name: "Curl", gif_path: "videos/0001-example.gif" };
  const app = editor({ record }, {}, "ExerciseAnimation");
  const image = app.find((node) => node.type === "img");
  assert.equal(image.props.src, exerciseLibrary.exerciseGifUrl(record));
  assert.equal(image.props.loading, "lazy");
  assert.equal(image.props.decoding, "async");
  assert.equal(image.props.width, "180");
  assert.equal(image.props.height, "180");
  assert.equal(app.find((node) => node.type === "button"), undefined);
  assert.ok(app.find((node) => node.type === "figcaption"));
  image.props.onError();
  app.render();
  assert.equal(app.find((node) => node.type === "img"), undefined);
  assert.ok(app.find((node) => node.props?.role === "status"));
  app.find((node) => node.type === "button" && node.props.children.includes("Reintentar animación")).props.onClick();
  app.render();
  assert.ok(app.find((node) => node.type === "img"));
});

test("GIF preview rejects missing, external and traversal paths", () => {
  for (const gif_path of [undefined, "https://other.example/a.gif", "videos/../a.gif", "videos/a.svg"]) {
    const record = { name: "Curl", gif_path };
    assert.equal(exerciseLibrary.exerciseGifUrl(record), "");
    const app = editor({ record }, {}, "ExerciseAnimation");
    assert.equal(app.find((node) => node.type === "img"), undefined);
    assert.equal(app.find((node) => node.type === "button"), undefined);
  }
});

test("shared media validation accepts independent local paths and rejects unsafe or unsupported values", () => {
  for (const media of [{ animationUrl }, { imageUrl }, { animationUrl, imageUrl }]) assert.equal(exerciseMedia.isValidExerciseMedia(media), true);
  assert.equal(exerciseMedia.animationUrlPattern.test(animationUrl), true);
  assert.equal(exerciseMedia.imageUrlPattern.test(imageUrl), true);
  for (const extension of ["png", "jpg", "jpeg", "webp"]) assert.equal(exerciseMedia.isValidImageUrl(`/exercise-media/images/a.${extension}`), true);
  const invalid = [undefined, null, "", 1, {}, [], "https://evil.example/a.gif", "//evil.example/a.gif", "data:image/gif;base64,abc",
    "/exercise-media/videos/../a.gif", "/exercise-media/videos/%61.gif", "/exercise-media/videos/a.gif?x=1", "/exercise-media/videos/a.gif#x",
    "/exercise-media/videos/a.mp4", "/exercise-media/videos/a.webm", "/exercise-media/videos/a.svg", "/exercise-media/videos/a.GIF",
    "/exercise-media/videos/a\\b.gif", `/exercise-media/videos/${"a".repeat(512)}.gif`];
  for (const value of invalid) {
    assert.equal(exerciseMedia.isValidAnimationUrl(value), false, `animation: ${String(value)}`);
    assert.equal(exerciseMedia.isValidExerciseMedia({ animationUrl: value }), false);
  }
  for (const value of [...invalid, animationUrl, "/exercise-media/images/a.gif", `/exercise-media/images/${"a".repeat(512)}.png`]) {
    assert.equal(exerciseMedia.isValidImageUrl(value), false, `image: ${String(value)}`);
  }
  for (const media of [undefined, null, {}, [], "media", { animationUrl, extra: true }, { imageUrl, animationUrl: null }, { gif_path: "videos/a.gif" }]) {
    assert.equal(exerciseMedia.isValidExerciseMedia(media), false);
  }
  assert.equal(exerciseMedia.isValidAnimationUrl(`/exercise-media/videos/${"a".repeat(485)}.gif`), true);
  assert.equal(exerciseMedia.isValidAnimationUrl(`/exercise-media/videos/${"a".repeat(486)}.gif`), false);
});

test("direct animation URLs validate before rendering and reset load errors when the URL changes", () => {
  const props = { url: animationUrl, name: "Prescribed name" };
  const app = editor(props, {}, "ExerciseAnimation");
  assert.equal(app.find((node) => node.type === "img").props.alt, "Demostración de Prescribed name");
  app.find((node) => node.type === "img").props.onError(); app.render();
  assert.ok(app.find((node) => node.props?.role === "status"));
  props.url = otherAnimationUrl; app.render(); app.render();
  assert.equal(app.find((node) => node.type === "img").props.src, otherAnimationUrl);
  assert.equal(app.find((node) => node.props?.role === "status"), undefined);
  for (const url of ["https://evil.example/a.gif", "/exercise-media/videos/../a.gif", imageUrl, ""]) {
    props.url = url; app.render();
    assert.equal(app.find((node) => node.type === "img"), undefined);
  }
});

test("student demonstrations open only on demand, do not load the catalog and preserve execution controls", async () => {
  const plan = mediaPlan();
  plan.weeks[0].days[0].exercises[0].description = "Long prescribed description. ".repeat(20);
  plan.weeks[0].days[0].exercises[1].media = { imageUrl };
  plan.weeks[0].days[0].exercises[2].media = { animationUrl: "https://evil.example/a.gif" };
  let catalogLoads = 0;
  const app = editor({ plan, initialExecution: { "1:10:11": { sets: "7", studentComment: "Keep this" } }, initialSessionDates: { "1:10": "2026-12-01" }, token: "student" }, {
    loadExerciseLibrary: async () => { catalogLoads++; throw new Error("Student must not request the catalog"); },
  }, "StudentSummaryView");
  const row = (id) => app.find((node) => node.type === "tr" && node.props.key === id);
  assert.equal(app.find((node) => node.type === app.componentType("ExerciseDemonstration")), undefined);
  assert.equal(app.find((node) => node.type === "img"), undefined);
  for (const id of [12, 13]) assert.equal(app.find((node) => node.type === "button" && node.props["aria-label"] === "Ver demostración", row(id)), undefined);
  const playButton = textButton(app, "Ver demostración");
  assert.equal(playButton.props.title, "Ver demostración");
  assert.equal(playButton.props.children.includes("Ver demostración"), false);
  assert.equal(playButton.props.children[0].props["aria-hidden"], "true");
  const description = app.find((node) => node.type === app.componentType("StudentExerciseDescription"), row(11));
  assert.equal(description.props.description, plan.weeks[0].days[0].exercises[0].description);
  pressText(app, "Ver demostración");
  const demonstration = app.find((node) => node.type === app.componentType("ExerciseDemonstration"));
  assert.equal(demonstration.props.url, animationUrl);
  assert.equal(demonstration.props.name, "Ejercicio 11");
  assert.equal(app.find((node) => node.type === app.componentType("ExerciseLibrary")), undefined);
  demonstration.props.onClose(); app.render();
  assert.equal(app.find((node) => node.type === app.componentType("ExerciseDemonstration")), undefined);
  app.find((node) => node.type === "button" && node.props.title === "Registrar Ejercicio 11 en la semana 1").props.onClick(); app.render();
  assert.equal(app.find((node) => node.type === "input" && node.props.placeholder === "Series").props.value, "7");
  assert.equal(app.find((node) => node.type === "textarea").props.value, "Keep this");
  pressText(app, "Cancelar");
  pressText(app, "Ver demostración");
  assert.ok(app.find((node) => node.type === app.componentType("ExerciseDemonstration")));
  await app.flush();
  assert.equal(catalogLoads, 0);
  assert.equal(app.requests.length, 0);
});

test("demonstration dialog supports visible close, Escape, attribution and safe focus restoration", () => {
  for (const isConnected of [true, false]) {
    const events = [];
    let closes = 0;
    const dialog = { open: false, showModal() { this.open = true; events.push("open"); }, close() { this.open = false; events.push("close"); } };
    const app = editor({ url: animationUrl, name: "Prescribed name", onClose: () => closes++ }, {
      activeElement: { isConnected, focus: () => events.push("restore") },
      mountRefs(tree) {
        tree.props.ref.current = dialog;
        const button = tree.props.children[0].props.children.find((node) => node?.type === "button");
        button.props.ref.current = { focus: () => events.push("focus-close") };
      },
    }, "ExerciseDemonstration");
    assert.deepEqual(events, ["open", "focus-close"]);
    const element = app.find((node) => node.type === "dialog");
    assert.ok(app.find((node) => node.props.id === element.props["aria-labelledby"]));
    assert.equal(app.find((node) => node.type === app.componentType("ExerciseAnimation")).props.url, animationUrl);
    assert.ok(app.find((node) => node.type === "a" && node.props.href === exerciseLibrary.libraryLicenseUrl));
    element.props.onCancel({ preventDefault: () => events.push("prevent-cancel") });
    assert.equal(closes, 1);
    pressText(app, "Cerrar demostración");
    assert.equal(closes, 2);
    app.unmount();
    assert.deepEqual(events, ["open", "focus-close", "prevent-cancel", "close", ...(isConnected ? ["restore"] : [])]);
  }
});

test("catalog loader is lazy, shares requests, retries failures and caches success", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  const catalog = [{ id: "1", name: "Curl", category: "upper arms", equipment: "barbell", target: "biceps", description: "Flexiona los brazos." }];
  try {
    globalThis.fetch = async () => {
      calls++;
      if (calls === 1) return { ok: false };
      if (calls === 2) return { ok: true, json: async () => ({ invalid: true }) };
      return { ok: true, json: async () => catalog };
    };
    const library = await import(`./exercise-library.js?loader-test`);
    assert.equal(calls, 0);
    const first = library.loadExerciseLibrary();
    assert.equal(first, library.loadExerciseLibrary());
    await assert.rejects(first, /cargar/);
    await assert.rejects(library.loadExerciseLibrary(), /formato/);
    assert.equal(await library.loadExerciseLibrary(), catalog);
    assert.equal(await library.loadExerciseLibrary(), catalog);
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
