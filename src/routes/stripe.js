
import { Router } from "express";

import {
  createPremiumCheckout,
  stripeWebhook,
} from "../controllers/stripeController.js";

import {
  verifyToken,
  allowRoles,
} from "../middleware/auth.js";

const router = Router();

// Stripe Webhook
// Must receive raw request body.
router.post(
  "/webhook",
  Router.raw({ type: "application/json" }),
  stripeWebhook
);

// Vendor Premium Subscription Checkout
router.post(
  "/premium/checkout",
  verifyToken,
  allowRoles("vendor"),
  createPremiumCheckout
);

export default router;
