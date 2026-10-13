
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const imagesRouter = require("./routes/images");
const prisma = require("./db");

const app = express();

app.use(cors({ origin: process.env.CLIENT_URL || "http://localhost:5173" }));
app.use(express.json({ limit: "100kb" }));

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

app.use("/api/images", imagesRouter);

app.use((err, req, res, next) => {
  console.error(err.message);

  if (res.headersSent) return next(err);

  res.status(500).json({ error: "An unexpected server error occurred." });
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