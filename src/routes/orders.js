
import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken, allowRoles } from "../middleware/auth.js";

const router = Router();

const ordersCollection = () => getDB().collection("orders");
const menuCollection = () => getDB().collection("menuItems");

const ACTIVE_STATUSES = ["pending", "accepted"];

function isValidDeliveryDate(value) {
  if (typeof value !== "string" || !value.trim()) return false;

  const date = new Date(`${value}T23:59:59`);

  return !Number.isNaN(date.getTime()) && date > new Date();
}

function isValidAddress(value) {
  return (
    typeof value === "string" &&
    value.trim().length >= 5 &&
    value.trim().length <= 500
  );
}

function normalizeMessage(value) {
  return typeof value === "string" ? value.trim().slice(0, 1000) : "";
}

// ======================================================
// CUSTOMER: CREATE SINGLE ORDER (BACKWARD COMPATIBILITY)
// POST /api/orders
// ======================================================

router.post(
  "/",
  verifyToken,
  allowRoles("customer"),
  async (req, res) => {
    try {
      const {
        itemId,
        deliveryDate,
        deliveryAddress,
        message = "",
      } = req.body;

      if (
        !itemId ||
        !ObjectId.isValid(itemId) ||
        !isValidDeliveryDate(deliveryDate) ||
        !isValidAddress(deliveryAddress)
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide valid order and delivery information.",
        });
      }

      const db = getDB();

      const item = await menuCollection().findOne({
        _id: new ObjectId(itemId),
        status: "approved",
        isActive: true,
      });

      if (!item) {
        return res.status(404).json({
          success: false,
          message: "Pizza not found or currently unavailable.",
        });
      }

      if (String(item.vendorId) === String(req.user.id)) {
        return res.status(403).json({
          success: false,
          message: "You cannot order your own pizza.",
        });
      }

      const duplicate = await ordersCollection().findOne({
        itemId: String(item._id),
        vendorId: String(item.vendorId),
        customerId: String(req.user.id),
        deliveryDate,
        status: { $in: ACTIVE_STATUSES },
      });

      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: "You already have an active order for this pizza and date.",
        });
      }

      const price = Number(item.price);

      if (!Number.isFinite(price) || price <= 0) {
        return res.status(400).json({
          success: false,
          message: "This pizza has an invalid price.",
        });
      }

      const now = new Date();

      const order = {
        batchId: new ObjectId().toString(),
        itemId: String(item._id),
        vendorId: String(item.vendorId),
        customerId: String(req.user.id),

        itemName: item.itemName,
        itemImage: item.images?.[0] || "",

        price,
        quantity: 1,
        totalPrice: price,

        deliveryDate,
        deliveryAddress: deliveryAddress.trim(),
        message: normalizeMessage(message),

        status: "pending",
        createdAt: now,
        updatedAt: now,
      };

      const result = await ordersCollection().insertOne(order);

      return res.status(201).json({
        success: true,
        message: "Order placed successfully.",
        data: {
          ...order,
          _id: result.insertedId,
        },
      });
    } catch (error) {
      console.error("Create single order error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to place order.",
      });
    }
  }
);

// ======================================================
// CUSTOMER: CHECKOUT CART
// POST /api/orders/checkout
// ======================================================

router.post(
  "/checkout",
  verifyToken,
  allowRoles("customer"),
  async (req, res) => {
    try {
      const {
        items,
        deliveryDate,
        deliveryAddress,
        message = "",
      } = req.body;

      if (
        !Array.isArray(items) ||
        items.length < 1 ||
        items.length > 20
      ) {
        return res.status(400).json({
          success: false,
          message: "Your cart must contain between 1 and 20 pizzas.",
        });
      }

      if (
        !isValidDeliveryDate(deliveryDate) ||
        !isValidAddress(deliveryAddress)
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide valid delivery information.",
        });
      }

      // Validate item IDs and quantities.
      const seenIds = new Set();

      for (const cartItem of items) {
        const { itemId, quantity } = cartItem || {};

        if (
          typeof itemId !== "string" ||
          !/^[a-fA-F0-9]{24}$/.test(itemId) ||
          seenIds.has(itemId) ||
          !Number.isInteger(quantity) ||
          quantity < 1 ||
          quantity > 20
        ) {
          return res.status(400).json({
            success: false,
            message: "Your cart contains invalid pizza information.",
          });
        }

        seenIds.add(itemId);
      }

      const db = getDB();

      const objectIds = items.map(
        (item) => new ObjectId(item.itemId)
      );

      // Fetch current database products.
      const pizzas = await menuCollection()
        .find({
          _id: { $in: objectIds },
          status: "approved",
          isActive: true,
        })
        .toArray();

      if (pizzas.length !== items.length) {
        return res.status(400).json({
          success: false,
          message: "One or more pizzas are unavailable. Please refresh your cart.",
        });
      }

      // All products must belong to the same vendor.
      const vendorIds = new Set(
        pizzas.map((pizza) => String(pizza.vendorId))
      );

      if (vendorIds.size !== 1) {
        return res.status(400).json({
          success: false,
          message: "Please order pizzas from one vendor at a time.",
        });
      }

      const vendorId = String(pizzas[0].vendorId);

      if (vendorId === String(req.user.id)) {
        return res.status(403).json({
          success: false,
          message: "You cannot order your own pizzas.",
        });
      }

      // Build orders using database prices, never client prices.
      const pizzaMap = new Map(
        pizzas.map((pizza) => [String(pizza._id), pizza])
      );

      const now = new Date();
      const batchId = new ObjectId().toString();

      const orderDocuments = items.map((cartItem) => {
        const pizza = pizzaMap.get(cartItem.itemId);
        const price = Number(pizza.price);

        if (!Number.isFinite(price) || price <= 0) {
          throw new Error(`Invalid price for pizza: ${pizza.itemName}`);
        }

        const quantity = cartItem.quantity;

        return {
          batchId,

          itemId: String(pizza._id),
          vendorId,
          customerId: String(req.user.id),

          itemName: pizza.itemName,
          itemImage: pizza.images?.[0] || "",

          price,
          quantity,
          totalPrice: Number((price * quantity).toFixed(2)),

          deliveryDate,
          deliveryAddress: deliveryAddress.trim(),
          message: normalizeMessage(message),

          status: "pending",
          createdAt: now,
          updatedAt: now,
        };
      });

      // Check duplicate orders before inserting anything.
      const duplicateChecks = await Promise.all(
        orderDocuments.map((order) =>
          ordersCollection().findOne({
            itemId: order.itemId,
            vendorId: order.vendorId,
            customerId: order.customerId,
            deliveryDate: order.deliveryDate,
            status: { $in: ACTIVE_STATUSES },
          })
        )
      );

      if (duplicateChecks.some(Boolean)) {
        return res.status(409).json({
          success: false,
          message: "One or more pizzas already have active orders for this delivery date.",
        });
      }

      const result = await ordersCollection().insertMany(
        orderDocuments,
        { ordered: true }
      );

      const createdOrders = orderDocuments.map((order, index) => ({
        ...order,
        _id: result.insertedIds[index],
      }));

      const grandTotal = createdOrders.reduce(
        (total, order) => total + order.totalPrice,
        0
      );

      return res.status(201).json({
        success: true,
        message: "Your order has been placed successfully!",
        batchId,
        count: createdOrders.length,
        grandTotal: Number(grandTotal.toFixed(2)),
        data: createdOrders,
      });
    } catch (error) {
      console.error("Cart checkout error:", error);

      return res.status(500).json({
        success: false,
        message: "Checkout failed. Please try again.",
      });
    }
  }
);

