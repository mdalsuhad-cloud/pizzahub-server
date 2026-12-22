
  import Stripe from "stripe";
  import { ObjectId } from "mongodb";
  import { getDB } from "../config/db.js";

  function getStripe() {
    const secretKey = process.env.STRIPE_SECRET_KEY;

    if (!secretKey) {
      throw new Error("STRIPE_SECRET_KEY is missing");
    }

    if (!secretKey.startsWith("sk_test_")) {
      throw new Error(
        "Stripe Test Mode is required. Use an sk_test_ secret key."
      );
    }

    return new Stripe(secretKey);
  }

  // Find Vendor using Better Auth ID, MongoDB ID or email
  async function findVendor(db, user) {
    const users = db.collection("user");

    const conditions = [];

    if (user.id) {
      conditions.push({ id: user.id });

      conditions.push({ _id: user.id });

      if (ObjectId.isValid(user.id)) {
        conditions.push({
          _id: new ObjectId(user.id),
        });
      }
    }

    if (user.email) {
      conditions.push({
        email: user.email.toLowerCase(),
      });
    }

    if (!conditions.length) {
      return null;
    }

    return users.findOne({
      $or: conditions,
    });
  }

  // Vendor Premium Checkout
  export async function createPremiumCheckout(req, res) {
    try {
      // Verify Better Auth role
      if (req.user?.role !== "vendor") {
        return res.status(403).json({
          success: false,
          message: "Only vendors can upgrade to Premium.",
        });
      }

      if (!process.env.STRIPE_PRICE_ID) {
        return res.status(500).json({
          success: false,
          message: "STRIPE_PRICE_ID is missing.",
        });
      }

      if (!process.env.CLIENT_URL) {
        return res.status(500).json({
          success: false,
          message: "CLIENT_URL is missing.",
        });
      }

      const db = getDB();

      const vendor = await findVendor(db, req.user);

      if (!vendor) {
        console.error("Vendor not found:", {
          id: req.user.id,
          email: req.user.email,
        });

        return res.status(404).json({
          success: false,
          message:
            "Vendor account not found. Please check your account in MongoDB.",
        });
      }

      // Verify database role
      if (vendor.role !== "vendor") {
        return res.status(403).json({
          success: false,
          message:
            "Your database account is not registered as a vendor. Please contact Admin.",
        });
      }

      if (vendor.subscriptionPlan === "premium") {
        return res.status(409).json({
          success: false,
          message: "You already have Premium.",
        });
      }

      const stripe = getStripe();

      // Validate Stripe Price
      const price = await stripe.prices.retrieve(
        process.env.STRIPE_PRICE_ID
      );

      if (!price.active || price.type !== "recurring") {
        return res.status(400).json({
          success: false,
          message:
            "Your Stripe Price must be an active recurring subscription price.",
        });
      }

      // Use actual MongoDB ID for webhook updates
      const vendorDbId = String(vendor._id);

      const session = await stripe.checkout.sessions.create({
        mode: "subscription",

        payment_method_types: ["card"],

        line_items: [
          {
            price: price.id,
            quantity: 1,
          },
        ],

        customer_email: vendor.email,

        client_reference_id: vendorDbId,

        metadata: {
          vendorDbId,
          vendorAuthId: String(req.user.id),
          vendorEmail: vendor.email,
          productId: process.env.STRIPE_PRODUCT_ID || "",
        },

        subscription_data: {
          metadata: {
            vendorDbId,
            vendorAuthId: String(req.user.id),
          },
        },

        success_url:
          `${process.env.CLIENT_URL}/vendor/premium/success?session_id={CHECKOUT_SESSION_ID}`,

        cancel_url:
          `${process.env.CLIENT_URL}/vendor/premium/cancel`,
      });

      return res.json({
        success: true,
        url: session.url,
      });

    } catch (error) {
      console.error("Premium checkout error:", error);

      return res.status(500).json({
        success: false,
        message:
          error.message || "Could not create Premium checkout.",
      });
    }
  }

  // Stripe Webhook
  export async function stripeWebhook(req, res) {
    const signature = req.headers["stripe-signature"];

    let event;

    try {
      if (!process.env.STRIPE_WEBHOOK_SECRET) {
        throw new Error("STRIPE_WEBHOOK_SECRET is missing.");
      }

      const stripe = getStripe();

      event = stripe.webhooks.constructEvent(
        req.body,
        signature,
        process.env.STRIPE_WEBHOOK_SECRET
      );

    } catch (error) {
      console.error("Webhook signature error:", error.message);

      return res.status(400).send(
        `Webhook Error: ${error.message}`
      );
    }

    try {
      const db = getDB();
      const users = db.collection("user");

      // Activate Premium after successful checkout
      if (event.type === "checkout.session.completed") {
        const session = event.data.object;

        if (session.mode === "subscription") {
          const vendorDbId = session.metadata?.vendorDbId;

          if (!vendorDbId) {
            console.error("Missing vendorDbId in Stripe metadata.");

            return res.status(400).json({
              success: false,
              message: "Vendor ID missing from checkout metadata.",
            });
          }

          const stripe = getStripe();

          const subscription =
            await stripe.subscriptions.retrieve(
              session.subscription
            );

          // Activate only for active or trialing subscriptions
          if (
            subscription.status === "active" ||
            subscription.status === "trialing"
          ) {
            const filter = ObjectId.isValid(vendorDbId)
              ? { _id: new ObjectId(vendorDbId) }
              : { _id: vendorDbId };

            const result = await users.updateOne(
              {
                ...filter,
                role: "vendor",
              },
              {
                $set: {
                  subscriptionPlan: "premium",
                  stripeCustomerId: String(session.customer),
                  stripeSubscriptionId: String(session.subscription),
                  subscriptionUpdatedAt: new Date(),
                },
              }
            );

            if (result.matchedCount === 0) {
              console.error(
                "Vendor not found while activating Premium:",
                vendorDbId
              );
            } else {
              console.log(
                "Premium activated for vendor:",
                vendorDbId
              );
            }
          }
        }
      }

      // Handle subscription cancellation
      if (event.type === "customer.subscription.deleted") {
        const subscription = event.data.object;

        const vendorDbId =
          subscription.metadata?.vendorDbId;

        if (vendorDbId) {
          const filter = ObjectId.isValid(vendorDbId)
            ? { _id: new ObjectId(vendorDbId) }
            : { _id: vendorDbId };

          await users.updateOne(
            {
              ...filter,
              role: "vendor",
            },
            {
              $set: {
                subscriptionPlan: "free",
                subscriptionUpdatedAt: new Date(),
              },
              $unset: {
                stripeSubscriptionId: "",
              },
            }
          );

          console.log(
            "Premium cancelled for vendor:",
            vendorDbId
          );
        }
      }

      return res.json({
        received: true,
      });

    } catch (error) {
      console.error("Webhook processing error:", error);

      return res.status(500).json({
        success: false,
        message: "Webhook processing failed.",
      });
    }
  }
