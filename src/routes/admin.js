
import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken, allowRoles } from "../middleware/auth.js";

const router = Router();

router.use(verifyToken, allowRoles("admin"));

const db = () => getDB();

const userIdFilter = (id) => {
  const conditions = [{ _id: id }];

  if (ObjectId.isValid(id) && String(new ObjectId(id)) === id) {
    conditions.push({ _id: new ObjectId(id) });
  }

  return { $or: conditions };
};

const escapeRegex = (value = "") =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ADMIN DASHBOARD OVERVIEW
router.get("/overview", async (req, res) => {
  try {
    const [
      totalUsers,
      totalVendors,
      totalCustomers,
      totalItems,
      pendingItems,
      approvedItems,
      rejectedItems,
      totalOrders,
      pendingOrders,
      totalTransactions,
    ] = await Promise.all([
      db().collection("user").countDocuments(),
      db().collection("user").countDocuments({ role: "vendor" }),
      db().collection("user").countDocuments({ role: "customer" }),
      db().collection("menuItems").countDocuments(),
      db().collection("menuItems").countDocuments({ status: "pending" }),
      db().collection("menuItems").countDocuments({ status: "approved" }),
      db().collection("menuItems").countDocuments({ status: "rejected" }),
      db().collection("orders").countDocuments(),
      db().collection("orders").countDocuments({ status: "pending" }),
      db().collection("transactions").countDocuments(),
    ]);

    return res.json({
      success: true,
      data: {
        totalUsers,
        totalVendors,
        totalCustomers,
        totalItems,
        pendingItems,
        approvedItems,
        rejectedItems,
        totalOrders,
        pendingOrders,
        totalTransactions,
      },
    });
  } catch (error) {
    console.error("Admin overview:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load dashboard",
    });
  }
});

// ADMIN: List menu items. Default status is pending.
// Use ?status=all to load every status.
router.get("/menu-items", async (req, res) => {
  try {
    const { status = "pending" } = req.query;
    const filter = {};

    if (status !== "all") {
      if (!["pending", "approved", "rejected"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid menu status",
        });
      }
      filter.status = status;
    }

    const items = await db()
      .collection("menuItems")
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();

    return res.json({ success: true, data: items });
  } catch (error) {
    console.error("Load admin menu items:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load menu items",
    });
  }
});

// ADMIN: Approve or reject a menu item
router.patch("/menu-items/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID",
      });
    }

    if (!["approved", "rejected"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be approved or rejected",
      });
    }

    const result = await db()
      .collection("menuItems")
      .updateOne(
        { _id: new ObjectId(id), status: "pending" },
        {
          $set: {
            status,
            reviewedAt: new Date(),
            reviewedBy: req.user.id,
            updatedAt: new Date(),
          },
        },
      );

    if (!result.matchedCount) {
      return res.status(404).json({
        success: false,
        message: "Pending menu item not found",
      });
    }

    return res.json({
      success: true,
      message: `Menu item ${status} successfully`,
    });
  } catch (error) {
    console.error("Menu approval:", error);
    return res.status(500).json({
      success: false,
      message: "Could not update menu item",
    });
  }
});

// ADMIN: List customers and vendors with optional search/filter
router.get("/users", async (req, res) => {
  try {
    const { search = "", role = "all" } = req.query;

    if (!["all", "customer", "vendor"].includes(role)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user role filter",
      });
    }

    const filter = {
      role:
        role === "all"
          ? { $in: ["customer", "vendor"] }
          : role,
    };

    if (search) {
      const regex = {
        $regex: escapeRegex(search),
        $options: "i",
      };

      filter.$or = [{ name: regex }, { email: regex }];
    }

    const users = await db()
      .collection("user")
      .find(filter, {
        projection: {
          name: 1,
          email: 1,
          role: 1,
          requestedRole: 1,
          subscriptionPlan: 1,
          image: 1,
          createdAt: 1,
        },
      })
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();

    return res.json({ success: true, data: users });
  } catch (error) {
    console.error("Load admin users:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load users",
    });
  }
});

// ADMIN: Approve a vendor request or promote a customer
router.patch("/users/:id/vendor", async (req, res) => {
  try {
    const userId = req.params.id;
    const users = db().collection("user");

    const filter = {
      ...userIdFilter(userId),
      role: "customer",
    };

    const existingUser = await users.findOne(userIdFilter(userId));

    if (!existingUser) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (existingUser.role === "admin") {
      return res.status(403).json({
        success: false,
        message: "Admin role cannot be changed here",
      });
    }

    if (existingUser.role === "vendor") {
      return res.status(409).json({
        success: false,
        message: "This user is already a vendor",
      });
    }

    const result = await users.updateOne(filter, {
      $set: {
        role: "vendor",
        requestedRole: "vendor",
        updatedAt: new Date(),
      },
    });

    if (!result.matchedCount) {
      return res.status(409).json({
        success: false,
        message: "Could not approve this vendor",
      });
    }

    return res.json({
      success: true,
      message: "Vendor approved successfully",
    });
  } catch (error) {
    console.error("Vendor approval:", error);
    return res.status(500).json({
      success: false,
      message: "Could not approve vendor",
    });
  }
});

// ADMIN: View transactions
router.get("/transactions", async (req, res) => {
  try {
    const transactions = await db()
      .collection("transactions")
      .find({})
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();

    return res.json({
      success: true,
      data: transactions,
    });
  } catch (error) {
    console.error("Load transactions:", error);
    return res.status(500).json({
      success: false,
      message: "Could not load transactions",
    });
  }
});

export default router;