// ======================================================
// CUSTOMER: GET OWN ORDER HISTORY
// GET /api/orders/mine
// ======================================================

router.get(
  "/mine",
  verifyToken,
  allowRoles("customer"),
  async (req, res) => {
    try {
      const orders = await ordersCollection()
        .find({
          customerId: String(req.user.id),
        })
        .sort({ createdAt: -1 })
        .toArray();

      return res.json({
        success: true,
        count: orders.length,
        data: orders,
      });
    } catch (error) {
      console.error("Customer order history error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to load order history.",
      });
    }
  }
);

// ======================================================
// CUSTOMER: GET SINGLE ORDER
// GET /api/orders/:id
// ======================================================

router.get(
  "/:id",
  verifyToken,
  allowRoles("customer"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID.",
        });
      }

      const order = await ordersCollection().findOne({
        _id: new ObjectId(id),
        customerId: String(req.user.id),
      });

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Order not found.",
        });
      }

      return res.json({
        success: true,
        data: order,
      });
    } catch (error) {
      console.error("Get single order error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to load order.",
      });
    }
  }
);

// ======================================================
// CUSTOMER: CANCEL PENDING ORDER
// PATCH /api/orders/:id/cancel
// ======================================================

router.patch(
  "/:id/cancel",
  verifyToken,
  allowRoles("customer"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID.",
        });
      }

      const result = await ordersCollection().updateOne(
        {
          _id: new ObjectId(id),
          customerId: String(req.user.id),
          status: "pending",
        },
        {
          $set: {
            status: "cancelled",
            updatedAt: new Date(),
          },
        }
      );

      if (!result.modifiedCount) {
        return res.status(409).json({
          success: false,
          message: "This order cannot be cancelled.",
        });
      }

      return res.json({
        success: true,
        message: "Order cancelled successfully.",
      });
    } catch (error) {
      console.error("Cancel order error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to cancel order.",
      });
    }
  }
);

// ======================================================
// VENDOR: GET OWN ORDERS
// GET /api/orders/vendor/mine
// ======================================================

router.get(
  "/vendor/mine",
  verifyToken,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const orders = await ordersCollection()
        .find({
          vendorId: String(req.user.id),
        })
        .sort({ createdAt: -1 })
        .toArray();

      return res.json({
        success: true,
        count: orders.length,
        data: orders,
      });
    } catch (error) {
      console.error("Vendor orders error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to load vendor orders.",
      });
    }
  }
);

// ======================================================
// VENDOR: ACCEPT OR REJECT ORDER
// PATCH /api/orders/:id/vendor-status
// ======================================================

router.patch(
  "/:id/vendor-status",
  verifyToken,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID.",
        });
      }

      if (!["accepted", "rejected"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Status must be accepted or rejected.",
        });
      }

      const result = await ordersCollection().updateOne(
        {
          _id: new ObjectId(id),
          vendorId: String(req.user.id),
          status: "pending",
        },
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      if (!result.modifiedCount) {
        return res.status(409).json({
          success: false,
          message: "This order is no longer pending or cannot be updated.",
        });
      }

      return res.json({
        success: true,
        message: `Order ${status} successfully.`,
      });
    } catch (error) {
      console.error("Vendor order status error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update order status.",
      });
    }
  }
);

export default router;
