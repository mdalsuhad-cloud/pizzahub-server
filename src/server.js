
import "dotenv/config";
import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";

import uploadRoutes from "./routes/upload.js";
import { connectDB } from "./config/db.js";
import { getAuth } from "./auth.js";

import menuRoutes from "./routes/menu.js";
import orderRoutes from "./routes/orders.js";
import stripeRoutes from "./routes/stripe.js";
import adminRoutes from "./routes/admin.js";

import { stripeWebhook } from "./controllers/stripeController.js";

const app = express();

const allowedOrigins = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",

  ...(process.env.CLIENT_URL || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean),
];

const uniqueOrigins = [...new Set(allowedOrigins)];

// CORS
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, true);
      }

      const normalizedOrigin = origin.replace(/\/$/, "");

      if (uniqueOrigins.includes(normalizedOrigin)) {
        return callback(null, true);
      }

      console.error("Blocked CORS origin:", origin);

      return callback(new Error("Not allowed by CORS"));
    },

    credentials: true,

    methods: [
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ],
  })
);

// Stripe Webhook - before JSON middleware
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json" }),
  stripeWebhook
);

// Better Auth - Express 5
// Must be before express.json()
app.all("/api/auth/*splat", (req, res) => {
  return toNodeHandler(getAuth())(req, res);
});

// JSON middleware
app.use(express.json({ limit: "2mb" }));

// Health check
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "PizzaHub API is healthy",
  });
});

// API routes
app.use("/api/menu", menuRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/stripe", stripeRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/upload", uploadRoutes);

// 404
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

// Error handler
app.use((err, req, res, next) => {
  console.error("Server error:", err);

  if (res.headersSent) {
    return next(err);
  }

  res.status(500).json({
    success: false,
    message: "Internal server error",
  });
});

export default app;

// Local server
if (process.env.VERCEL !== "1") {
  const port = process.env.PORT || 5000;

  connectDB()
    .then(() => {
      app.listen(port, () => {
        console.log(`PizzaHub API running on port ${port}`);
        console.log("Allowed frontend origins:", uniqueOrigins);
      });
    })
    .catch((err) => {
      console.error("Database connection failed:", err);
      process.exit(1);
    });
}
