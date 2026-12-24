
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
      .map((x) => x.trim())
      .filter(Boolean),
  ];

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }

        return callback(new Error("Not allowed by CORS"));
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  );

  // Stripe Webhook - raw body required
  app.post(
    "/api/stripe/webhook",
    express.raw({ type: "application/json" }),
    stripeWebhook,
  );

  // Better Auth
  app.use("/api/auth", (req, res) => {
    return toNodeHandler(getAuth())(req, res);
  });

  // JSON middleware
  app.use(express.json({ limit: "2mb" }));

  // Health check
  app.get("/api/health", (req, res) =>
    res.json({
      success: true,
      message: "PizzaHub API is healthy",
    }),
  );

  // API routes
  app.use("/api/menu", menuRoutes);
  app.use("/api/orders", orderRoutes);
  app.use("/api/stripe", stripeRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/upload", uploadRoutes);

  // 404 handler
  app.use((req, res) =>
    res.status(404).json({
      success: false,
      message: "Route not found",
    }),
  );

  const port = process.env.PORT || 5000;

  connectDB()
    .then(() =>
      app.listen(port, () =>
        console.log(`PizzaHub API running on ${port}`),
      ),
    )
    .catch((err) => {
      console.error("Database connection failed:", err.message);
      process.exit(1);
    });
