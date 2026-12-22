
  import { Router } from "express";
  import {
    createPremiumCheckout,
  } from "../controllers/stripeController.js";
  import {
    verifyToken,
    allowRoles,
  } from "../middleware/auth.js";

  const router = Router();

  // Vendor Premium Subscription Checkout
  router.post(
    "/premium/checkout",
    verifyToken,
    allowRoles("vendor"),
    createPremiumCheckout,
  );

  export default router;
