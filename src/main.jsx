import React, { useEffect, useEffectEvent, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import { isValidAnimationUrl, isValidExerciseMedia } from "./exercise-media.js";
import {
  publishPlan,
  updatePrescription,
  getStudentPlan,
  getPrescriberPlan,
  getAdminSession,
  loginAdmin,
  logoutAdmin,
  getAdminPlans,
  deleteAdminPlan,
  saveExecution,
  resetExecution,
  resetPrescriberExecution,
  saveSessionDate as saveSessionDateApi,
} from "./api";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Copy,
  Dumbbell,
  FileText,
  Flame,
  GripVertical,
  Menu,
  Play,
  Pencil,
  Plus,
  Search,
  Settings2,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import "./styles.css";
import { loadExerciseLibrary, filterLibrary, libraryLabel, libraryLicenseUrl, exerciseGifUrl } from "./exercise-library.js";

// Persistencia desactivada temporalmente. Para reactivarla, descomenta los bloques marcados.
const STORAGE_KEY = "exeplanner-plan-v2";
let nextEntityId = 0;
const makeId = () => ++nextEntityId;
const getBmiInterpretation = (value) => {
  if (!value) return "";
  return Number(value) < 18.5
    ? "Bajo peso"
    : Number(value) < 25
      ? "Normal"
      : Number(value) < 30
        ? "Sobrepeso"
        : "Obesidad";
};
const syncNextEntityId = (value) => {
  const ids = [
    ...value.weeks.flatMap((week) => [
      week.id,
      ...week.days.flatMap((day) => [
        day.id,
        ...day.exercises.map((exercise) => exercise.id),
      ]),
    ]),
  ].filter(Number.isInteger);
  nextEntityId = Math.max(nextEntityId, ...ids, 0);
};
const makeExercise = (name = "Nuevo ejercicio", type = "strength") => ({
  id: makeId(),
  name,
  description: "",
  type,
  sets: "",
  reps: "",
  load: "",
  rest: "60",
  metric: "",
  intensity: "",
  notes: "",
});
const makeDay = (number, name = `Día ${number}`) => ({
  id: makeId(),
  name,
  exercises: [makeExercise()],
});
const makeWeek = (number, days = 3) => ({
  id: makeId(),
  number,
  days: Array.from({ length: days }, (_, i) => makeDay(i + 1)),
});
const cloneWeekContent = (source, target) => ({
  ...target,
  days: source.days.map((day) => ({
    ...day,
    exercises: day.exercises.map((exercise) => ({
      ...exercise,
    })),
  })),
});
const firstWeek = makeWeek(1, 1);
const initialPlan = {
  version: 2,
  name: "",
  student: "",
  studentProfile: {
    age: "",
    sex: "",
    weight: "",
    height: "",
    bodyFat: "",
    injuries: "",
    medicalNotes: "",
    caseDescription: "",
    goal: "",
  },
  startDate: new Date().toISOString().slice(0, 10),
  generalNotes: "",
  weeks: [firstWeek],
};
const normalizePlan = (value) => {
  const sessions = value.sessions;
  const weekNumbers = Array.from(
    new Set(
      sessions.flatMap((session) =>
        session.exercises.flatMap((exercise) =>
          (exercise.plan || []).map((item) => Number(item.week)),
        ),
      ),
    ),
  ).filter(Boolean).sort((a, b) => a - b);
  const weeks = (weekNumbers.length ? weekNumbers : [1]).map((number) => ({
    id: makeId(),
    number,
    days: sessions.map((session, sessionIndex) => {
      return {
        id: session.id,
        name: session.name || `Día ${sessionIndex + 1}`,
        exercises: session.exercises.map((definition) => ({
          ...definition,
          ...(definition.plan?.find((item) => Number(item.week) === number) || {}),
          id: definition.id,
          name: definition.name || "Nuevo ejercicio",
          type: definition.type || "strength",
        })),
      };
    }),
  }));
  return {
    ...value,
    version: 2,
    studentProfile: {
      age: "",
      sex: "",
      weight: "",
      height: "",
      bodyFat: "",
      injuries: "",
      medicalNotes: "",
      caseDescription: "",
      goal: "",
      ...(value.studentProfile || {}),
    },
    weeks,
  };
};
const toSchemaPlan = (value) => {
  const firstWeek = value.weeks[0];
  const sessions = (firstWeek?.days || []).map((day, dayIndex) => ({
    id: day.id,
    name: day.name || `Día ${dayIndex + 1}`,
    exercises: day.exercises.map((exercise, exerciseIndex) => ({
      id: exercise.id,
      name: exercise.name,
      description: exercise.description || "",
      ...(exercise.media ? { media: { ...exercise.media } } : {}),
      type: exercise.type || "strength",
      order: exerciseIndex + 1,
      plan: value.weeks.map((week) => {
        const weeklyExercise = week.days
          .find((item) => item.id === day.id)
          ?.exercises.find((item) => item.id === exercise.id) || {};
        return {
          week: week.number,
          sets: weeklyExercise.sets || "",
          reps: weeklyExercise.reps || "",
          load: weeklyExercise.load || "",
          rest: weeklyExercise.rest || "",
          metric: weeklyExercise.metric || "",
          intensity: weeklyExercise.intensity || "",
          ...(weeklyExercise.notes ? { notes: weeklyExercise.notes } : {}),
        };
      }),
    })),
  }));
  return {
    version: 2,
    name: value.name || "",
    student: value.student || "",
    studentProfile: value.studentProfile,
    startDate: value.startDate || "",
    generalNotes: value.generalNotes || "",
    sessions,
  };
};

const sharedExerciseDetails = (exercise) =>
  exercise.type === "strength"
    ? [
        `${exercise.sets || "-"} x ${exercise.reps || "-"}`,
        exercise.load && `Carga: ${exercise.load}`,
      ].filter(Boolean)
    : [exercise.metric, exercise.intensity].filter(Boolean);

const formatSharedDate = (value) => {
  if (!value) return "Sin especificar";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Sin especificar"
    : date.toLocaleString("es-ES", {
        dateStyle: "medium",
        timeStyle: "short",
      });
};
const formatChileDate = (value) => {
  if (!value) return "Sin fecha";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime())
    ? "Sin fecha"
    : date.toLocaleDateString("es-CL", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
};

const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>()\[\]{}]+|\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63})(?:\/[^\s<>()\[\]{}]*)?/gi;
const TRAILING_URL_PUNCTUATION = /[.,;:!?]+$/;
const tokenizeUrls = (value) => {
  const text = String(value || "");
  const segments = [];
  let lastIndex = 0;
  URL_PATTERN.lastIndex = 0;
  let match;
  while ((match = URL_PATTERN.exec(text))) {
    const rawUrl = match[0];
    const displayedUrl = rawUrl.replace(TRAILING_URL_PUNCTUATION, "");
    const url = /^https?:\/\//i.test(displayedUrl)
      ? displayedUrl
      : `https://${displayedUrl}`;
    if (!displayedUrl) continue;
    if (match.index > lastIndex) segments.push({ text: text.slice(lastIndex, match.index) });
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        segments.push({ text: displayedUrl, url });
      } else {
        segments.push({ text: rawUrl });
      }
    } catch {
      segments.push({ text: rawUrl });
    }
    const trailing = rawUrl.slice(displayedUrl.length);
    if (trailing) segments.push({ text: trailing });
    lastIndex = match.index + rawUrl.length;
  }
  if (lastIndex < text.length) segments.push({ text: text.slice(lastIndex) });
  return segments.length ? segments : [{ text }];
};

function LinkifiedText({ children }) {
  return tokenizeUrls(children).map((segment, index) =>
    segment.url ? <a className="linkified-url" href={segment.url} key={`${segment.url}-${index}`} rel="noreferrer" target="_blank">{segment.text}</a>
      : <React.Fragment key={`text-${index}`}>{segment.text}</React.Fragment>,
  );
}

