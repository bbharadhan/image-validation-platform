require("dotenv").config();

const express = require("express");
const cors = require("cors");
const imagesRouter = require("./routes/images");
const prisma = require("./db");
const app = express();

const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  process.env.CLIENT_URL
].filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json({ limit: "100kb" }));

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

app.use("/api/images", imagesRouter);

app.use((err, req, res, next) => {
  console.error("API Error:", err);

  if (res.headersSent) return next(err);

  res.status(err.status || 500).json({
    error: err.message || "An unexpected server error occurred.",
  });
});

const port = Number(process.env.PORT) || 5000;

const server = app.listen(port, () => {
  console.log(`Image validation API running on http://localhost:${port}`);
});

async function shutdown() {
  server.close();
  await prisma.$disconnect();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);