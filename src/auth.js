
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { createAuthMiddleware } from "better-auth/api";
import { getDB } from "./config/db.js";

let authInstance;

function getTrustedOrigins() {
  const configuredOrigins = (process.env.CLIENT_URL || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    ...configuredOrigins,
  ].filter(
    (origin, index, origins) =>
      origins.indexOf(origin) === index
  );
}

export function getAuth() {
  if (authInstance) return authInstance;

  const db = getDB();
  const secret = process.env.BETTER_AUTH_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error(
      "BETTER_AUTH_SECRET must contain at least 32 characters."
    );
  }

  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();

  const googleEnabled =
    Boolean(googleClientId) && Boolean(googleClientSecret);

  console.log(
    googleEnabled
      ? "Google authentication enabled."
      : "Google authentication is disabled."
  );

  authInstance = betterAuth({
    database: mongodbAdapter(db),

    secret,

    baseURL:
      process.env.BETTER_AUTH_URL || "http://localhost:5000",

    trustedOrigins: getTrustedOrigins(),

    session: {
      cookieCache: {
        enabled: false,
      },
    },

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,

      // Sign Up-এর পর অটোমেটিক Login বন্ধ
      autoSignIn: false,
    },

    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return;

        const body = ctx.body || {};
        const password = body.password;
        const requestedRole = body.requestedRole || "customer";

        if (
          typeof password !== "string" ||
          password.length < 6 ||
          !/[A-Z]/.test(password) ||
          !/[a-z]/.test(password)
        ) {
          throw new Error(
            "Password must contain at least 6 characters, one uppercase letter and one lowercase letter."
          );
        }

        if (!["customer", "vendor"].includes(requestedRole)) {
          throw new Error("Invalid account role.");
        }

        // কেউ নিজে থেকে admin বা role পরিবর্তন করতে পারবে না।
        if (body.role && body.role !== "customer") {
          throw new Error("Invalid account role.");
        }
      }),
    },

    // Registration-এর সময় requestedRole থেকে actual role নির্ধারণ
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const requestedRole =
              user.requestedRole === "vendor"
                ? "vendor"
                : "customer";

            return {
              data: {
                ...user,
                role: requestedRole,
                requestedRole,
                subscriptionPlan: "free",
              },
            };
          },
        },
      },
    },

    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "customer",
          input: false,
        },

        requestedRole: {
          type: "string",
          required: false,
          defaultValue: "customer",
          input: true,
        },

        subscriptionPlan: {
          type: "string",
          required: false,
          defaultValue: "free",
          input: false,
        },
      },
    },

    socialProviders: googleEnabled
      ? {
          google: {
            clientId: googleClientId,
            clientSecret: googleClientSecret,
          },
        }
      : {},
  });

  return authInstance;
}