function StudentExerciseDescription({ description }) {
  const [expanded, setExpanded] = useState(false);
  const text = description || "";
  const isLong = text.length > 180;
  const preview = isLong ? `${text.slice(0, 180).replace(/\s+\S*$/, "").trimEnd()}...` : text;
  if (!text) return null;
  return <small className="comparison-exercise-description">
    <LinkifiedText>{expanded ? text : preview}</LinkifiedText>
    {isLong && <button type="button" className="description-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? "Ver menos" : "Ver descripción completa"}</button>}
  </small>;
}

function SummaryExerciseValues({ exercise }) {
  return <>
    {sharedExerciseDetails(exercise).map((detail, index) =>
      index === 0 ? <strong key={`${detail}-${index}`}>{detail}</strong>
        : detail.startsWith("Carga:") ? <span className="comparison-load" key={`${detail}-${index}`}><small>Carga:</small><strong className="load-value">{detail.slice(6).trim()}</strong></span>
        : <small key={`${detail}-${index}`}>{detail}</small>,
    )}
  </>;
}

function SharedPlanView({ mode, token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState("");
  useEffect(() => {
    (mode === "student" ? getStudentPlan(token) : getPrescriberPlan(token))
      .then(setData)
      .catch((err) => setError(err.message));
  }, [mode, token]);

  if (error) return <div className="shared-page"><h1>Enlace no disponible</h1><p>{error}</p></div>;
  if (!data) return null;

  if (mode === "prescriber") {
    return <PrescriberPlanApp data={data} />;
  }

  const plan = normalizePlan(data.prescribedPlan);
  return <StudentSummaryView plan={plan} initialExecution={data.execution || {}} initialSessionDates={data.sessionDates || {}} sharedAt={data.sharedAt} token={token} />;
}

function PlanAccessView({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    getPrescriberPlan(token).then(setData).catch((err) => setError(err.message));
  }, [token]);
  if (error) return <div className="shared-page"><h1>Enlace no disponible</h1><p>{error}</p></div>;
  if (!data) return null;
  return <PrescriberPlanApp data={data} />;
}

function StudentSummaryView({ plan, initialExecution, initialSessionDates, sharedAt, token }) {
  const [demonstration, setDemonstration] = useState(null);
  const [execution, setExecution] = useState(initialExecution);
  const [sessionDates, setSessionDates] = useState(initialSessionDates);
  const [saving, setSaving] = useState("");
  const [editing, setEditing] = useState("");
  const [draft, setDraft] = useState({});
  const sessions = plan.weeks[0]?.days || [];
  const [selectedSessionId, setSelectedSessionId] = useState("all");
  const [selectedWeekNumber, setSelectedWeekNumber] = useState("all");
  const [editingSessionDate, setEditingSessionDate] = useState("");
  const [sessionDateDraft, setSessionDateDraft] = useState("");
  const formattedStartDate = plan.startDate
    ? new Date(`${plan.startDate}T12:00:00`).toLocaleDateString("es-ES")
    : "Sin especificar";
  const save = async (week, session, exercise) => {
    const key = `${week}:${session}:${exercise}`;
    setSaving(key);
    try {
      const result = await saveExecution(token, { week, session, exercise, values: draft });
      setExecution((current) => ({ ...current, [key]: result.execution }));
      setEditing("");
    } finally {
      setSaving("");
    }
  };
  const saveSessionDate = async (week, session, sessionDate) => {
    const key = `${week}:${session}`;
    try {
      const result = await saveSessionDateApi(token, { week, session, sessionDate });
      setSessionDates((current) => ({ ...current, [key]: result.sessionDate }));
      setEditingSessionDate("");
    } catch {
      // The regular execution error remains visible when saving an exercise.
    }
  };
  const reset = async (week, session, exercise) => {
    const key = `${week}:${session}:${exercise}`;
    await resetExecution(token, { week, session, exercise });
    setExecution((current) => { const next = { ...current }; delete next[key]; return next; });
    setEditing("");
  };
  const startEditing = (key, exercise) => {
    setDraft({
      sets: execution[key]?.sets ?? exercise.sets ?? "",
      reps: execution[key]?.reps ?? exercise.reps ?? "",
      load: execution[key]?.load ?? exercise.load ?? "",
      metric: execution[key]?.metric ?? exercise.metric ?? "",
      intensity: execution[key]?.intensity ?? exercise.intensity ?? "",
      studentComment: execution[key]?.studentComment ?? "",
    });
    setEditing(key);
  };
  return <div className="app-shell student-plan-shell">
    <main className="main-content">
      <header className="topbar student-topbar"><div className="brand"><div className="brand-mark"><Activity size={20} /></div><span>exe<span>planner</span></span></div><span>Registro de entrenamiento</span></header>
       <div className="page-wrap">
         <section className="page-heading student-page-heading"><div className="student-hero"><span className="student-hero-eyebrow">Plan de entrenamiento para</span><h1 className="student-hero-name">{plan.student || "Estudiante"}</h1><p className="student-hero-plan">{plan.name || "Planificación"}</p></div><div className="student-plan-actions"><div className="student-plan-dates"><div className="student-start-date"><span>FECHA DE INICIO</span><strong>{formattedStartDate}</strong></div></div><App initialPlan={plan} serverPlan={toSchemaPlan(plan)} sharedEditor studentUrl={window.location.href} pdfOnly /></div></section>
         <details className="student-help">
           <summary><CircleHelp size={15} /> ¿Cómo funciona esta página?</summary>
           <div className="student-help-body">
             <p>Esta es tu planificación de entrenamiento. Aquí registras lo que <strong>realmente hiciste</strong> en cada sesión, comparas tus resultados con lo prescrito y llevas un seguimiento semana a semana. Tu entrenador verá automáticamente los cambios.</p>
             <ul>
               <li><strong>Registrar tu ejecución:</strong> pulsa cualquier celda de la tabla para anotar las series, repeticiones y carga (fuerza) o el tiempo/distancia e intensidad (cardio o movilidad) que realizaste. Los campos se rellenan con la prescripción para que solo modifiques lo que cambió.</li>
               <li><strong>Comparar prescrito vs. realizado:</strong> una vez guardado, la celda muestra ambos valores lado a lado (prescrito tachado y realizado resaltado) para que veas tu progresión de un vistazo.</li>
               <li><strong>Comentar un ejercicio:</strong> en el formulario de edición puedes añadir una nota (por ejemplo, cómo te sentiste o si hubo molestias) que quedará visible junto al ejercicio.</li>
               <li><strong>Volver a la prescripción:</strong> si te equivocaste o quieres empezar de nuevo, usa «Volver a prescrita» para borrar tu registro de ese ejercicio.</li>
               <li><strong>Fecha de cada sesión:</strong> bajo cada columna de semana hay una fecha. Púlsala para indicar el día real en que entrenaste esa sesión.</li>
               <li><strong>Filtrar por sesión o semana:</strong> usa los selectores para concentrarte en una sesión o semana concreta y pulsa «Mostrar todo» para volver a la vista completa.</li>
               <li><strong>Descargar el plan:</strong> con el botón «Descargar PDF» te llevas una copia imprimible del plan completo.</li>
             </ul>
             <p className="student-help-note">Tus cambios se guardan automáticamente al pulsar «Guardar» y solo tú puedes editarlos con tu enlace privado.</p>
           </div>
         </details>
         {plan.generalNotes?.trim() && <section className="student-general-notes"><h2>Comentario general</h2><p><LinkifiedText>{plan.generalNotes}</LinkifiedText></p></section>}
         <section className="student-summary-filters" aria-label="Filtros del resumen">
          <label>SESIÓN<select value={selectedSessionId} onChange={(event) => setSelectedSessionId(event.target.value)}><option value="all">Todas las sesiones</option>{sessions.map((session, index) => <option key={session.id} value={String(session.id)}>Sesión {String(index + 1).padStart(2, "0")} · {session.name}</option>)}</select></label>
          <label>SEMANA<select value={selectedWeekNumber} onChange={(event) => setSelectedWeekNumber(event.target.value)}><option value="all">Todas las semanas</option>{plan.weeks.map((week) => <option key={week.id} value={String(week.number)}>Semana {String(week.number).padStart(2, "0")}</option>)}</select></label>
          {(selectedSessionId !== "all" || selectedWeekNumber !== "all") && <button className="summary-filter-reset" onClick={() => { setSelectedSessionId("all"); setSelectedWeekNumber("all"); }}>Mostrar todo</button>}
        </section>
      <section className={`comparison-section ${selectedWeekNumber !== "all" ? "single-week-summary" : ""}`}><div className="comparison-heading"><div><h2>Resumen por semanas</h2><p>Compara la progresión de cada ejercicio a lo largo del plan.</p></div></div>
      {sessions.filter((session) => selectedSessionId === "all" || String(session.id) === selectedSessionId).map((session, sessionIndex) => <section className="comparison-card shared-summary-card" key={session.id}><div className="comparison-title"><span className="comparison-day-number">{String(sessions.indexOf(session) + 1).padStart(2, "0")}</span><h3>{session.name || `Sesión ${sessions.indexOf(session) + 1}`}</h3></div><div className="comparison-table-wrap"><table className="comparison-table"><thead><tr><th>Ejercicio</th>{plan.weeks.filter((week) => selectedWeekNumber === "all" || String(week.number) === selectedWeekNumber).map((week) => { const dateKey = `${week.number}:${session.id}`; const isEditingDate = editingSessionDate === dateKey; return <th key={week.id}>Semana {String(week.number).padStart(2, "0")}<div className="student-session-date">{isEditingDate ? <div className="session-date-editor"><input lang="es-CL" aria-label="Fecha de sesión" type="date" value={sessionDateDraft} onChange={(event) => setSessionDateDraft(event.target.value)} /><button type="button" onClick={() => saveSessionDate(week.number, session.id, sessionDateDraft)}>Guardar</button><button type="button" onClick={() => setEditingSessionDate("")}>Cancelar</button></div> : <button type="button" className="session-date-display" onClick={() => { setEditingSessionDate(dateKey); setSessionDateDraft(sessionDates[dateKey] || ""); }}>{formatChileDate(sessionDates[dateKey])}</button>}</div></th>; })}</tr></thead><tbody>{session.exercises.map((baseExercise) => <tr key={baseExercise.id}><th><span>{baseExercise.name}</span><StudentExerciseDescription description={baseExercise.description} />
        {isValidAnimationUrl(baseExercise.media?.animationUrl) && <button type="button" className="demonstration-trigger" title="Ver demostración" aria-label="Ver demostración" onClick={() => setDemonstration({ url: baseExercise.media.animationUrl, name: baseExercise.name })}><Play size={14} aria-hidden="true" /></button>}
      </th>{plan.weeks.filter((week) => selectedWeekNumber === "all" || String(week.number) === selectedWeekNumber).map((week) => {
        const exercise = week.days?.[sessionIndex]?.exercises?.find((item) => item.id === baseExercise.id) || baseExercise;
        const key = `${week.number}:${session.id}:${exercise.id}`;
        const actual = execution[key];
        const displayedExercise = actual ? { ...exercise, ...actual } : exercise;
        const isEditing = editing === key;
        return <td
          key={week.id}
          className="student-summary-cell"
        >
          {!isEditing ? <>
            <button className="comparison-exercise-link" onClick={() => startEditing(key, exercise)} title={`Registrar ${exercise.name} en la semana ${week.number}`}>
              {actual ? <>
                <div className="student-value-comparison">
                <div className="student-original-value">
                  <span className="student-value-label">Prescrito</span>
                  <SummaryExerciseValues exercise={exercise} />
                </div>
                <div className="student-actual-value">
                  <span className="student-value-label">Realizado</span>
                  <SummaryExerciseValues exercise={displayedExercise} />
                  {actual.studentComment && <small className="student-comment"><FileText size={9} /> {actual.studentComment}</small>}
                  {actual.completed && <small className="student-completed-label">Completado</small>}
                </div>
                </div>
              </> : <>
                <SummaryExerciseValues exercise={exercise} />
                {exercise.rest && <small className="student-fixed-detail">Descanso: {exercise.rest} s</small>}
              </>}
            </button>
            <div className="student-notes-row">
              {actual && exercise.rest && <small className="student-fixed-detail">Descanso: {exercise.rest} s</small>}
              {exercise.notes && <small className="comparison-exercise-note"><FileText size={9} /> <LinkifiedText>{exercise.notes}</LinkifiedText></small>}
            </div>
          </> : <div className="student-summary-editor">
            {exercise.type === "strength" ? <>
              <input value={draft.sets} placeholder="Series" onChange={(e) => setDraft((value) => ({ ...value, sets: e.target.value }))} />
              <input value={draft.reps} placeholder="Repeticiones" onChange={(e) => setDraft((value) => ({ ...value, reps: e.target.value }))} />
              <input value={draft.load} placeholder="Carga" onChange={(e) => setDraft((value) => ({ ...value, load: e.target.value }))} />
            </> : <>
              <input value={draft.metric} placeholder={exercise.type === "cardio" ? "Tiempo / distancia" : "Duración / volumen"} onChange={(e) => setDraft((value) => ({ ...value, metric: e.target.value }))} />
              <input value={draft.intensity} placeholder="Intensidad" onChange={(e) => setDraft((value) => ({ ...value, intensity: e.target.value }))} />
            </>}
            <textarea value={draft.studentComment} placeholder="Comentario del estudiante" onChange={(e) => setDraft((value) => ({ ...value, studentComment: e.target.value }))} />
            <div className="student-editor-actions"><button className="summary-save" disabled={saving === key} onClick={() => save(week.number, session.id, exercise.id)}>{saving === key ? "Guardando..." : "Guardar"}</button><button className="summary-cancel" onClick={() => setEditing("")}>Cancelar</button><button className="summary-reset" onClick={() => reset(week.number, session.id, exercise.id)}>Volver a prescrita</button></div>
          </div>}
        </td>;
      })}</tr>)}</tbody></table></div></section>)}
      </section>
      </div>
    </main>
    {demonstration && <ExerciseDemonstration key={demonstration.url} {...demonstration} onClose={() => setDemonstration(null)} />}
  </div>;
}

function PrescriberPlanApp({ data }) {
  const [plan] = useState(() => normalizePlan(data.prescribedPlan));
  const prescriberToken = window.location.pathname.split("/").filter(Boolean).at(-1);
  const studentToken = data.studentToken;
  const studentUrl = studentToken
    ? `${window.location.origin}/s/${encodeURIComponent(studentToken)}`
    : "";
  const prescriberUrl = `${window.location.origin}/p/${encodeURIComponent(prescriberToken)}`;
  return <App initialPlan={plan} serverPlan={data.prescribedPlan} initialRevision={data.prescriptionRevision} initialExecution={data.execution || {}} sharedEditor studentUrl={studentUrl} prescriberUrl={prescriberUrl} sharedAt={data.sharedAt} prescriberToken={prescriberToken} planId={data.id} />;
}

function ReorderHandle({ kind, index, count, name, onMove }) {
  const drag = useRef(null);
  const [dragging, setDragging] = useState(false);
  const finish = (commit) => {
    const current = drag.current;
    if (!current) return;
    current.target?.classList.remove("reorder-drop-target");
    drag.current = null;
    setDragging(false);
    if (commit && current.moved && current.targetIndex !== index) onMove(index, current.targetIndex);
  };
  useEffect(() => () => drag.current?.target?.classList.remove("reorder-drop-target"), []);
  return <button
    type="button"
    className={`reorder-handle ${dragging ? "is-dragging" : ""}`}
    aria-label={`Reordenar ${name}`}
    title="Arrastra para reordenar o usa las teclas de flecha"
    disabled={count < 2}
    onClick={(event) => event.stopPropagation()}
    onPointerDown={(event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      const item = event.currentTarget.closest("[data-reorder-kind]");
      drag.current = { x: event.clientX, y: event.clientY, list: item.parentElement, targetIndex: index, moved: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      const current = drag.current;
      if (!current) return;
      if (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 5) return;
      current.moved = true;
      setDragging(true);
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-reorder-kind]");
      current.target?.classList.remove("reorder-drop-target");
      current.target = null;
      current.targetIndex = index;
      if (target?.dataset.reorderKind === kind && target.parentElement === current.list) {
        current.target = target;
        current.targetIndex = Number(target.dataset.reorderIndex);
        if (current.targetIndex !== index) target.classList.add("reorder-drop-target");
      }
      if (kind === "session") {
        const bounds = current.list.getBoundingClientRect();
        if (event.clientX > bounds.right - 30) current.list.scrollBy(20, 0);
        else if (event.clientX < bounds.left + 30) current.list.scrollBy(-20, 0);
      }
      if (event.clientY > window.innerHeight - 40) window.scrollBy(0, 20);
      else if (event.clientY < 40) window.scrollBy(0, -20);
    }}
    onPointerUp={() => finish(true)}
    onPointerCancel={() => finish(false)}
    onLostPointerCapture={() => finish(false)}
    onKeyDown={(event) => {
      if (event.key === "Escape") { finish(false); return; }
      const keys = kind === "session" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      const targetIndex = index + (event.key === keys[0] ? -1 : 1);
      if (targetIndex >= 0 && targetIndex < count) onMove(index, targetIndex);
    }}
  ><GripVertical size={16} /></button>;
}

function AppRouter() {
  if (/^\/admin\/?$/.test(window.location.pathname)) return <AdminView />;
  if (/^\/library\/?$/.test(window.location.pathname)) return <LibraryView />;
  const planMatch = window.location.pathname.match(/^\/p\/([^/]+)/);
  if (planMatch) return <PlanAccessView token={decodeURIComponent(planMatch[1])} />;
  const studentMatch = window.location.pathname.match(/^\/s\/([^/]+)/);
  if (studentMatch) return <SharedPlanView mode="student" token={decodeURIComponent(studentMatch[1])} />;
  return <App />;
}

function AdminView() {
  const [status, setStatus] = useState("checking");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [deletingId, setDeletingId] = useState(null);
  const [filters, setFilters] = useState({ name: "", student: "" });
  const [sorting, setSorting] = useState({ sortBy: "updatedAt", sortOrder: "desc" });
  const hasFilters = Object.values(filters).some(Boolean);

  useEffect(() => {
    let cancelled = false;
    getAdminSession().then(() => {
      if (!cancelled) setStatus("authenticated");
    }).catch((failure) => {
      if (cancelled) return;
      setStatus("anonymous");
      if (failure.status !== 401) setError(failure.message);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (status !== "authenticated") return;
    let cancelled = false;
    setLoading(true);
    setError("");
    getAdminPlans(page, filters, sorting).then((data) => {
      if (cancelled) return;
      if (page > data.pages && page > 1) { setPage(Math.max(1, data.pages)); return; }
      setResult(data);
    }).catch((failure) => {
      if (cancelled) return;
      setResult(null);
      setError(failure.status === 401 ? "La sesión ha caducado. Inicia sesión de nuevo." : failure.message);
      if (failure.status === 401) setStatus("anonymous");
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [status, page, attempt, filters, sorting]);

  async function signIn(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await loginAdmin(username, password);
      setPage(1);
      setResult(null);
      setStatus("authenticated");
    } catch (failure) { setError(failure.message); }
    finally { setPassword(""); setBusy(false); }
  }

  async function signOut() {
    setBusy(true);
    setError("");
    try {
      await logoutAdmin();
      setResult(null);
      setUsername("");
      setStatus("anonymous");
    } catch (failure) {
      if (failure.status === 401) { setResult(null); setStatus("anonymous"); }
      else setError(failure.message);
    }
    finally { setBusy(false); }
  }

  async function removePlan(plan) {
    if (busy || !window.confirm(`¿Eliminar la planificación "${plan.name || "Sin título"}"${plan.student ? ` de ${plan.student}` : ""}? Se borrarán también las ejecuciones del estudiante y los enlaces dejarán de funcionar. Esta acción no se puede deshacer.`)) return;
    setBusy(true);
    setDeletingId(plan.id);
    setError("");
    try {
      await deleteAdminPlan(plan.id);
      setLoading(true);
      setAttempt((value) => value + 1);
    } catch (failure) {
      setError(failure.status === 401 ? "La sesión ha caducado. Inicia sesión de nuevo." : failure.message);
      if (failure.status === 401) { setResult(null); setStatus("anonymous"); }
    } finally { setBusy(false); setDeletingId(null); }
  }

  function changeFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
    setLoading(true);
  }

  function changeSort(key) {
    setSorting((current) => ({ sortBy: key, sortOrder: current.sortBy === key && current.sortOrder === "desc" ? "asc" : "desc" }));
    setPage(1);
    setLoading(true);
  }

  return <div className="shared-page admin-page">
    <header className="topbar student-topbar">
      <a className="brand topbar-brand" href="/"><div className="brand-mark"><Activity size={20} /></div><span>exe<span>planner</span></span></a>
      <span>Administración</span>
    </header>
    <main>
      <div className="shared-heading">
        <div><h1>{status === "authenticated" ? "Todas las planificaciones" : "Acceso de administrador"}</h1>
          <p>{status === "authenticated" ? "Consulta los planes guardados. Pulsa una columna de fecha para cambiar el orden." : "Utiliza las credenciales de administración configuradas en el servidor."}</p></div>
        {status === "authenticated" && <button className="outline-btn" disabled={busy} onClick={signOut}>{busy && !deletingId ? "Cerrando sesión..." : "Cerrar sesión"}</button>}
      </div>
      {error && <p className="error-banner admin-error" role="alert">{error}</p>}
      {status === "checking" ? <p role="status">Comprobando sesión...</p> : status === "anonymous" ? (
        <form className="admin-login" onSubmit={signIn}>
          <label htmlFor="admin-username">Usuario<input id="admin-username" name="username" autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} disabled={busy} /></label>
          <label htmlFor="admin-password">Contraseña<input id="admin-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} /></label>
          <button className="dark-btn" type="submit" disabled={busy}>{busy ? "Accediendo..." : "Iniciar sesión"}</button>
          <a href="/">Volver al planificador</a>
        </form>
      ) : <>
        <div className="admin-toolbar"><span aria-live="polite">{result ? `${result.total} planificaciones` : "Planificaciones"}</span>
          <button className="outline-btn" disabled={!hasFilters || busy} onClick={() => { setFilters({ name: "", student: "" }); setPage(1); setLoading(true); }}>Limpiar filtros</button>
          <button className="outline-btn" disabled={loading || busy} onClick={() => setAttempt((value) => value + 1)}>Actualizar</button></div>
        {loading && <p role="status">Cargando planificaciones...</p>}
          <div className="admin-table-wrap"><table className="admin-table">
            <caption className="sr-only">Planificaciones guardadas</caption>
            <thead><tr>{[["name", "Planificación"], ["student", "Estudiante"]].map(([key, label]) => <th scope="col" key={key}>
              <label className="admin-column-filter">{label}<input type="search" aria-label={`Filtrar por ${label.toLowerCase()}`} placeholder="Filtrar..." maxLength={200} value={filters[key]} disabled={busy} onChange={(event) => changeFilter(key, event.target.value)} /></label>
            </th>)}{[["createdAt", "Creación"], ["updatedAt", "Última actualización"]].map(([key, label]) => <th scope="col" key={key} aria-sort={sorting.sortBy === key ? (sorting.sortOrder === "asc" ? "ascending" : "descending") : undefined}>
              <button className="admin-sort" disabled={busy} onClick={() => changeSort(key)} aria-label={`Ordenar por ${label.toLowerCase()}`}>
                {label}<span aria-hidden="true">{sorting.sortBy === key ? (sorting.sortOrder === "asc" ? " ↑" : " ↓") : " ↕"}</span>
              </button>
            </th>)}<th scope="col">Enlaces</th><th scope="col">Acciones</th></tr></thead>
            <tbody>{!loading && result?.plans.map((plan) => <tr key={plan.id}>
              <td><strong>{plan.name || "Sin título"}</strong></td><td>{plan.student || "Sin especificar"}</td>
              <td>{formatSharedDate(plan.createdAt)}</td><td>{formatSharedDate(plan.updatedAt)}</td>
              <td><div className="admin-plan-links">
                {plan.prescriberToken && <a href={`/p/${encodeURIComponent(plan.prescriberToken)}`} target="_blank" rel="noreferrer">Prescriptor<span className="sr-only"> (nueva pestaña)</span></a>}
                {plan.studentToken && <a href={`/s/${encodeURIComponent(plan.studentToken)}`} target="_blank" rel="noreferrer">Estudiante<span className="sr-only"> (nueva pestaña)</span></a>}
              </div></td>
              <td><button className="outline-btn admin-delete" disabled={busy} onClick={() => removePlan(plan)} aria-label={`Eliminar planificación ${plan.name || "Sin título"}`}><Trash2 size={14} />{deletingId === plan.id ? "Eliminando..." : "Eliminar"}</button></td>
            </tr>)}</tbody>
          </table></div>
        {!loading && result && (result.plans.length ? <>
          <div className="admin-pagination" aria-label="Paginación de planificaciones">
            <button className="outline-btn" disabled={page <= 1 || busy} onClick={() => setPage((value) => value - 1)}>Anterior</button>
            <span aria-live="polite">Página {result.page} de {result.pages}</span>
            <button className="outline-btn" disabled={page >= result.pages || busy} onClick={() => setPage((value) => value + 1)}>Siguiente</button>
          </div>
        </> : <p className="empty-state">{hasFilters ? "No hay planificaciones que coincidan con los filtros." : "Todavía no hay planificaciones guardadas."}</p>)}
      </>}
    </main>
  </div>;
}

function TopbarActions({ children }) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const toggleRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event) => {
      if (!containerRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return <div className="topbar-actions" ref={containerRef}>
    <button type="button" className="outline-btn mobile-actions-toggle" ref={toggleRef}
      aria-expanded={open} aria-controls="planner-actions" aria-label={open ? "Cerrar menú de acciones" : "Abrir menú de acciones"}
      onClick={() => setOpen((value) => !value)}>
      {open ? <X size={20} /> : <Menu size={20} />} Menú
    </button>
    <div id="planner-actions" className={`top-actions${open ? " is-open" : ""}`} onClick={(event) => {
      if (event.target.closest("button, a")) setOpen(false);
    }}>{children}</div>
  </div>;
}

function LibraryView() {
  return <div className="shared-page library-page">
    <header className="topbar student-topbar">
      <a className="brand topbar-brand" href="/"><div className="brand-mark"><Activity size={20} /></div><span>exe<span>planner</span></span></a>
      <a className="outline-btn" href="/">Ir al planificador</a>
    </header>
    <main><ExerciseLibrary /></main>
  </div>;
}

function ExerciseAnimation({ record, url = exerciseGifUrl(record || {}), name = record?.name || "ejercicio", loading = "lazy" }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  if (!isValidAnimationUrl(url)) return null;
  return <div className="library-animation">
    <figure>
      {failed ? <div role="status"><p>No se pudo cargar la animación.</p><button type="button" onClick={() => setFailed(false)}>Reintentar animación</button></div>
        : <img src={url} alt={`Demostración de ${name}`} width="180" height="180" loading={loading} decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
      <figcaption>© Gym visual — <a href="https://gymvisual.com/" target="_blank" rel="noreferrer">https://gymvisual.com/</a></figcaption>
    </figure>
  </div>;
}

function ExerciseDemonstration({ url, name, onClose }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    closeRef.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      if (previousFocus?.isConnected) previousFocus.focus?.();
    };
  }, []);
  return <dialog ref={dialogRef} className="exercise-demonstration" aria-labelledby="exercise-demonstration-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header><h2 id="exercise-demonstration-title">Demostración de {name}</h2><button ref={closeRef} className="demonstration-close" type="button" title="Cerrar demostración" aria-label="Cerrar demostración" onClick={onClose}><X size={18} aria-hidden="true" /><span className="media-action-label">Cerrar demostración</span></button></header>
    <ExerciseAnimation url={url} name={name} loading="eager" />
    <p className="library-attribution"><a href={libraryLicenseUrl} target="_blank" rel="noreferrer">Licencia y condiciones de los medios</a>. Los medios requieren licencia propia y no están cubiertos por MIT.</p>
  </dialog>;
}

function ExerciseLibrary({ sessionName, onAdd, onSelectAnimation, onClose, modal = false }) {
  const [records, setRecords] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [equipment, setEquipment] = useState("");
  const [target, setTarget] = useState("");
  const [page, setPage] = useState(0);
  const dialogRef = useRef(null);
  const searchRef = useRef(null);
  const headingRef = useRef(null);
  const changePage = (nextPage) => {
    setPage(nextPage);
    headingRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
  };
  useEffect(() => {
    let cancelled = false;
    setError("");
    loadExerciseLibrary().then((data) => { if (!cancelled) setRecords(data); })
      .catch(() => { if (!cancelled) setError("No se pudo cargar la biblioteca. Inténtalo de nuevo."); });
    return () => { cancelled = true; };
  }, [attempt]);
  useEffect(() => {
    const previousFocus = document.activeElement;
    const dialog = dialogRef.current;
    if (modal) dialog?.showModal();
    searchRef.current?.focus();
    return () => {
      if (modal) dialog?.close();
      previousFocus?.focus?.();
    };
  }, [modal]);
  const filtered = records ? filterLibrary(records, query, category, equipment, target) : [];
  const pageCount = Math.max(1, Math.ceil(filtered.length / 30));
  const options = (field) => [...new Set((records || []).map((record) => record[field]))]
    .sort((a, b) => libraryLabel(a).localeCompare(libraryLabel(b), "es"));
  const Heading = onAdd || onSelectAnimation ? "h2" : "h1";
  const content = <>
    <header ref={headingRef} className="library-heading">
      <div><span className="field-kicker">CATÁLOGO DE EJERCICIOS</span><Heading id="exercise-library-title">Biblioteca de ejercicios</Heading>
        {onSelectAnimation ? <p>Solo se asignará la animación. No cambiará el ejercicio ni sus prescripciones.</p> : onAdd ? <p>Se añadirá a <strong>{sessionName}</strong> en todas las semanas. Podrás editarlo después.</p>
          : <p>Explora ejercicios por zona corporal, equipamiento o músculo. Consulta sus instrucciones y animaciones sin crear una planificación.</p>}</div>
      {onClose && <button type="button" className="library-close" onClick={onClose}>Cerrar biblioteca</button>}
    </header>
    <div className="library-filters">
      <label>Buscar ejercicio<input ref={searchRef} type="search" value={query} placeholder="Nombre original o instrucciones en español"
        onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
      <label>Zona corporal<select value={category} onChange={(event) => { setCategory(event.target.value); setPage(0); }}>
        <option value="">Todas las zonas</option>{options("category").map((value) => <option key={value} value={value}>{libraryLabel(value)}</option>)}
      </select></label>
      <label>Equipamiento<select value={equipment} onChange={(event) => { setEquipment(event.target.value); setPage(0); }}>
        <option value="">Todo el equipamiento</option>{options("equipment").map((value) => <option key={value} value={value}>{libraryLabel(value)}</option>)}
      </select></label>
      <label>Músculo objetivo<select value={target} onChange={(event) => { setTarget(event.target.value); setPage(0); }}>
        <option value="">Todos los músculos</option>{options("target").map((value) => <option key={value} value={value}>{libraryLabel(value)}</option>)}
      </select></label>
      <button type="button" onClick={() => { setQuery(""); setCategory(""); setEquipment(""); setTarget(""); setPage(0); }}>Limpiar filtros</button>
    </div>
    <p className="library-status" role="status">{error ? "" : records ? `${filtered.length} ejercicios · Página ${page + 1} de ${pageCount}` : "Cargando biblioteca…"}</p>
    {error && <div role="alert"><p>{error}</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>Reintentar</button></div>}
    {records && !filtered.length && <p>No hay ejercicios que coincidan con los filtros.</p>}
    <div className="library-results">
      {filtered.slice(page * 30, (page + 1) * 30).map((record) => <article className="library-card" key={record.id}>
        <div><h3>{record.name}</h3><p className="library-meta">{libraryLabel(record.category)} · {libraryLabel(record.equipment)} · {libraryLabel(record.target)}</p></div>
        <details><summary>Ver instrucciones</summary><p>{record.description || "Sin instrucciones disponibles."}</p></details>
        <ExerciseAnimation record={record} />
        {onAdd && <button type="button" onClick={() => onAdd(record)}>Añadir a la sesión</button>}
        {onSelectAnimation && <button type="button" disabled={!isValidAnimationUrl(exerciseGifUrl(record))} onClick={() => onSelectAnimation(record)}>Usar como demostración</button>}
      </article>)}
    </div>
    {records && pageCount > 1 && <nav className="library-pagination" aria-label="Páginas de ejercicios">
      <button type="button" disabled={page === 0} onClick={() => changePage(page - 1)}>Anterior</button>
      <span>{page + 1} / {pageCount}</span>
      <button type="button" disabled={page + 1 >= pageCount} onClick={() => changePage(page + 1)}>Siguiente</button>
    </nav>}
    <footer className="library-attribution">Nombres originales en inglés; instrucciones en español cuando están disponibles. Datos de <a href="https://github.com/hasaneyldrm/exercises-dataset" target="_blank" rel="noreferrer">Exercises Dataset</a> · <a href={libraryLicenseUrl} target="_blank" rel="noreferrer">Licencia de textos y condiciones de los medios</a>. Los GIF se sirven desde esta aplicación y se cargan al acercarse al área visible. © Gym visual — <a href="https://gymvisual.com/" target="_blank" rel="noreferrer">https://gymvisual.com/</a>. Los medios requieren licencia propia y no están cubiertos por MIT.</footer>
  </>;
  return modal
    ? <dialog ref={dialogRef} className="exercise-library library-dialog" aria-labelledby="exercise-library-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>{content}</dialog>
    : <section className="exercise-library" aria-labelledby="exercise-library-title">{content}</section>;
}

function App({ initialPlan: providedPlan = null, serverPlan = null, initialRevision = "", initialExecution = {}, sharedEditor = false, studentUrl: providedStudentUrl = "", prescriberUrl: providedPrescriberUrl = "", sharedAt = "", prescriberToken = "", planId = "", pdfOnly = false }) {
  const [plan, setPlan] = useState(() => {
    const storedPlan = !providedPlan && !sharedEditor
      ? sessionStorage.getItem("exeplanner-new-plan")
      : null;
    if (storedPlan) {
      try {
        const parsedPlan = JSON.parse(storedPlan);
        if (Array.isArray(parsedPlan.weeks) && parsedPlan.weeks.length) return parsedPlan;
      } catch {
        // Continue with the regular initial plan when storage is invalid.
      }
    }
    return providedPlan || initialPlan;
  });
  const [weekIndex, setWeekIndex] = useState(0);
  const [activeDay, setActiveDay] = useState(0);
  const [activeExercise, setActiveExercise] = useState(0);
  const [highlightedWeek, setHighlightedWeek] = useState(null);
  const [highlightedSummaryCell, setHighlightedSummaryCell] = useState(null);
  const [tab, setTab] = useState("plan");
  const [copyStatus, setCopyStatus] = useState("");
  const [shareState, setShareState] = useState({ loading: false, links: null, error: "" });
  const [shareCredentials, setShareCredentials] = useState(null);
  const [pdfState, setPdfState] = useState({ loading: false, error: "" });
  const [savedServerPlan, setSavedServerPlan] = useState(() => serverPlan ? toSchemaPlan(normalizePlan(serverPlan)) : null);
  const [studentExecution, setStudentExecution] = useState(initialExecution);
  const [librarySessionId, setLibrarySessionId] = useState(null);
  const [serverRevision, setServerRevision] = useState(initialRevision);
  const [remoteConflict, setRemoteConflict] = useState(false);
  const [syncError, setSyncError] = useState("");
  const importRef = useRef(null);
  const initialPlanRef = useRef(plan);
  const savingRef = useRef(false);
  const failedSaveRef = useRef("");
  const saveEpochRef = useRef(0);
  const conflictRef = useRef(false);
  const [animationTarget, setAnimationTarget] = useState(null);
  const [demonstration, setDemonstration] = useState(null);
  const studentUrl = providedStudentUrl || (shareCredentials ? `${window.location.origin}/s/${encodeURIComponent(shareCredentials.studentToken)}` : "");
  const prescriberUrl = providedPrescriberUrl || (shareCredentials ? `${window.location.origin}/p/${encodeURIComponent(shareCredentials.prescriberToken)}` : "");
  const hasUnsavedPrescriptionChanges = savedServerPlan
    ? JSON.stringify(toSchemaPlan(plan)) !== JSON.stringify(savedServerPlan)
    : false;
  const hasSavedPlan = Boolean(savedServerPlan) && !hasUnsavedPrescriptionChanges;
  const week = plan.weeks[weekIndex];
  const day = week?.days[activeDay];
  const selectedExercise = day?.exercises[activeExercise];
  const comparisonDays = Array.from(
    {
      length: Math.max(0, ...plan.weeks.map((item) => item.days?.length || 0)),
    },
    (_, index) => plan.weeks.find((item) => item.days?.[index])?.days[index],
  ).filter(Boolean);
  const comparisonRows = comparisonDays.map((_, dayIndex) => {
    const rows = [];
    plan.weeks.forEach((item) =>
      item.days?.[dayIndex]?.exercises?.forEach((exercise) => {
        const key = exercise.name.trim().toLowerCase();
        if (key && !rows.some((row) => row.key === key))
          rows.push({
            key,
            name: exercise.name,
            description: exercise.description || "",
          });
      }),
    );
    return rows;
  });

  // Reactivar localStorage cuando se necesite:
  // useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(plan)); }, [plan]);
  useEffect(() => {
    if (activeDay >= (week?.days.length || 1)) setActiveDay(0);
  }, [weekIndex, week?.days.length, activeDay]);
  // Limpia cualquier planificación anterior mientras la persistencia está desactivada.
  useEffect(() => {
    localStorage.removeItem(STORAGE_KEY);
  }, []);
  useEffect(() => {
    sessionStorage.removeItem("exeplanner-new-plan");
  }, []);

  const updatePlan = (patch) => setPlan((p) => ({ ...p, ...patch }));
  const updateStudentProfile = (patch) =>
    setPlan((p) => ({
      ...p,
      studentProfile: { ...p.studentProfile, ...patch },
    }));
  const copyPatientData = async () => {
    const profile = plan.studentProfile || {};
    const text = [
      "## Perfil del paciente",
      "",
      `- **Nombre:** ${plan.student || "Sin especificar"}`,
      `- **Edad:** ${profile.age ? `${profile.age} años` : "Sin especificar"}`,
      `- **Sexo:** ${profile.sex || "Sin especificar"}`,
      `- **Peso:** ${profile.weight ? `${profile.weight} kg` : "Sin especificar"}`,
      `- **Talla:** ${profile.height ? `${profile.height} cm` : "Sin especificar"}`,
      `- **IMC:** ${bmi || "Sin especificar"}`,
      `- **Grasa corporal:** ${profile.bodyFat ? `${profile.bodyFat}%` : "Sin especificar"}`,
      "",
      "### Descripción del caso",
      profile.caseDescription || "Sin especificar",
      "### Objetivo principal",
      profile.goal || "Sin especificar",
      "",
      "### Lesiones o limitaciones",
      profile.injuries || "Sin especificar",
      "",
      "### Antecedentes / notas de salud / hábitos",
      profile.medicalNotes || "Sin especificar",
    ].join("\n");

    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("Copiado");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
      setCopyStatus("Copiado");
    }
    setTimeout(() => setCopyStatus(""), 2200);
  };
  const createPlanWithSameProfile = () => {
    const profile = structuredClone(plan.studentProfile || {});
    const profilePlan = {
      ...structuredClone(initialPlan),
      student: plan.student || "",
      studentProfile: profile,
    };
    sessionStorage.setItem("exeplanner-new-plan", JSON.stringify(profilePlan));
    window.location.assign("/");
  };
  const duplicatePlan = () => {
    sessionStorage.setItem("exeplanner-new-plan", JSON.stringify(structuredClone(plan)));
    window.location.assign("/");
  };
  const bmi =
    Number(plan.studentProfile?.weight) > 0 &&
      Number(plan.studentProfile?.height) > 0
      ? (
        Number(plan.studentProfile.weight) /
        (Number(plan.studentProfile.height) / 100) ** 2
      ).toFixed(1)
      : "";
  const bmiInterpretation = bmi
    ? getBmiInterpretation(bmi)
    : "";
  const setDuration = (value) => {
    const count = Math.max(1, Math.min(52, Number(value) || 1));
    setPlan((p) => ({
      ...p,
      weeks: Array.from(
        { length: count },
        (_, index) =>
          p.weeks[index] ||
          cloneWeekContent(
            p.weeks[0],
            makeWeek(index + 1, p.weeks[0].days.length),
          ),
      ).map((week, index) => ({ ...week, number: index + 1 })),
    }));
    setWeekIndex((index) => Math.min(index, count - 1));
  };
  const updateDay = (patch) =>
    setPlan((p) => ({
      ...p,
      weeks: p.weeks.map((item, index) =>
        index === weekIndex
          ? {
            ...item,
            days: item.days.map((itemDay, dayIndex) =>
              dayIndex === activeDay ? { ...itemDay, ...patch } : itemDay,
            ),
          }
          : item,
      ),
    }));
  const updateExercise = (id, patch) =>
    updateDay({
      exercises: day.exercises.map((exercise) =>
        exercise.id === id ? { ...exercise, ...patch } : exercise,
      ),
    });
  const removeExercise = (id) =>
    updateDay({ exercises: day.exercises.filter((exercise) => exercise.id !== id) });
  const editExerciseFromSummary = (targetWeek, targetDay, exerciseId) => {
    setWeekIndex(targetWeek);
    setActiveDay(targetDay);
    const targetExerciseIndex =
      plan.weeks[targetWeek]?.days?.[targetDay]?.exercises?.findIndex(
        (exercise) => exercise.id === exerciseId,
      ) ?? 0;
    setActiveExercise(Math.max(0, targetExerciseIndex));
    setHighlightedWeek(plan.weeks[targetWeek]?.number ?? null);
    setTab("plan");
    setTimeout(() => {
      document.getElementById("plan-structure")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
    window.setTimeout(() => setHighlightedWeek(null), 1800);
  };
  const goToSummaryCell = (dayIndex, weekIndex, exerciseId) => {
    const cellId = `summary-cell-${dayIndex}-${weekIndex}-${exerciseId}`;
    setHighlightedSummaryCell(cellId);
    document.getElementById(cellId)?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
    window.setTimeout(() => setHighlightedSummaryCell(null), 1800);
  };
  const exerciseDetails = (exercise) => {
    if (!exercise) return [];
    if (exercise.type === "cardio") {
      return [
        exercise.metric,
        // Read older imported files while new exercises use the single metric field.
        !exercise.metric && exercise.duration,
        !exercise.metric && exercise.distance,
        exercise.intensity,
      ].filter(Boolean);
    }
    if (exercise.type === "mobility") {
      return [
        exercise.metric,
        !exercise.metric && exercise.duration,
        exercise.intensity,
      ].filter(Boolean);
    }
    return [
      `${exercise.sets || "-"} x ${exercise.reps || "-"}`,
      exercise.load && `Carga: ${exercise.load}`,
      exercise.rest && `Descanso: ${exercise.rest} s`,
    ].filter(Boolean);
  };
  const addDay = () => {
    const newDay = makeDay(week.days.length + 1, `Día ${week.days.length + 1}`);
    setPlan((p) => ({
      ...p,
      weeks: p.weeks.map((item) => ({
        ...item,
        days: [
          ...item.days,
          { ...newDay, exercises: newDay.exercises.map((exercise) => ({ ...exercise })) },
        ],
      })),
    }));
    setActiveDay(week.days.length);
    setActiveExercise(0);
  };
  const removeDay = () => {
    if ((week?.days.length || 0) <= 1) return;
    setPlan((p) => ({
      ...p,
      weeks: p.weeks.map((item) => ({
        ...item,
        days: item.days.filter((_, index) => index !== activeDay),
      })),
    }));
    setActiveDay((index) => Math.max(0, index - 1));
    setActiveExercise(0);
  };
  const moveSession = (sourceIndex, targetIndex) => {
    if (!day || sourceIndex === targetIndex || targetIndex < 0 || targetIndex >= week.days.length) return;
    const sessionIds = week.days.map((session) => session.id);
    sessionIds.splice(targetIndex, 0, sessionIds.splice(sourceIndex, 1)[0]);
    setPlan((current) => ({
      ...current,
      weeks: current.weeks.map((item) => ({
        ...item,
        days: sessionIds.map((id) => item.days.find((session) => session.id === id)),
      })),
    }));
    setActiveDay(sessionIds.indexOf(day.id));
  };
  const moveExercise = (sourceIndex, targetIndex) => {
    if (!selectedExercise || sourceIndex === targetIndex || targetIndex < 0 || targetIndex >= day.exercises.length) return;
    const exerciseIds = day.exercises.map((exercise) => exercise.id);
    exerciseIds.splice(targetIndex, 0, exerciseIds.splice(sourceIndex, 1)[0]);
    setPlan((current) => ({
      ...current,
      weeks: current.weeks.map((item) => ({
        ...item,
        days: item.days.map((session) => session.id !== day.id ? session : {
          ...session,
          exercises: exerciseIds.map((id) => session.exercises.find((exercise) => exercise.id === id)),
        }),
      })),
    }));
    setActiveExercise(exerciseIds.indexOf(selectedExercise.id));
  };
  const updateSessionStructure = (patch) =>
    setPlan((p) => ({
      ...p,
      weeks: p.weeks.map((item) => ({
        ...item,
        days: item.days.map((itemDay, index) =>
          index === activeDay ? { ...itemDay, ...patch } : itemDay,
        ),
      })),
    }));
  const updateExerciseStructure = (patch) =>
    setPlan((p) => ({
      ...p,
      weeks: p.weeks.map((item) => ({
        ...item,
        days: item.days.map((itemDay, dayIndex) =>
          dayIndex === activeDay
            ? {
              ...itemDay,
              exercises: itemDay.exercises.map((exercise, exerciseIndex) =>
                exerciseIndex === activeExercise
                  ? { ...exercise, ...patch }
                  : exercise,
              ),
            }
            : itemDay,
        ),
      })),
    }));
  const updateExercisePrescription = (weekNumber, patch) => {
    setPlan((p) => ({
      ...p,
      weeks: p.weeks.map((item) => {
        if (item.number !== weekNumber)
          return item;
        return {
          ...item,
          days: item.days.map((itemDay, dayIndex) =>
            dayIndex === activeDay
              ? {
                ...itemDay,
                exercises: itemDay.exercises.map(
                  (exercise, exerciseIndex) =>
                    exerciseIndex === activeExercise
                      ? {
                        ...exercise,
                        ...patch,
                      }
                      : exercise,
                ),
              }
              : itemDay,
          ),
        };
      }),
    }));
  };
  const propagateExercisePrescription = (fromWeekNumber) => {
    const source = plan.weeks.find((item) => item.number === fromWeekNumber)?.days?.[activeDay]?.exercises?.[activeExercise];
    if (!source) return;
    const fields = source.type === "strength"
      ? { sets: source.sets || "", reps: source.reps || "", load: source.load || "", rest: source.rest || "", notes: source.notes || "" }
      : { metric: source.metric || "", intensity: source.intensity || "", notes: source.notes || "" };
    setPlan((p) => ({
      ...p,
      weeks: p.weeks.map((item) => item.number <= fromWeekNumber ? item : {
        ...item,
        days: item.days.map((itemDay, dayIndex) => dayIndex !== activeDay ? itemDay : {
          ...itemDay,
          exercises: itemDay.exercises.map((exercise, exerciseIndex) => exerciseIndex === activeExercise ? { ...exercise, ...fields } : exercise),
        }),
      }),
    }));
  };
  const propagateExerciseField = (fromWeekNumber, field) => {
    const source = plan.weeks.find((item) => item.number === fromWeekNumber)?.days?.[activeDay]?.exercises?.[activeExercise];
    if (!source) return;
    const value = source[field] || "";
    setPlan((p) => ({
      ...p,
      weeks: p.weeks.map((item) => item.number <= fromWeekNumber ? item : {
        ...item,
        days: item.days.map((itemDay, dayIndex) => dayIndex !== activeDay ? itemDay : {
          ...itemDay,
          exercises: itemDay.exercises.map((exercise, exerciseIndex) => exerciseIndex === activeExercise ? { ...exercise, [field]: value } : exercise),
        }),
      }),
    }));
  };
  const addExerciseToSession = (definition = null, sessionId = day?.id) => {
    if (!plan.weeks.some((item) => item.days.some((itemDay) => itemDay.id === sessionId))) return;
    syncNextEntityId(plan);
    const exercise = makeExercise(definition?.name, definition?.category === "cardio" ? "cardio" : "strength");
    if (definition) exercise.description = definition.description || "";
    const animationUrl = definition && exerciseGifUrl(definition);
    if (isValidAnimationUrl(animationUrl)) exercise.media = { animationUrl };
    setPlan((p) => ({
      ...p,
      weeks: p.weeks.map((item) => ({
        ...item,
        days: item.days.map((itemDay) =>
          itemDay.id === sessionId
            ? { ...itemDay, exercises: [...itemDay.exercises, { ...exercise }] }
            : itemDay,
        ),
      })),
    }));
    const targetIndex = week.days.findIndex((item) => item.id === sessionId);
    setActiveDay(targetIndex);
    setActiveExercise(week.days[targetIndex]?.exercises.length || 0);
    setLibrarySessionId(null);
    setTab("plan");
  };
  const changeExerciseAnimation = (target, animationUrl) => {
    if (animationUrl !== undefined && !isValidAnimationUrl(animationUrl)) return;
    setPlan((current) => {
      const existing = current.weeks[0]?.days.find((session) => session.id === target.sessionId)
        ?.exercises.find((exercise) => exercise.id === target.exerciseId);
      if (!existing || existing.media?.animationUrl === animationUrl) return current;
      return { ...current, weeks: current.weeks.map((item) => ({ ...item,
        days: item.days.map((session) => session.id !== target.sessionId ? session : { ...session,
          exercises: session.exercises.map((exercise) => {
            if (exercise.id !== target.exerciseId) return exercise;
            const { media, ...rest } = exercise;
            const nextMedia = { ...media };
            if (animationUrl === undefined) delete nextMedia.animationUrl;
            else nextMedia.animationUrl = animationUrl;
            return { ...rest, ...(Object.keys(nextMedia).length ? { media: nextMedia } : {}) };
          }),
        }),
      })) };
    });
    setAnimationTarget(null);
  };
  const removeExerciseFromSession = () => {
    if (!selectedExercise || (day?.exercises.length || 0) <= 1) return;
    setPlan((p) => ({
      ...p,
      weeks: p.weeks.map((item) => ({
        ...item,
        days: item.days.map((itemDay, dayIndex) =>
          dayIndex === activeDay
            ? {
              ...itemDay,
              exercises: itemDay.exercises.filter(
                (_, exerciseIndex) => exerciseIndex !== activeExercise,
              ),
            }
            : itemDay,
        ),
      })),
    }));
    setActiveExercise((index) => Math.max(0, index - 1));
  };
  const getWeekExercise = (targetWeek, exerciseIndex = activeExercise) =>
    targetWeek?.days?.[activeDay]?.exercises?.[exerciseIndex] || {};
  const exportPlan = () => {
    const blob = new Blob([JSON.stringify(toSchemaPlan(plan), null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${plan.name.toLowerCase().replace(/\s+/g, "-") || "planificacion"}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const sharePlan = async (automatic = false) => {
    if (savingRef.current || conflictRef.current) return;
    savingRef.current = true;
    saveEpochRef.current++;
    const publishedPlan = toSchemaPlan(plan);
    setShareState({ loading: true, links: null, error: "" });
    try {
      let result;
      if (sharedEditor) {
        const saved = await updatePrescription(planId, prescriberToken, publishedPlan, serverRevision);
        setServerRevision(saved.prescriptionRevision);
        // Only an explicit save resolves pending student suggestions.
        if (!automatic) await Promise.all(
          Object.keys(studentExecution).map((key) => {
            const [week, session, exercise] = key.split(":").map(Number);
            return resetPrescriberExecution(planId, prescriberToken, {
              week,
              session,
              exercise,
            });
          }),
        );
        if (!automatic) setStudentExecution({});
        result = { id: planId, prescriberToken, studentToken: new URLSearchParams(window.location.search).get("student") };
      } else if (shareCredentials) {
        const saved = await updatePrescription(shareCredentials.id, shareCredentials.prescriberToken, publishedPlan, serverRevision);
        setServerRevision(saved.prescriptionRevision);
        result = shareCredentials;
      } else {
        result = await publishPlan(publishedPlan);
        setServerRevision(result.prescriptionRevision);
      }
      failedSaveRef.current = "";
      setSavedServerPlan(publishedPlan);
      setShareCredentials(result);
      const base = window.location.origin;
       const prescriberUrl = `${base}/p/${encodeURIComponent(result.prescriberToken)}`;
      setShareState((current) => ({ ...current, loading: false, error: "" }));
      if (!sharedEditor) {
        // Keep the editor mounted so edits made during publication are not lost.
        window.history.replaceState(null, "", prescriberUrl);
      }
    } catch (error) {
      if (error.status === 409 || error.status === 428) {
        conflictRef.current = true;
        setRemoteConflict(true);
      }
      failedSaveRef.current = JSON.stringify(publishedPlan);
      setShareState({ loading: false, links: null, error: error.message });
    } finally {
      savingRef.current = false;
    }
  };
  const autoSavePlan = useEffectEvent(() => sharePlan(true));
  useEffect(() => {
    if (pdfOnly || shareState.loading || remoteConflict) return;
    if (!savedServerPlan && plan === initialPlanRef.current) return;
    const snapshot = JSON.stringify(toSchemaPlan(plan));
    if (snapshot === JSON.stringify(savedServerPlan) || snapshot === failedSaveRef.current) return;
    const timeout = window.setTimeout(() => autoSavePlan(), 800);
    return () => window.clearTimeout(timeout);
  }, [plan, savedServerPlan, shareState.loading, pdfOnly, remoteConflict]);

  const receiveRemotePlan = useEffectEvent((data, epoch, replaceLocal = false) => {
    if (savingRef.current || epoch !== saveEpochRef.current) return;
    if (!replaceLocal && data.prescriptionRevision === serverRevision) {
      setStudentExecution(data.execution || {});
      return;
    }
    if (!replaceLocal && (hasUnsavedPrescriptionChanges || conflictRef.current)) {
      conflictRef.current = true;
      setRemoteConflict(true);
      return;
    }
    if (replaceLocal && hasUnsavedPrescriptionChanges && !window.confirm("Cargar la version del servidor descartara tus cambios locales sin guardar. Puedes exportarlos antes de continuar. ¿Continuar?")) return;
    const next = normalizePlan(data.prescribedPlan);
    saveEpochRef.current++;
    syncNextEntityId(next);
    const nextWeek = Math.max(0, next.weeks.findIndex((item) => item.number === week?.number));
    const nextDay = Math.max(0, next.weeks[nextWeek].days.findIndex((item) => item.id === day?.id));
    const nextExercise = Math.max(0, next.weeks[nextWeek].days[nextDay]?.exercises.findIndex((item) => item.id === selectedExercise?.id) ?? 0);
    setWeekIndex(nextWeek);
    setActiveDay(nextDay);
    setActiveExercise(nextExercise);
    setPlan(next);
    // Compare the normalized editor representation, avoiding a save after remote hydration.
    setSavedServerPlan(toSchemaPlan(next));
    setServerRevision(data.prescriptionRevision);
    setStudentExecution(data.execution || {});
    failedSaveRef.current = "";
    conflictRef.current = false;
    setRemoteConflict(false);
    setSyncError("");
    setShareState({ loading: false, links: null, error: "" });
  });
  const syncToken = prescriberToken || shareCredentials?.prescriberToken;
  useEffect(() => {
    if (pdfOnly || !syncToken) return;
    let active = true;
    let pending = false;
    const check = async () => {
      if (!active || pending || savingRef.current || document.visibilityState === "hidden") return;
      pending = true;
      const epoch = saveEpochRef.current;
      try {
        const data = await getPrescriberPlan(syncToken);
        if (active) { receiveRemotePlan(data, epoch); setSyncError(""); }
      } catch {
        if (active) setSyncError("No se pudo comprobar si hay cambios externos. Se reintentara automaticamente.");
      } finally { pending = false; }
    };
    const timer = window.setInterval(check, 5000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [pdfOnly, syncToken]);
  const loadRemotePlan = async () => {
    if (savingRef.current || !syncToken) return;
    const epoch = ++saveEpochRef.current;
    try { receiveRemotePlan(await getPrescriberPlan(syncToken), epoch, true); }
    catch { setSyncError("No se pudo cargar la version del servidor. Tus cambios locales se conservan."); }
  };
  const resolveStudentChange = async (week, session, exercise, action) => {
    if (savingRef.current || conflictRef.current) return;
    savingRef.current = true;
    saveEpochRef.current++;
    setShareState((current) => ({ ...current, loading: true, error: "" }));
    const key = `${week}:${session}:${exercise}`;
    const actual = studentExecution[key];
    let attemptedPlan = toSchemaPlan(plan);
    let prescriptionPending = false;
    try {
    if (action === "reset" || action === "accept") {
      if (action === "accept" && actual) {
        const nextPlan = {
          ...plan,
          weeks: plan.weeks.map((item) => item.number !== week ? item : {
            ...item,
            days: item.days.map((day) => day.id !== session ? day : {
              ...day,
              exercises: day.exercises.map((item) => item.id === exercise
                ? item.type === "strength"
                  ? { ...item, sets: actual.sets || item.sets, reps: actual.reps || item.reps, load: actual.load || item.load }
                  : { ...item, metric: actual.metric || item.metric, intensity: actual.intensity || item.intensity }
                : item),
            }),
          }),
        };
        const publishedPlan = toSchemaPlan(nextPlan);
        attemptedPlan = publishedPlan;
        setPlan(nextPlan);
        prescriptionPending = true;
        const saved = await updatePrescription(planId, prescriberToken, publishedPlan, serverRevision);
        prescriptionPending = false;
        setServerRevision(saved.prescriptionRevision);
        setSavedServerPlan(publishedPlan);
      }
      await resetPrescriberExecution(planId, prescriberToken, { week, session, exercise });
      setStudentExecution((current) => { const next = { ...current }; delete next[key]; return next; });
    }
    } catch (error) {
      if (prescriptionPending) failedSaveRef.current = JSON.stringify(attemptedPlan);
      if (error.status === 409 || error.status === 428) {
        conflictRef.current = true;
        setRemoteConflict(true);
      }
      setShareState((current) => ({ ...current, error: error.message }));
    } finally {
      savingRef.current = false;
      setShareState((current) => ({ ...current, loading: false }));
    }
  };
  const exportPdf = async () => {
    if (!hasSavedPlan) {
      setPdfState({ loading: false, error: "Guarda la planificación antes de descargar el PDF." });
      return;
    }
    if (pdfState.loading) return;
    setPdfState({ loading: true, error: "" });
    try {
      const qrDataUrl = studentUrl
        ? await QRCode.toDataURL(studentUrl, { errorCorrectionLevel: "M", margin: 1, width: 320 })
        : "";
    const pdf = new jsPDF({
      unit: "mm",
      format: "letter",
      orientation: plan.weeks.length > 4 ? "landscape" : "portrait",
    });
    const margin = 16;
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const contentWidth = pageWidth - margin * 2;
    let y = 18;
    const green = [159, 47, 63];
    const muted = [126, 93, 99];
    const line = [235, 213, 217];
    const safe = (value) => String(value || "").trim();
    const getPdfLinkedLines = (value, width, fontSize, fontStyle = "normal") => {
      pdf.setFont("helvetica", fontStyle);
      pdf.setFontSize(fontSize);
      const lines = [];
      let currentLine = [];
      let currentWidth = 0;
      const append = (text, url) => {
        if (!text) return;
        const textWidth = pdf.getTextWidth(text);
        if (currentLine.length && currentWidth + textWidth > width) {
          lines.push(currentLine);
          currentLine = [];
          currentWidth = 0;
        }
        currentLine.push({ text, url });
        currentWidth += textWidth;
      };
      const appendUrl = (text, url) => {
        let remaining = text;
        while (remaining) {
          const availableWidth = width - currentWidth;
          let length = remaining.length;
          while (length > 1 && pdf.getTextWidth(remaining.slice(0, length)) > availableWidth) {
            length -= 1;
          }
          if (length === 1 && pdf.getTextWidth(remaining) > availableWidth && currentLine.length) {
            lines.push(currentLine);
            currentLine = [];
            currentWidth = 0;
            continue;
          }
          const part = remaining.slice(0, length);
          currentLine.push({ text: part, url });
          currentWidth += pdf.getTextWidth(part);
          remaining = remaining.slice(length);
          if (remaining) {
            lines.push(currentLine);
            currentLine = [];
            currentWidth = 0;
          }
        }
      };
      tokenizeUrls(value).forEach((segment) => {
        const parts = segment.url ? [segment.text] : segment.text.split(/(\s+)/);
        parts.forEach((part) => {
          if (!part) return;
          if (part.includes("\n")) {
            part.split(/(\n)/).forEach((piece) => {
              if (piece === "\n") {
                lines.push(currentLine);
                currentLine = [];
                currentWidth = 0;
              } else {
                append(piece, segment.url);
              }
            });
          } else if (segment.url) {
            appendUrl(part, segment.url);
          } else {
            append(part, segment.url);
          }
        });
      });
      if (currentLine.length || !lines.length) lines.push(currentLine);
      return lines;
    };
    const drawPdfLinkedLines = (lines, x, startY, lineHeight, fontSize, fontStyle, color, align = "left") => {
      pdf.setFont("helvetica", fontStyle);
      pdf.setFontSize(fontSize);
      lines.forEach((parts, lineIndex) => {
        const lineWidth = parts.reduce((total, part) => total + pdf.getTextWidth(part.text), 0);
        let cursorX = align === "center" ? x - lineWidth / 2 : x;
        parts.forEach((part) => {
          pdf.setTextColor(...(part.url ? green : color));
          pdf.text(part.text, cursorX, startY + lineIndex * lineHeight, { lineHeightFactor: 1.15 });
          if (part.url) {
            pdf.link(cursorX, startY + lineIndex * lineHeight - fontSize * 0.35, pdf.getTextWidth(part.text), fontSize * 0.5, { url: part.url });
          }
          cursorX += pdf.getTextWidth(part.text);
        });
      });
    };
    const addPageIfNeeded = (height) => {
      if (y + height > pageHeight - 17) {
        pdf.addPage();
        y = 18;
      }
    };
    const heading = (title, subtitle = "") => {
      addPageIfNeeded(18);
      pdf.setTextColor(...green);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(14);
      pdf.text(title, margin, y);
      y += 6;
      if (subtitle) {
        pdf.setTextColor(...muted);
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(8.5);
        pdf.text(subtitle, margin, y);
        y += 6;
      }
    };
    const field = (label, value, x, width) => {
      pdf.setTextColor(...muted);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(7);
      pdf.text(label.toUpperCase(), x, y);
      pdf.setTextColor(35, 45, 40);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);
      const lines = pdf.splitTextToSize(
        safe(value) || "Sin especificar",
        width,
      );
      pdf.text(lines, x, y + 5);
      return Math.max(11, lines.length * 4 + 7);
    };
    pdf.setFillColor(...green);
    pdf.rect(0, 0, pageWidth, 9, "F");
    pdf.setTextColor(...green);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(22);
    pdf.text(safe(plan.name) || "Nueva planificación", margin, y);
    y += 7;
    pdf.setTextColor(...muted);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9);
    pdf.text("Plan de entrenamiento", margin, y);
    y += 12;
    heading("Datos de la planificación");
    pdf.setDrawColor(...line);
    pdf.setFillColor(255, 244, 245);
    pdf.roundedRect(margin, y, contentWidth, 22, 2, 2, "FD");
    const firstRowY = y + 8;
    let maxHeight = 0;
    const planningFields = [
      ["Estudiante", plan.student],
      [
        "Duración",
        `${plan.weeks.length} ${plan.weeks.length === 1 ? "semana" : "semanas"}`,
      ],
      ["Frecuencia", `${plan.weeks[0]?.days.length || 0} días / semana`],
      ["Fecha de inicio", safe(plan.startDate) ? new Date(plan.startDate + "T12:00:00").toLocaleDateString("es-ES") : ""]
    ];
    const planningColumnWidth = contentWidth / planningFields.length;
    planningFields.forEach(([label, value], index) => {
      const oldY = y;
      y = firstRowY;
      maxHeight = Math.max(
        maxHeight,
        field(
          label,
          value,
          margin + 5 + index * planningColumnWidth,
          planningColumnWidth - 10,
        ),
      );
      y = oldY;
    });
    y += 35;
    heading("Perfil del estudiante");
    const profile = plan.studentProfile || {};
    pdf.setDrawColor(...line);
    pdf.setFillColor(255, 244, 245);
    pdf.roundedRect(margin, y, contentWidth, 36, 2, 2, "FD");
    const profileFields = [
      ["Edad", profile.age ? `${profile.age} años` : ""],
      ["Sexo", profile.sex],
      ["Peso", profile.weight ? `${profile.weight} kg` : ""],
      ["Talla", profile.height ? `${profile.height} cm` : ""],
      ["IMC", bmi ? `${bmi} - ${bmiInterpretation}` : ""],
      ["Grasa corporal", profile.bodyFat ? `${profile.bodyFat}%` : ""]
    ];
    profileFields.forEach(([label, value], index) => {
      const col = index % 4;
      const row = Math.floor(index / 4);
      const oldY = y;
      y += 8 + row * 17;
      field(label, value, margin + 5 + col * 45, 38);
      y = oldY;
    });
    y += 49;
    if (safe(plan.generalNotes)) {
      const notesLines = getPdfLinkedLines(plan.generalNotes, contentWidth, 9);
      const notesBlockHeight = 6 + notesLines.length * 4 + 7;
      addPageIfNeeded(notesBlockHeight);
      heading("Comentario general");
      pdf.setTextColor(55, 65, 59);
      drawPdfLinkedLines(notesLines, margin, y, 4, 9, "normal", [55, 65, 59]);
      y += notesLines.length * 4 + 7;
    }
    if (studentUrl) {
      addPageIfNeeded(48);
      const qrSize = 34;
      const textX = margin + qrSize + 8;
      pdf.addImage(qrDataUrl, "PNG", margin, y, qrSize, qrSize);
      pdf.setTextColor(...green);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(11);
      pdf.text("Vista de estudiante", textX, y + 8);
      pdf.setTextColor(...muted);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(8);
      pdf.text("Escanea el código QR para abrir el plan.", textX, y + 14);
       const urlLines = pdf.splitTextToSize(studentUrl, contentWidth - qrSize - 8);
       pdf.setTextColor(...green);
       pdf.setFontSize(7.5);
       pdf.text(urlLines, textX, y + 21, { lineHeightFactor: 1.25 });
       urlLines.forEach((urlLine, index) => {
         pdf.link(
           textX,
           y + 18 + index * 3,
           pdf.getTextWidth(urlLine),
           3,
           { url: studentUrl },
         );
       });
       y += 42;
    }
    // La planificación semanal comienza siempre en una página independiente.
    pdf.addPage();
    y = 18;
    heading(
      "Planificación semanal",
      "Ejercicios organizados por día y semana.",
    );
    comparisonDays.forEach((baseDay, dayIndex) => {
      const rows = comparisonRows[dayIndex];
      const colWidth = contentWidth / (plan.weeks.length + 1);
      const headerFontSize = 8;
      const bodyFontSize = 9;
      const secondaryFontSize = 6.5;
      const lineHeight = 3.7;
      const getCellLines = (
        value,
        fontSize = bodyFontSize,
        fontStyle = "normal",
      ) => {
        pdf.setFont("helvetica", fontStyle);
        pdf.setFontSize(fontSize);
        return pdf.splitTextToSize(String(value || ""), colWidth - 4);
      };
      const getLinkedCellLines = (value, fontSize = bodyFontSize, fontStyle = "normal") =>
        getPdfLinkedLines(value, colWidth - 4, fontSize, fontStyle);
      const drawExerciseCell = (exercise, x, cellY) => {
        const cellLeft = x - 2;
        const drawCenteredLines = (lines, startY, fontSize, fontStyle, color) => {
          pdf.setTextColor(...color);
          pdf.setFont("helvetica", fontStyle);
          pdf.setFontSize(fontSize);
          lines.forEach((line, index) => {
            const lineWidth = pdf.getTextWidth(line);
            pdf.text(line, cellLeft + (colWidth - lineWidth) / 2, startY + index * lineHeight, {
              lineHeightFactor: 1.15,
            });
          });
        };
        if (!exercise) {
          drawCenteredLines(["Libre"], cellY, 8, "normal", [176, 184, 179]);
          return;
        }
        const details = exerciseDetails(exercise);
        const primaryLines = getCellLines(
          details[0] || "Sin parámetros",
          bodyFontSize,
          "bold",
        );
        const secondaryDetails = details.slice(1).map((detail) => {
          const isLoad = detail.startsWith("Carga:");
          const isIntensity =
            exercise.type !== "strength" && detail === exercise.intensity;
          const fontSize = isLoad || isIntensity ? bodyFontSize : secondaryFontSize;
          const fontStyle = isLoad || isIntensity ? "bold" : "normal";
          return {
            lines: getCellLines(isLoad ? detail.replace(/^Carga:\s*/, "") : detail, fontSize, fontStyle),
            fontSize,
            fontStyle,
            isLoad,
            isIntensity,
          };
        });
        drawCenteredLines(primaryLines, cellY, bodyFontSize, "bold", green);
        let secondaryY = cellY + primaryLines.length * lineHeight;
        if (secondaryDetails.length) {
          secondaryDetails.forEach((detail) => {
            if (detail.isLoad) {
              drawCenteredLines(
                ["Carga:"],
                secondaryY,
                secondaryFontSize,
                "normal",
                [138, 149, 142],
              );
              drawCenteredLines(
                detail.lines,
                secondaryY + lineHeight,
                bodyFontSize,
                "bold",
                [138, 149, 142],
              );
              secondaryY += (1 + detail.lines.length) * lineHeight;
            } else {
              drawCenteredLines(
                detail.lines,
                secondaryY,
                detail.fontSize,
                detail.fontStyle,
                [138, 149, 142],
              );
              secondaryY += detail.lines.length * lineHeight;
            }
          });
        }
        if (exercise.notes) {
          const noteLines = getLinkedCellLines(
            exercise.notes,
            secondaryFontSize,
            "italic",
          );
          drawPdfLinkedLines(
            noteLines,
            cellLeft + colWidth / 2,
            secondaryY,
            lineHeight,
            secondaryFontSize,
            "italic",
            [150, 160, 154],
            "center",
          );
        }
      };
      const headerLines = [
        "EJERCICIO",
        ...plan.weeks.map(
          (weekItem) => `SEMANA ${String(weekItem.number).padStart(2, "0")}`,
        ),
      ].map((value) => getCellLines(value, headerFontSize, "bold"));
      const headerHeight = Math.max(
        10,
        ...headerLines.map((lines) => lines.length * lineHeight + 5),
      );
      const rowHeights = rows.map((row) => {
        const exerciseLabelLines =
          getCellLines(row.name, bodyFontSize, "bold").length +
          (row.description
            ? getLinkedCellLines(row.description, secondaryFontSize).length
            : 0);
        const lineCounts = [
          exerciseLabelLines,
          ...plan.weeks.map((weekItem) => {
            const exercise = weekItem.days?.[dayIndex]?.exercises?.find(
              (item) => item.name.trim().toLowerCase() === row.key,
            );
            if (!exercise) return 1;
            const details = exerciseDetails(exercise);
            return (
              getCellLines(
                details[0] || "Sin parámetros",
                bodyFontSize,
                "bold",
              ).length +
              details
                .slice(1)
                .reduce(
                  (total, detail) =>
                    total +
                    (detail.startsWith("Carga:")
                      ? 1 + getCellLines(detail.replace(/^Carga:\s*/, ""), bodyFontSize, "bold").length
                      : getCellLines(
                        detail,
                        exercise.type !== "strength" &&
                          detail === exercise.intensity
                          ? bodyFontSize
                          : secondaryFontSize,
                        exercise.type !== "strength" &&
                          detail === exercise.intensity
                          ? "bold"
                          : "normal",
                      ).length),
                  0,
                ) +
              (exercise.notes
                ? getLinkedCellLines(
                  exercise.notes,
                  secondaryFontSize,
                  "italic",
                ).length
                : 0)
            );
          }),
        ];
        return Math.max(
          11,
          ...lineCounts.map((count) => count * lineHeight + 5),
        );
      });
      const tableHeight =
        6 +
        headerHeight +
        rowHeights.reduce((total, height) => total + height, 0) +
        8;
      const tableCanFitOnPage = tableHeight <= pageHeight - 35;
      // Keep the complete table together whenever it fits on one page.
      addPageIfNeeded(tableCanFitOnPage ? tableHeight : 22);
      pdf.setTextColor(...green);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(11);
      pdf.text(baseDay.name || `Día ${dayIndex + 1}`, margin, y);
      y += 6;
      const drawTableHeader = () => {
        pdf.setFillColor(250, 232, 235);
        pdf.rect(margin, y, contentWidth, headerHeight, "F");
        pdf.setTextColor(125, 61, 72);
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(headerFontSize);
        headerLines.forEach((lines, index) => {
          const columnLeft = margin + colWidth * index;
          lines.forEach((line, lineIndex) => {
            pdf.text(
              line,
              columnLeft + (colWidth - pdf.getTextWidth(line)) / 2,
              y + 5 + lineIndex * lineHeight,
              { lineHeightFactor: 1.15 },
            );
          });
        });
        y += headerHeight;
      };
      const drawTableRow = (row, rowHeight) => {
        pdf.setDrawColor(...line);
        pdf.line(margin, y, margin + contentWidth, y);
        pdf.line(margin, y + rowHeight, margin + contentWidth, y + rowHeight);
        for (let column = 1; column <= plan.weeks.length; column++) {
          pdf.line(
            margin + colWidth * column,
            y,
            margin + colWidth * column,
            y + rowHeight,
          );
        }
        pdf.setTextColor(82, 96, 88);
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(bodyFontSize);
        const nameLines = getCellLines(row.name, bodyFontSize, "bold");
        nameLines.forEach((line, lineIndex) =>
          pdf.text(
            line,
            margin + 1,
            y + 5 + lineIndex * lineHeight,
            { lineHeightFactor: 1.15 },
          ),
        );
        if (row.description) {
          drawPdfLinkedLines(
            getLinkedCellLines(row.description, secondaryFontSize),
            margin + 1,
            y + 5 + nameLines.length * lineHeight,
            lineHeight,
            secondaryFontSize,
            "normal",
            [138, 149, 142],
          );
        }
        plan.weeks.forEach((weekItem, index) => {
          const exercise = weekItem.days?.[dayIndex]?.exercises?.find(
            (item) => item.name.trim().toLowerCase() === row.key,
          );
          drawExerciseCell(
            exercise,
            margin + colWidth * (index + 1) + 2,
            y + 5,
          );
        });
        y += rowHeight;
      };
      drawTableHeader();
      rows.forEach((row, rowIndex) => {
        const rowHeight = rowHeights[rowIndex];
        if (!tableCanFitOnPage && y + rowHeight > pageHeight - 17) {
          pdf.addPage();
          y = 18;
          drawTableHeader();
        }
        drawTableRow(row, rowHeight);
      });
      y += 8;
    });
    const totalPages = pdf.getNumberOfPages();
    for (let page = 1; page <= totalPages; page++) {
      pdf.setPage(page);
      pdf.setTextColor(...muted);
      pdf.setFontSize(7);
      pdf.text(
        `Exeplanner · ${page}/${totalPages}`,
        pageWidth - margin,
        pageHeight - 10,
        { align: "right" },
      );
    }
    pdf.save(
      `${safe(plan.name).toLowerCase().replace(/\s+/g, "-") || "planificacion"}.pdf`,
    );
    } catch (error) {
      setPdfState({ loading: false, error: error.message || "No se pudo generar el PDF." });
      return;
    }
    setPdfState({ loading: false, error: "" });
  };
  if (pdfOnly) {
    return <button type="button" className="dark-btn" onClick={exportPdf} disabled={pdfState.loading}><FileText size={16} /> {pdfState.loading ? "Generando..." : "Descargar PDF"}</button>;
  }
  const importPlan = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(reader.result);
        if (
          imported.version !== 2 ||
          !Array.isArray(imported.sessions) ||
          imported.sessions.length === 0 ||
          imported.sessions.some(
            (session) =>
              !Number.isInteger(session.id) ||
              !Array.isArray(session.exercises) ||
              session.exercises.some((exercise) => !Number.isInteger(exercise.id) ||
                (Object.hasOwn(exercise, "media") && !isValidExerciseMedia(exercise.media)) ||
                exercise.plan?.some((prescription) => Object.hasOwn(prescription, "media"))),
          )
        )
          throw new Error();
        const normalized = normalizePlan(imported);
        syncNextEntityId(normalized);
        setPlan(normalized);
        setWeekIndex(0);
        setActiveDay(0);
      } catch {
        alert("El archivo no tiene un formato de planificación válido.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
         <a className="brand" href="/">
          <div className="brand-mark">
            <Activity size={20} />
          </div>
          <span>
            exe<span>planner</span>
          </span>
         </a>
        <div className="workspace-label">
          PLANIFICADOR LOCAL <ChevronDown size={13} />
        </div>
        <div className="coach">
          <div className="avatar">
            <Dumbbell size={16} />
          </div>
          <div>
            <strong>Exeplanner</strong>
            <small>Sin cuenta ni login</small>
          </div>
        </div>
        <nav>
          <button
            onClick={() => window.location.assign("/")}
            className={!sharedEditor && !providedPlan ? "nav-active" : ""}
          >
            <Plus size={18} /> Nueva planificación
          </button>
          <button
            className={tab === "plan" ? "nav-active" : ""}
            onClick={() => setTab("plan")}
          >
            <ClipboardList size={18} /> Mi planificación
          </button>
          <button
            onClick={() => {
              setTab("plan");
              setTimeout(() =>
                document.getElementById("student-profile-input")?.focus(),
              );
            }}
          >
            <UserRound size={18} /> Datos del estudiante
          </button>
          <button
            onClick={() => setTab("library")}
            className={tab === "library" ? "nav-active" : ""}
          >
            <Dumbbell size={18} /> Ejercicios
          </button>
        </nav>
        <div className="sidebar-bottom">
          <a className="outline-btn" href="/admin">Administración</a>
          <button>
            <Settings2 size={18} /> Preferencias
          </button>
          <button>
            <CircleHelp size={18} /> Ayuda y soporte
          </button>
          <div className="pro-card">
            <div className="spark">✦</div>
            <strong>Tu trabajo queda contigo</strong>
            <p>
              Guarda automáticamente en este navegador o exporta un JSON para
              llevarlo donde quieras.
            </p>
            <button onClick={exportPlan}>
              Exportar planificación <ArrowDownToLine size={14} />
            </button>
          </div>
        </div>
      </aside>
      <main className="main-content">
        <header className="topbar">
           <a className="brand topbar-brand" href="/"><div className="brand-mark"><Activity size={20} /></div><span>exe<span>planner</span></span></a>
          <TopbarActions>
            <a className="outline-btn" href="/library" target="_blank" rel="noreferrer" aria-label="Explorar biblioteca (nueva pestaña)"><Dumbbell size={16} /> Biblioteca</a>
            <button className="outline-btn" onClick={() => window.location.assign("/")}>
              <Plus size={16} /> Nueva planificación
            </button>
            <button className="outline-btn" onClick={duplicatePlan}>
              <Copy size={16} /> Duplicar planificación
            </button>
            <button
              className="outline-btn"
              onClick={() => importRef.current?.click()}
            >
              <ArrowUpFromLine size={16} /> Importar{" "}
              <input
                ref={importRef}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={importPlan}
              />
            </button>
            <button className="outline-btn" onClick={exportPlan}>
              <ArrowDownToLine size={16} /> Exportar
            </button>
            {hasSavedPlan && (
              <button className="dark-btn" onClick={exportPdf} disabled={pdfState.loading}>
                <FileText size={16} /> Descargar PDF
              </button>
            )}
            {(!hasSavedPlan || shareState.loading) && (
              <button className="dark-btn" onClick={() => sharePlan()} disabled={shareState.loading || remoteConflict}>
                <Copy size={16} /> {shareState.loading ? "Guardando..." : "Guardar"}
              </button>
            )}
            {hasSavedPlan && !shareState.loading && !remoteConflict && <span role="status">Todos los cambios guardados</span>}
          </TopbarActions>
        </header>
        <div className="page-wrap">
          <section className={`page-heading ${sharedEditor ? "prescriber-page-heading" : ""}`}>
            <div>
              <h1>{plan.name || "Nueva planificación"}</h1>
              <p>
                Diseña, organiza y exporta el plan de entrenamiento de tus
                estudiantes. No necesitas crear una cuenta.
              </p>
            </div>
            {sharedEditor && (
              <div className="student-start-date prescriber-shared-date">
                <span>COMPARTIDA EL</span>
                <strong>{formatSharedDate(sharedAt)}</strong>
              </div>
            )}
          </section>
          {pdfState.error && <div className="error-banner">{pdfState.error}</div>}
          {studentUrl && (
            <section className="share-panel">
              <strong>Enlace del estudiante</strong>
              <span><a href={studentUrl} target="_blank" rel="noopener noreferrer">{studentUrl}</a></span>
              <button className="outline-btn small" onClick={() => navigator.clipboard?.writeText(studentUrl)}>Copiar enlace</button>
              {prescriberUrl && <><strong>Enlace del prescriptor</strong><span><a href={prescriberUrl} target="_blank" rel="noopener noreferrer">{prescriberUrl}</a></span><button className="outline-btn small" onClick={() => navigator.clipboard?.writeText(prescriberUrl)}>Copiar enlace</button></>}
            </section>
          )}
          {sharedEditor && Object.entries(studentExecution).some(([key]) => key.split(":").length === 3 && Number(key.split(":")[2]) > 0) && (
            <section className="student-changes-panel">
              <div><h2>Cambios del estudiante</h2><p>Revisa cada ejecución y decide cómo aplicar el cambio.</p></div>
              {Object.entries(studentExecution).filter(([key]) => key.split(":").length === 3 && Number(key.split(":")[2]) > 0).map(([key, actual]) => {
                const [weekNumber, sessionId, exerciseId] = key.split(":").map(Number);
                const exercise = plan.weeks.find((item) => item.number === weekNumber)?.days.find((item) => item.id === sessionId)?.exercises.find((item) => item.id === exerciseId);
                if (!exercise) return null;
                const targetWeekIndex = plan.weeks.findIndex((item) => item.number === weekNumber);
                const targetDayIndex = plan.weeks[targetWeekIndex]?.days.findIndex((item) => item.id === sessionId) ?? 0;
                const isStrength = exercise.type === "strength";
                const originalPrimary = isStrength
                  ? `${exercise.sets || "-"} x ${exercise.reps || "-"}`
                  : exercise.metric || "Sin métrica";
                const actualPrimary = isStrength
                  ? `${actual.sets || "-"} x ${actual.reps || "-"}`
                  : actual.metric || "Sin métrica";
                const originalSecondary = isStrength
                  ? `Carga: ${exercise.load || "Sin carga"}`
                  : `Intensidad: ${exercise.intensity || "Sin especificar"}`;
                const actualSecondary = isStrength
                  ? `Carga: ${actual.load || "Sin carga"}`
                  : `Intensidad: ${actual.intensity || "Sin especificar"}`;
                return <div className="student-change-row" key={key}><div className="student-change-content"><strong>{exercise.name}</strong><small>Semana {weekNumber}</small><div className="student-change-values"><div className="student-change-original"><span>Original</span><strong>{originalPrimary}</strong><small>{originalSecondary}</small></div><div className="student-change-updated"><span>Estudiante</span><strong>{actualPrimary}</strong><small>{actualSecondary}</small></div></div>{actual.studentComment && <p className="student-change-comment"><strong>Comentario</strong>{actual.studentComment}</p>}</div><div className="student-change-actions"><button onClick={() => resolveStudentChange(weekNumber, sessionId, exerciseId, "accept")}>Aceptar cambio del estudiante</button><button onClick={() => resolveStudentChange(weekNumber, sessionId, exerciseId, "reset")}>Rechazar cambio del estudiante</button><button onClick={() => { setWeekIndex(targetWeekIndex); setActiveDay(targetDayIndex); setActiveExercise(plan.weeks[targetWeekIndex].days[targetDayIndex].exercises.findIndex((item) => item.id === exerciseId)); setHighlightedWeek(weekNumber); setTab("plan"); setTimeout(() => document.getElementById("plan-structure")?.scrollIntoView({ behavior: "smooth", block: "start" })); window.setTimeout(() => setHighlightedWeek(null), 1800); }}>Editar ejercicio</button></div></div>;
              })}
            </section>
          )}
          {shareState.links && (
            <section className="share-panel">
              <strong>Plan compartido</strong>
              <span>Estudiante: <a href={shareState.links.student}>{shareState.links.student}</a></span>
              <span>Prescriptor: <a href={shareState.links.prescriber}>{shareState.links.prescriber}</a></span>
            </section>
          )}
          {shareState.error && <div className="error-banner">{shareState.error}</div>}
          {syncError && <div className="error-banner" role="status">{syncError}</div>}
          {remoteConflict && <div className="error-banner" role="alert">
            <p>La planificacion cambio desde otro cliente. El guardado automatico esta pausado y tus cambios locales se conservan. Puedes exportarlos antes de cargar la version del servidor.</p>
            <button className="outline-btn" onClick={loadRemotePlan} disabled={shareState.loading}>Cargar version del servidor</button>
          </div>}
          {tab === "plan" ? (
            <>
              <section className="overview-grid">
                <div className="overview-card profile-card">
                  <div className="student-avatar">
                    {(plan.student || "ES")
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((word) => word[0])
                      .join("")
                      .toUpperCase()}
                  </div>
                  <div className="overview-field">
                    ESTUDIANTE
                    <strong className="overview-student-name">
                      {plan.student || "Nombre del estudiante"}
                    </strong>
                    <span>{plan.studentProfile?.goal || "Sin objetivo definido"}</span>
                  </div>
                </div>
                <div className="overview-card">
                  <div className="card-icon green">
                    <CalendarDays size={18} />
                  </div>
                  <div>
                    <label>DURACIÓN</label>
                    <h3>
                      {plan.weeks.length}{" "}
                      {plan.weeks.length === 1 ? "semana" : "semanas"}
                    </h3>
                  </div>
                </div>
                <div className="overview-card">
                  <div className="card-icon orange">
                    <Flame size={18} />
                  </div>
                  <div>
                    <label>FRECUENCIA</label>
                    <h3>
                      {week.days.length}{" "}
                      {week.days.length === 1 ? "día" : "días"} / semana
                    </h3>
                  </div>
                </div>
              </section>
              <section className="bottom-grid top-details">
                <div className="settings-card">
                  <div className="settings-title">
                    <div className="card-icon pale">
                      <Settings2 size={17} />
                    </div>
                    <div>
                      <h3>Detalles de la planificación</h3>
                      <p>Edita los datos generales sin salir del plan.</p>
                    </div>
                  </div>
                  <div className="form-grid">
                    <label>
                      NOMBRE DEL PLAN
                      <input
                        value={plan.name || ""}
                        onChange={(e) => updatePlan({ name: e.target.value })}
                      />
                    </label>
                    <label>
                      FECHA DE INICIO
                      <input
                        type="date"
                        value={plan.startDate || ""}
                        onChange={(e) =>
                          updatePlan({ startDate: e.target.value })
                        }
                      />
                    </label>
                    <label className="general-notes-field">
                      COMENTARIO GENERAL
                      <textarea
                        value={plan.generalNotes || ""}
                        placeholder="Añade indicaciones, recomendaciones o información importante para todo el plan..."
                        onChange={(e) =>
                          updatePlan({ generalNotes: e.target.value })
                        }
                      />
                    </label>
                  </div>
                </div>
                <div className="settings-card student-details-card">
                  <div className="settings-title">
                    <div className="card-icon pale">
                      <UserRound size={17} />
                    </div>
                    <div>
                      <h3>Perfil del estudiante</h3>
                      <p>
                        Datos útiles para adaptar el entrenamiento y hacer
                        seguimiento.
                      </p>
                    </div>
                    <button
                      className="soft-btn copy-patient-btn"
                      onClick={copyPatientData}
                      type="button"
                    >
                      <Copy size={15} /> {copyStatus || "Copiar perfil"}
                    </button>
                    <button
                      className="soft-btn new-profile-plan-btn"
                      onClick={createPlanWithSameProfile}
                      type="button"
                    >
                      <Plus size={15} /> Nueva planificación
                    </button>
                  </div>
                  <div className="form-grid student-form-grid">
                    <label>
                      NOMBRE DEL ESTUDIANTE
                      <input
                        id="student-profile-input"
                        value={plan.student || ""}
                        placeholder="Nombre del estudiante"
                        onChange={(e) => updatePlan({ student: e.target.value })}
                      />
                    </label>
                    <label>
                      EDAD
                      <input
                        type="number"
                        min="0"
                        max="120"
                        value={plan.studentProfile.age}
                        placeholder="Ej. 32"
                        onChange={(e) =>
                          updateStudentProfile({ age: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      SEXO
                      <select
                        value={plan.studentProfile.sex}
                        onChange={(e) =>
                          updateStudentProfile({ sex: e.target.value })
                        }
                      >
                        <option value="">Sin especificar</option>
                        <option value="Femenino">Femenino</option>
                        <option value="Masculino">Masculino</option>
                        <option value="Otro">Otro</option>
                      </select>
                    </label>
                    <label>
                      PESO (KG)
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        value={plan.studentProfile.weight}
                        placeholder="Ej. 68.5"
                        onChange={(e) =>
                          updateStudentProfile({ weight: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      TALLA (CM)
                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        value={plan.studentProfile.height}
                        placeholder="Ej.  A 170"
                        onChange={(e) =>
                          updateStudentProfile({ height: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      IMC
                      <div className="calculated-field">
                        {bmi || "Se calcula con peso y talla"}
                        {bmi && (
                          <small>
                            {getBmiInterpretation(bmi)}
                          </small>
                        )}
                      </div>
                    </label>
                    <label>
                      % DE GRASA
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.1"
                        value={plan.studentProfile.bodyFat}
                        placeholder="Ej. 24"
                        onChange={(e) =>
                          updateStudentProfile({ bodyFat: e.target.value })
                        }
                      />
                    </label>
                    <label className="wide-field profile-final-field">
                      DESCRIPCIÓN DEL CASO
                      <textarea
                        value={plan.studentProfile.caseDescription}
                        placeholder="Describe el caso, sus necesidades y el contexto del paciente..."
                        onChange={(e) =>
                          updateStudentProfile({
                            caseDescription: e.target.value,
                          })
                        }
                      />
                    </label>
                    <label className="wide-field profile-final-field">
                      OBJETIVO PRINCIPAL
                      <textarea
                        value={plan.studentProfile.goal}
                        placeholder="Ej. Mejorar fuerza y movilidad"
                        onChange={(e) =>
                          updateStudentProfile({ goal: e.target.value })
                        }
                      />
                    </label>
                    <label className="wide-field profile-final-field">
                      LESIONES O LIMITACIONES
                      <textarea
                        value={plan.studentProfile.injuries}
                        placeholder="Ej. molestias, operaciones o movimientos que debe evitar..."
                        onChange={(e) =>
                          updateStudentProfile({ injuries: e.target.value })
                        }
                      />
                    </label>
                    <label className="wide-field profile-final-field">
                      ANTECEDENTES / NOTAS DE SALUD / HÁBITOS
                      <textarea
                        value={plan.studentProfile.medicalNotes}
                        placeholder="Información relevante para planificar con seguridad..."
                        onChange={(e) =>
                          updateStudentProfile({ medicalNotes: e.target.value })
                        }
                      />
                    </label>
                  </div>
                </div>
              </section>
              <section className="editor-card" id="plan-structure">
                <div className="section-header plan-structure-header">
                  <div>
                    <h2>Estructura del plan</h2>
                    <p>Define las sesiones y adapta la prescripción semana a semana.</p>
                  </div>
                  <div className="section-actions">
                    <label className="weeks-count-control">
                      SEMANAS
                      <span className="weeks-stepper">
                        <button
                          type="button"
                          onClick={() => setDuration(plan.weeks.length - 1)}
                          disabled={plan.weeks.length === 1}
                          aria-label="Reducir cantidad de semanas"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          min="1"
                          max="12"
                          value={plan.weeks.length}
                          onChange={(e) => setDuration(e.target.value)}
                          aria-label="Cantidad de semanas"
                        />
                        <button
                          type="button"
                          onClick={() => setDuration(plan.weeks.length + 1)}
                          disabled={plan.weeks.length === 12}
                          aria-label="Aumentar cantidad de semanas"
                        >
                          +
                        </button>
                      </span>
                    </label>
                  </div>
                </div>
                <div className="session-tabs">
                  {week?.days.map((session, index) => (
                    <div className="sortable-session" key={session.id} data-reorder-kind="session" data-reorder-index={index}>
                    <ReorderHandle kind="session" index={index} count={week.days.length} name={`sesión ${session.name}`} onMove={moveSession} />
                    <button
                      onClick={() => {
                        setActiveDay(index);
                        setActiveExercise(0);
                      }}
                      className={index === activeDay ? "session-tab-active" : ""}
                    >
                      Sesión {String(index + 1).padStart(2, "0")}
                      <small>{session.name}</small>
                    </button>
                    </div>
                  ))}
                  <button className="add-session-tab" onClick={addDay}>
                    <Plus size={15} /> Sesión
                  </button>
                </div>
                <p className="reorder-hint">Arrastra las asas para ordenar sesiones y ejercicios.</p>
                <div className="session-layout">
                  <div className="exercise-list-panel">
                    <div className="day-list-title">
                      <span>
                        EJERCICIOS DE LA SESIÓN
                      </span>
                      <div className="day-actions">
                        <button
                          className="danger-link"
                          onClick={removeExerciseFromSession}
                          disabled={(day?.exercises.length || 0) <= 1}
                        >
                          <Trash2 size={14} /> Eliminar ejercicio
                        </button>
                      </div>
                    </div>
                    {day?.exercises.map((ex, i) => (
                      <div className="sortable-exercise" key={ex.id} data-reorder-kind="exercise" data-reorder-index={i}>
                      <ReorderHandle kind="exercise" index={i} count={day.exercises.length} name={`ejercicio ${ex.name}`} onMove={moveExercise} />
                      <button
                        className={`day-item ${i === activeExercise ? "day-active" : ""}`}
                        onClick={() => setActiveExercise(i)}
                      >
                        <span className="day-number">
                          {String(i + 1).padStart(2, "0")}
                        </span>
                        <span className="day-info">
                          <strong>{ex.name || "Sin nombre"}</strong>
                          <small>{ex.type === "strength" ? "Fuerza" : ex.type === "cardio" ? "Cardio" : "Movilidad"}</small>
                        </span>
                        <ChevronRight size={17} />
                      </button>
                      </div>
                    ))}
                    <button className="add-exercise-list" onClick={() => addExerciseToSession()}>
                      <Plus size={15} /> Añadir ejercicio
                    </button>
                    <button className="add-exercise-list" onClick={() => setLibrarySessionId(day.id)}>
                      <Search size={15} /> Añadir desde biblioteca
                    </button>
                  </div>
                  <div className="plan-exercise-editor">
                    {day && selectedExercise && (
                      <>
                        <div className="day-editor-title">
                          <div>
                            <span className="session-kicker">
                              SESIÓN {String(activeDay + 1).padStart(2, "0")} <span>•</span> ESTRUCTURA DEL PLAN
                            </span>
                            <input
                              className="title-input"
                              value={day.name}
                              onChange={(e) => updateSessionStructure({ name: e.target.value })}
                            />
                             <p>El ejercicio se mantiene en todas las semanas. Edita la prescripción de cada semana de forma independiente.</p>
                          </div>
                          <button
                            type="button"
                            className="danger-link remove-session"
                            onClick={removeDay}
                            disabled={(week?.days.length || 0) <= 1}
                          >
                            <Trash2 size={14} /> Eliminar sesión
                          </button>
                        </div>
                        <div className="selected-exercise-header">
                          <div>
                            <span className="field-kicker">EJERCICIO SELECCIONADO</span>
                            <input
                              className="selected-exercise-name"
                              value={selectedExercise.name}
                              onChange={(e) => updateExerciseStructure({ name: e.target.value })}
                            />
                          </div>
                          <label className="selected-exercise-description">
                            DESCRIPCIÓN DEL EJERCICIO
                            <textarea
                              value={selectedExercise.description || ""}
                              placeholder="Describe cómo se realiza o qué objetivo tiene..."
                              onChange={(e) =>
                                updateExerciseStructure({
                                  description: e.target.value,
                                })
                              }
                            />
                          </label>
                          <label>
                            TIPO
                            <select
                              value={selectedExercise.type || "strength"}
                              onChange={(e) => updateExerciseStructure({ type: e.target.value })}
                            >
                              <option value="strength">Fuerza</option>
                              <option value="cardio">Cardio</option>
                              <option value="mobility">Movilidad</option>
                            </select>
                          </label>
                        </div>
                        {!pdfOnly && <div className="exercise-media-controls" role="group" aria-label="Demostración del ejercicio">
                          <span className="field-kicker">DEMOSTRACIÓN</span>
                          <div>
                            {isValidAnimationUrl(selectedExercise.media?.animationUrl) && <button type="button" title="Ver demostración" aria-label="Ver demostración" onClick={() => setDemonstration({ url: selectedExercise.media.animationUrl, name: selectedExercise.name })}><Play size={14} aria-hidden="true" /><span className="media-action-label">Ver demostración</span></button>}
                            <button type="button" title={selectedExercise.media?.animationUrl ? "Cambiar animación" : "Elegir de la biblioteca"} aria-label={selectedExercise.media?.animationUrl ? "Cambiar animación" : "Elegir de la biblioteca"} onClick={() => setAnimationTarget({ sessionId: day.id, exerciseId: selectedExercise.id })}>{selectedExercise.media?.animationUrl ? <Pencil size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}<span className="media-action-label">{selectedExercise.media?.animationUrl ? "Cambiar" : "Elegir de la biblioteca"}</span></button>
                            {Object.hasOwn(selectedExercise.media || {}, "animationUrl") && <button type="button" title="Quitar animación" aria-label="Quitar animación" onClick={() => changeExerciseAnimation({ sessionId: day.id, exerciseId: selectedExercise.id }, undefined)}><X size={14} aria-hidden="true" /><span className="media-action-label">Quitar animación</span></button>}
                          </div>
                        </div>}
                        <div className="prescription-table">
                          <div className="prescription-table-header">
                            <span>SEMANA</span>
                            <span>{selectedExercise.type === "cardio" || selectedExercise.type === "mobility" ? "MÉTRICA" : "SERIES"}</span>
                            <span>{selectedExercise.type === "cardio" || selectedExercise.type === "mobility" ? "INTENSIDAD" : "REPETICIONES"}</span>
                            <span>{selectedExercise.type === "strength" ? "CARGA" : "NOTAS"}</span>
                            <span>{selectedExercise.type === "strength" ? "DESCANSO (S)" : ""}</span>
                            <span>{selectedExercise.type === "strength" ? "NOTAS" : ""}</span>
                          </div>
                          {plan.weeks.map((targetWeek) => {
                            const ex = getWeekExercise(targetWeek);
                            const isStrength = selectedExercise.type === "strength";
                            return (
                              <div
                                className={`prescription-row ${highlightedWeek === targetWeek.number ? "prescription-row-highlight" : ""}`}
                                key={targetWeek.id}
                              >
                                <div className="prescription-week-cell">
                                  <button
                                    className="prescription-week-link"
                                    type="button"
                                    onClick={() =>
                                      goToSummaryCell(
                                        activeDay,
                                        plan.weeks.indexOf(targetWeek),
                                        selectedExercise.id,
                                      )
                                    }
                                  >
                                    Semana {String(targetWeek.number).padStart(2, "0")}
                                  </button>
                                </div>
                                {[{ field: isStrength ? "sets" : "metric", value: isStrength ? ex.sets : ex.metric || "", placeholder: isStrength ? "3" : "30 min" }, { field: isStrength ? "reps" : "intensity", value: isStrength ? ex.reps : ex.intensity || "", placeholder: isStrength ? "10" : "Moderada" }, { field: isStrength ? "load" : "notes", value: isStrength ? ex.load : ex.notes || "", placeholder: isStrength ? "20 kg" : "Notas" }].map(({ field, value, placeholder }) => (
                                  <div className="prescription-input-cell" key={field}>
                                    <input
                                      value={value}
                                      placeholder={placeholder}
                                      onChange={(e) => updateExercisePrescription(targetWeek.number, { [field]: e.target.value })}
                                    />
                                    {field !== "notes" && targetWeek.number < plan.weeks.at(-1)?.number && <button type="button" tabIndex={-1} className="propagate-btn" onClick={() => propagateExerciseField(targetWeek.number, field)} title="Propagar esta columna hacia abajo">↓</button>}
                                  </div>
                                ))}
                                {isStrength && (
                                  <div className="prescription-input-cell"><input value={ex.rest || ""} placeholder="60" onChange={(e) => updateExercisePrescription(targetWeek.number, { rest: e.target.value })} />{targetWeek.number < plan.weeks.at(-1)?.number && <button type="button" tabIndex={-1} className="propagate-btn" onClick={() => propagateExerciseField(targetWeek.number, "rest")} title="Propagar esta columna hacia abajo">↓</button>}</div>
                                )}
                                {isStrength && (
                                  <div className="prescription-input-cell"><input value={ex.notes || ""} placeholder="Notas" onChange={(e) => updateExercisePrescription(targetWeek.number, { notes: e.target.value })} /></div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                  <div className="day-editor legacy-editor-hidden">
                    {day && (
                      <>
                        <div className="day-editor-title">
                          <div>
                            <span className="session-kicker">
                              DÍA {String(activeDay + 1).padStart(2, "0")}{" "}
                              <span>•</span> SEMANA{" "}
                              {String(week.number).padStart(2, "0")}
                            </span>
                            <input
                              className="title-input"
                              value={day.name}
                              onChange={(e) =>
                                updateDay({ name: e.target.value })
                              }
                            />
                            <p>
                              Define los ejercicios y parámetros para esta
                              sesión.
                            </p>
                          </div>
                        </div>
                        <div className="exercise-head">
                          <h3>
                            Ejercicios <span>{day.exercises.length}</span>
                          </h3>
                          <button
                            className="outline-btn small"
                            onClick={() =>
                              updateDay({
                                exercises: [...day.exercises, makeExercise()],
                              })
                            }
                          >
                            <Plus size={15} /> Añadir ejercicio
                          </button>
                        </div>
                        <div className="exercise-table">
                          <div className="table-labels">
                            <span></span>
                            <span>EJERCICIO</span>
                            <span>TIPO</span>
                            <span>PARÁMETROS</span>
                            <span></span>
                          </div>
                          {day.exercises.map((ex) => (
                            <div
                              className="exercise-row"
                              id={`exercise-${ex.id}`}
                              key={ex.id}
                            >
                              <GripVertical size={16} className="drag" />
                              <input
                                className="exercise-name"
                                value={ex.name}
                                onChange={(e) =>
                                  updateExercise(ex.id, {
                                    name: e.target.value,
                                  })
                                }
                              />
                              <select
                                className="exercise-type"
                                value={ex.type || "strength"}
                                onChange={(e) =>
                                  updateExercise(ex.id, {
                                    type: e.target.value,
                                  })
                                }
                              >
                                <option value="strength">Fuerza</option>
                                <option value="cardio">Cardio</option>
                                <option value="mobility">Movilidad</option>
                              </select>
                              <div className="exercise-parameters">
                                {ex.type === "cardio" ? (
                                  <>
                                    <label>
                                      TIEMPO / DISTANCIA
                                      <input
                                        value={ex.metric || ""}
                                        placeholder="Ej. 30 min o 5 km"
                                        onChange={(e) =>
                                          updateExercise(ex.id, {
                                            metric: e.target.value,
                                          })
                                        }
                                      />
                                    </label>
                                    <label>
                                      INTENSIDAD
                                      <input
                                        value={ex.intensity || ""}
                                        placeholder="Ej. RPE 7"
                                        onChange={(e) =>
                                          updateExercise(ex.id, {
                                            intensity: e.target.value,
                                          })
                                        }
                                      />
                                    </label>
                                  </>
                                ) : ex.type === "mobility" ? (
                                  <>
                                    <label>
                                      TIEMPO
                                      <input
                                        value={ex.metric || ""}
                                        placeholder="Ej. 10 min"
                                        onChange={(e) =>
                                          updateExercise(ex.id, {
                                            metric: e.target.value,
                                          })
                                        }
                                      />
                                    </label>
                                    <label>
                                      INTENSIDAD
                                      <input
                                        value={ex.intensity || ""}
                                        placeholder="Ej. Suave"
                                        onChange={(e) =>
                                          updateExercise(ex.id, {
                                            intensity: e.target.value,
                                          })
                                        }
                                      />
                                    </label>
                                  </>
                                ) : (
                                  <>
                                    <label>
                                      SERIES
                                      <input
                                        value={ex.sets}
                                        placeholder="Ej. 3"
                                        onChange={(e) =>
                                          updateExercise(ex.id, {
                                            sets: e.target.value,
                                          })
                                        }
                                      />
                                    </label>
                                    <label>
                                      REPETICIONES
                                      <input
                                        value={ex.reps}
                                        placeholder="Ej. 10"
                                        onChange={(e) =>
                                          updateExercise(ex.id, {
                                            reps: e.target.value,
                                          })
                                        }
                                      />
                                    </label>
                                    <label>
                                      CARGA
                                      <input
                                        value={ex.load}
                                        placeholder="Ej. 20 kg"
                                        onChange={(e) =>
                                          updateExercise(ex.id, {
                                            load: e.target.value,
                                          })
                                        }
                                      />
                                    </label>
                                    <label>
                                      DESCANSO (S)
                                      <input
                                        value={ex.rest}
                                        placeholder="60"
                                        onChange={(e) =>
                                          updateExercise(ex.id, {
                                            rest: e.target.value,
                                          })
                                        }
                                      />
                                    </label>
                                  </>
                                )}
                              </div>
                              <button
                                className="delete-btn"
                                onClick={() => removeExercise(ex.id)}
                                title="Eliminar ejercicio"
                              >
                                <Trash2 size={16} />
                              </button>
                              <div className="exercise-note">
                                <FileText size={14} />
                                <input
                                  value={ex.notes}
                                  placeholder="Añadir nota para este ejercicio..."
                                  onChange={(e) =>
                                    updateExercise(ex.id, {
                                      notes: e.target.value,
                                    })
                                  }
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                        <button
                          className="add-exercise"
                          onClick={() =>
                            updateDay({
                              exercises: [...day.exercises, makeExercise()],
                            })
                          }
                        >
                          <Plus size={16} /> Añadir otro ejercicio
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </section>
              <section className="comparison-section" id="plan-summary">
                <div className="comparison-heading">
                  <div>
                    <h2>Resumen por semanas</h2>
                    <p>
                      Compara la progresión de cada ejercicio a lo largo del
                      plan.
                    </p>
                  </div>
                </div>
                {comparisonDays.map((baseDay, dayIndex) => (
                  <div
                    className="comparison-card"
                    key={`comparison-${baseDay.id}`}
                  >
                    <div className="comparison-title">
                      <span className="comparison-day-number">
                        {String(dayIndex + 1).padStart(2, "0")}
                      </span>
                      <h3>{baseDay.name || `Día ${dayIndex + 1}`}</h3>
                    </div>
                    <div className="comparison-table-wrap">
                      <table className="comparison-table">
                        <thead>
                          <tr>
                            <th>Ejercicio</th>
                            {plan.weeks.map((w) => (
                              <th key={w.id}>
                                Semana {String(w.number).padStart(2, "0")}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {comparisonRows[dayIndex].map((row) => (
                            <tr key={`comparison-${dayIndex}-${row.key}`}>
                              <th>
                                <span>{row.name || "Sin nombre"}</span>
                                {row.description && (
                                  <small className="comparison-exercise-description">
                                    <LinkifiedText>{row.description}</LinkifiedText>
                                  </small>
                                )}
                              </th>
                              {plan.weeks.map((w, targetWeekIndex) => {
                                const currentDay = w.days?.[dayIndex];
                                const exercise = currentDay?.exercises?.find(
                                  (item) =>
                                    item.name.trim().toLowerCase() === row.key,
                                );
                                const executionKey = exercise
                                  ? `${w.number}:${currentDay.id}:${exercise.id}`
                                  : "";
                                const actual = executionKey
                                  ? studentExecution[executionKey]
                                  : null;
                                const displayedExercise = actual
                                  ? { ...exercise, ...actual }
                                  : exercise;
                                return (
                                  <td
                                    key={w.id}
                                    id={
                                      exercise
                                        ? `summary-cell-${dayIndex}-${targetWeekIndex}-${exercise.id}`
                                        : undefined
                                    }
                                  >
                                    {exercise ? (
                                      <button
                                        className={`comparison-exercise-link ${highlightedSummaryCell === `summary-cell-${dayIndex}-${targetWeekIndex}-${exercise.id}` ? "summary-cell-highlight" : ""}`}
                                        onClick={() =>
                                          editExerciseFromSummary(
                                            targetWeekIndex,
                                            dayIndex,
                                            exercise.id,
                                          )
                                        }
                                        title={`Editar ${exercise.name} en la semana ${w.number}`}
                                      >
                                        {actual ? (
                                          <>
                                            <div className="student-value-comparison prescriber-summary-comparison">
                                              <div className="student-original-value">
                                                <span className="student-value-label">Prescrito</span>
                                                <SummaryExerciseValues exercise={exercise} />
                                              </div>
                                              <div className="student-actual-value">
                                                <span className="student-value-label">Realizado</span>
                                                <SummaryExerciseValues exercise={displayedExercise} />
                                                {actual.studentComment && <small className="student-comment"><FileText size={9} /> {actual.studentComment}</small>}
                                              </div>
                                            </div>
                                            {exercise.rest && <small className="student-fixed-detail">Descanso: {exercise.rest} s</small>}
                                            {exercise.notes && <small className="comparison-exercise-note"><FileText size={9} /> {exercise.notes}</small>}
                                          </>
                                        ) : exerciseDetails(exercise).map(
                                          (detail, index) =>
                                            index === 0 ? (
                                              <strong key={`${detail}-${index}`}>
                                                {detail}
                                              </strong>
                                            ) : detail.startsWith("Carga:") ? (
                                              <span className="comparison-load" key={`${detail}-${index}`}>
                                                <small>Carga:</small>
                                                <strong className="load-value">
                                                  {detail.slice(6).trim()}
                                                </strong>
                                              </span>
                                            ) : (
                                              <small key={`${detail}-${index}`}>
                                                {detail}
                                              </small>
                                            ),
                                        )}
                                        {!actual && exercise.notes && (
                                          <small className="comparison-exercise-note">
                                            <FileText size={9} /> {exercise.notes}
                                          </small>
                                        )}
                                      </button>
                                    ) : (
                                      <span className="empty-cell">-</span>
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </section>
            </>
          ) : tab === "library" ? (
            <ExerciseLibrary sessionName={day?.name || "la sesión activa"} onAdd={(record) => addExerciseToSession(record)} />
          ) : (
            <div className="empty-state">
              <Search size={30} />
              <h2>
                {tab === "students"
                  ? "Estudiantes"
                  : "Biblioteca de ejercicios"}
              </h2>
              <p>Esta sección estará disponible en la próxima versión.</p>
            </div>
          )}
        </div>
      </main>
      {!pdfOnly && librarySessionId !== null && <ExerciseLibrary modal
        sessionName={week?.days.find((item) => item.id === librarySessionId)?.name || "la sesión seleccionada"}
        onClose={() => setLibrarySessionId(null)} onAdd={(record) => addExerciseToSession(record, librarySessionId)} />}
      {!pdfOnly && animationTarget && <ExerciseLibrary modal onClose={() => setAnimationTarget(null)}
        onSelectAnimation={(record) => changeExerciseAnimation(animationTarget, exerciseGifUrl(record))} />}
      {!pdfOnly && demonstration && <ExerciseDemonstration key={demonstration.url} {...demonstration} onClose={() => setDemonstration(null)} />}
    </div>
  );
}

createRoot(document.getElementById("root")).render(<AppRouter />);
