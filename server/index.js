import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { MongoClient } from "mongodb";
import { createAdminRouter } from "./admin.js";
import { createMcpRouter } from "./mcp.js";
import { createPlansRouter } from "./plans.js";

const app = express();
const port = Number(process.env.PORT || 3001);
const mongoUri = process.env.MONGODB_URI || "mongodb://root:Gatos@127.0.0.1:27017/exeplanner?authSource=admin";
const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 5000 });
let plans;

app.use(helmet());
app.use("/api/mcp", createMcpRouter({
  getPlans: () => plans,
  apiKey: process.env.MCP_API_KEY,
  publicOrigin: process.env.APP_ORIGIN,
}));
app.use("/api/admin", createAdminRouter({
  getPlans: () => plans,
  username: process.env.ADMIN_USERNAME,
  password: process.env.ADMIN_PASSWORD,
}));
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(",") || true }));
app.use(express.json({ limit: "2mb" }));
app.use(rateLimit({ windowMs: 60_000, limit: 120 }));
app.get("/api/health", (_, res) => res.json({ ok: true, database: Boolean(plans) }));
app.use(createPlansRouter({ getPlans: () => plans }));

const start = async () => {
  await client.connect();
  plans = client.db(process.env.MONGODB_DB || "exeplanner").collection("plans");
  await plans.createIndex({ studentToken: 1 }, { unique: true });
  await plans.createIndex({ prescriberToken: 1 }, { unique: true });
  app.listen(port, () => console.log(`Exeplanner API escuchando en ${port}`));
};
start().catch((error) => {
  console.error(`No se pudo conectar con MongoDB en ${mongoUri}`);
  console.error(error.message);
  process.exit(1);
});
