import crypto from "node:crypto";
import express from "express";
import { prescriptionRevision } from "./revision.js";
import { isValidExerciseMedia } from "../src/exercise-media.js";

const token = () => crypto.randomBytes(9).toString("base64url").slice(0, 12);
const cleanPlan = (plan) => {
  // The API receives the public schema, but accept the editor's normalized
  // shape as well so a stale client cannot invalidate an otherwise valid plan.
  if (plan?.version === 2 && Array.isArray(plan.weeks) && !Array.isArray(plan.sessions)) {
    for (const week of plan.weeks) for (const day of week.days || []) for (const exercise of day.exercises || []) {
      if (Object.hasOwn(exercise, "media") && !isValidExerciseMedia(exercise.media)) throw new Error("Medios de ejercicio invalidos");
    }
    const firstWeek = plan.weeks[0];
    plan = {
      version: 2,
      name: plan.name || "",
      student: plan.student || "",
      studentProfile: plan.studentProfile || {},
      startDate: plan.startDate || "",
      generalNotes: plan.generalNotes || "",
      sessions: (firstWeek?.days || []).map((day, index) => ({
        id: day.id,
        name: day.name || `Sesión ${index + 1}`,
        exercises: (day.exercises || []).map((exercise, exerciseIndex) => ({
          id: exercise.id,
          name: exercise.name || "Nuevo ejercicio",
          description: exercise.description || "",
          type: exercise.type || "strength",
          ...(Object.hasOwn(exercise, "media") ? { media: exercise.media } : {}),
          order: exerciseIndex + 1,
          plan: plan.weeks.map((week) => {
            const { media, ...dose } = week.days?.find((item) => item.id === day.id)?.exercises?.find((item) => item.id === exercise.id) || {};
            return { week: week.number, ...dose };
          }),
        })),
      })),
    };
  }
  if (!plan || plan.version !== 2 || !Array.isArray(plan.sessions) || !plan.sessions.length)
    throw new Error("El plan no tiene un formato válido");
  for (const session of plan.sessions) {
    if (!Number.isInteger(session.id) || !Array.isArray(session.exercises)) throw new Error("Sesión inválida");
    for (const exercise of session.exercises) {
      if (!Number.isInteger(exercise.id) || !exercise.name || !Array.isArray(exercise.plan)) throw new Error("Ejercicio inválido");
      if (Object.hasOwn(exercise, "media") && !isValidExerciseMedia(exercise.media)) throw new Error("Medios de ejercicio invalidos");
      if (exercise.plan.some((dose) => dose && Object.hasOwn(dose, "media"))) throw new Error("Los medios no pertenecen a la dosis semanal");
    }
  }
  return structuredClone(plan);
};
const executionKey = (week, session, exercise) => `${week}:${session}:${exercise}`;
const publicDocument = (doc, includeStudentToken = false) => ({
  id: String(doc._id),
  prescribedPlan: doc.prescribedPlan,
  prescriptionRevision: prescriptionRevision(doc.prescribedPlan),
  execution: doc.execution || {},
  sessionDates: doc.sessionDates || {},
  sharedAt: doc.sharedAt || doc.createdAt,
  updatedAt: doc.updatedAt,
  ...(includeStudentToken && doc.studentToken ? { studentToken: doc.studentToken } : {}),
});

export function createPlansRouter({ getPlans }) {
const app = express.Router();
const findByToken = async (field, value) => getPlans().findOne({ [field]: value });
const findPlanAccess = async (value) => {
  const doc = await getPlans().findOne({ $or: [{ studentToken: value }, { prescriberToken: value }] });
  if (!doc) return null;
  return { doc, role: doc.prescriberToken === value ? "prescriber" : "student" };
};

app.get("/api/plans/access/:token", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const access = await findPlanAccess(req.params.token);
  if (!access) return res.status(404).json({ error: "Enlace no válido" });
  res.json({ ...publicDocument(access.doc, access.role === "prescriber"), role: access.role });
});

app.post("/api/plans", async (req, res) => {
  try {
    const plans = getPlans();
    if (!plans) return res.status(503).json({ error: "MongoDB no está configurado" });
    const prescribedPlan = cleanPlan(req.body);
    const studentToken = token();
    const prescriberToken = token();
    const now = new Date();
    const result = await plans.insertOne({
      studentToken,
      prescriberToken,
      prescribedPlan, execution: {}, sessionDates: {}, sharedAt: now, createdAt: now, updatedAt: now,
    });
    res.status(201).json({ id: String(result.insertedId), studentToken, prescriberToken, prescriptionRevision: prescriptionRevision(prescribedPlan) });
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.get("/api/student/plans/:token", async (req, res) => {
  const doc = await findByToken("studentToken", req.params.token);
  if (!doc) return res.status(404).json({ error: "Enlace no válido" });
  res.json(publicDocument(doc, true));
});
app.get("/api/prescriber/plans/:token", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const doc = await findByToken("prescriberToken", req.params.token);
  if (!doc) return res.status(404).json({ error: "Enlace no válido" });
  res.json(publicDocument(doc, true));
});
app.put("/api/plans/:id/prescription", async (req, res) => {
  const doc = await findByToken("prescriberToken", req.headers.authorization?.replace(/^Bearer\s+/i, "") || "");
  if (!doc || String(doc._id) !== req.params.id) return res.status(401).json({ error: "No autorizado" });
  const expectedRevision = req.get("If-Match");
  if (expectedRevision === undefined) return res.status(428).json({ error: "Se requiere If-Match con la revision de prescripcion" });
  if (!/^[a-f0-9]{64}$/.test(expectedRevision) || expectedRevision !== prescriptionRevision(doc.prescribedPlan)) {
    return res.status(409).json({ error: "La prescripcion cambio; vuelve a leer el plan" });
  }
  try {
    const prescribedPlan = cleanPlan(req.body);
    const allowed = new Set(prescribedPlan.sessions.flatMap((s) => s.exercises.flatMap((e) => e.plan.map((p) => executionKey(p.week, s.id, e.id)))));
    const execution = Object.fromEntries(Object.entries(doc.execution || {}).filter(([key]) => allowed.has(key)));
    // Guard both values read above: filtering execution must not overwrite a student's concurrent write.
    const filter = { _id: doc._id, prescriberToken: doc.prescriberToken };
    for (const field of ["prescribedPlan", "execution"]) {
      filter[field] = Object.hasOwn(doc, field) ? { $eq: doc[field], $exists: true } : { $exists: false };
    }
    const result = await getPlans().updateOne(filter, { $set: { prescribedPlan, execution, updatedAt: new Date() } });
    if (!result.matchedCount) return res.status(409).json({ error: "El plan o sus registros cambiaron; vuelve a leer el plan" });
    res.json({ ok: true, prescriptionRevision: prescriptionRevision(prescribedPlan) });
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.patch("/api/student/plans/:token/execution", async (req, res) => {
  const doc = await findByToken("studentToken", req.params.token);
  if (!doc) return res.status(404).json({ error: "Enlace no válido" });
  const { week, session, exercise, values, sessionDate } = req.body;
  if (!Number.isInteger(week) || !Number.isInteger(session) || !Number.isInteger(exercise) || !values || typeof values !== "object")
    return res.status(400).json({ error: "Ejecución inválida" });
  const allowed = ["sets", "reps", "load", "metric", "intensity", "studentComment"];
  const clean = Object.fromEntries(Object.entries(values).filter(([key]) => allowed.includes(key)));
  const key = executionKey(week, session, exercise);
  const savedExecution = { ...clean, updatedAt: new Date() };
  const sessionDateKey = `${week}:${session}`;
  const dateUpdate = sessionDate === undefined
    ? {}
    : sessionDate
      ? { [`sessionDates.${sessionDateKey}`]: sessionDate }
      : { [`sessionDates.${sessionDateKey}`]: "" };
  const result = await getPlans().updateOne(
    { _id: doc._id },
    { $set: { [`execution.${key}`]: savedExecution, ...dateUpdate, updatedAt: new Date() } },
  );
  if (!result.matchedCount) return res.status(404).json({ error: "Plan no encontrado" });
  res.json({ ok: true, key, execution: savedExecution, sessionDate: sessionDate || "" });
});
app.patch("/api/student/plans/:token/session-date", async (req, res) => {
  const doc = await findByToken("studentToken", req.params.token);
  if (!doc) return res.status(404).json({ error: "Enlace no válido" });
  const { week, session, sessionDate } = req.body;
  if (!Number.isInteger(week) || !Number.isInteger(session) || (sessionDate && !/^\d{4}-\d{2}-\d{2}$/.test(sessionDate)))
    return res.status(400).json({ error: "Fecha de sesión inválida" });
  const key = `${week}:${session}`;
  const update = sessionDate
    ? { $set: { [`sessionDates.${key}`]: sessionDate, updatedAt: new Date() } }
    : { $unset: { [`sessionDates.${key}`]: "" }, $set: { updatedAt: new Date() } };
  await getPlans().updateOne({ _id: doc._id }, update);
  res.json({ ok: true, sessionDate: sessionDate || "" });
});
app.post("/api/student/plans/:token/execution/reset", async (req, res) => {
  const doc = await findByToken("studentToken", req.params.token);
  if (!doc) return res.status(404).json({ error: "Enlace no válido" });
  const { week, session, exercise } = req.body;
  const key = executionKey(week, session, exercise);
  await getPlans().updateOne({ _id: doc._id }, { $unset: { [`execution.${key}`]: "" }, $set: { updatedAt: new Date() } });
  res.json({ ok: true, key });
});
app.post("/api/plans/:id/execution/reset", async (req, res) => {
  const doc = await findByToken("prescriberToken", req.headers.authorization?.replace(/^Bearer\s+/i, "") || "");
  if (!doc || String(doc._id) !== req.params.id) return res.status(401).json({ error: "No autorizado" });
  const { week, session, exercise } = req.body;
  const key = executionKey(week, session, exercise);
  await getPlans().updateOne({ _id: doc._id }, { $unset: { [`execution.${key}`]: "" }, $set: { updatedAt: new Date() } });
  res.json({ ok: true, key });
});

return app;
}
