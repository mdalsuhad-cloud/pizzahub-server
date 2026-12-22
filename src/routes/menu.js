
import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken, allowRoles } from "../middleware/auth.js";

const router = Router();

const menuCollection = () => getDB().collection("menuItems");

const escapeRegex = (value = "") =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const validImages = (images) =>
  Array.isArray(images) &&
  images.length <= 10 &&
  images.every(
    (image) =>
      typeof image === "string" &&
      /^https?:\/\/\S+$/i.test(image.trim())
  );

const validateItem = (body) => {
  const {
    itemName,
    category,
    description,
    price,
    location,
    images = [],
  } = body;

  if (
    typeof itemName !== "string" ||
    itemName.trim().length < 3 ||
    typeof category !== "string" ||
    !category.trim() ||
    typeof description !== "string" ||
    description.trim().length < 10 ||
    !Number.isFinite(Number(price)) ||
    Number(price) <= 0 ||
    typeof location !== "string" ||
    !location.trim() ||
    !validImages(images)
  ) {
    return null;
  }

  return {
    itemName: itemName.trim(),
    category: category.trim(),
    description: description.trim(),
    price: Number(price),
    location: location.trim(),
    images: images.map((image) => image.trim()),
  };
};

const getVendorPlan = async (vendorId) => {
  const id = String(vendorId);

  const filter = ObjectId.isValid(id)
    ? { _id: new ObjectId(id) }
    : { _id: id };

  const user = await getDB()
    .collection("user")
    .findOne(filter, {
      projection: { subscriptionPlan: 1 },
    });

  return user?.subscriptionPlan === "premium"
    ? "premium"
    : "free";
};

const ownsItem = (item, vendorId) =>
  item && String(item.vendorId) === String(vendorId);

// ========================================
// PUBLIC: Browse approved active menu items
// ========================================

router.get("/", async (req, res) => {
  try {
    const {
      search = "",
      category = "",
      location = "",
      sort = "",
    } = req.query;

    // DEBUG: Inspect database records.
    const allItems = await menuCollection()
      .find({})
      .limit(20)
      .toArray();

    console.log(
      "\n========== MENU DATABASE DEBUG =========="
    );

    console.log(
      JSON.stringify(
        allItems.map((item) => ({
          _id: item._id,
          itemName: item.itemName,
          vendorId: item.vendorId,
          status: item.status,
          isActive: item.isActive,
        })),
        null,
        2
      )
    );

    console.log(
      "Total Menu Items:",
      await menuCollection().countDocuments({})
    );

    console.log(
      "Approved Items:",
      await menuCollection().countDocuments({
        status: "approved",
      })
    );

    console.log(
      "Active Items:",
      await menuCollection().countDocuments({
        isActive: true,
      })
    );

    console.log("========================================\n");

    const query = {
      status: "approved",
      isActive: true,
    };

    if (search) {
      query.itemName = {
        $regex: escapeRegex(search),
        $options: "i",
      };
    }

    if (category) {
      query.category = String(category);
    }

    if (location) {
      query.location = {
        $regex: escapeRegex(location),
        $options: "i",
      };
    }

    const sortBy =
      sort === "price_asc"
        ? { price: 1 }
        : sort === "price_desc"
          ? { price: -1 }
          : { createdAt: -1 };

    const items = await menuCollection()
      .find(query)
      .sort(sortBy)
      .limit(100)
      .toArray();

    return res.json({
      success: true,
      data: items,
      count: items.length,
    });
  } catch (error) {
    console.error("Browse menu:", error);

    return res.status(500).json({
      success: false,
      message: "Could not load menu",
    });
  }
});

// ========================================
// VENDOR: Get own menu items
// ========================================

router.get(
  "/vendor/mine",
  verifyToken,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const items = await menuCollection()
        .find({
          vendorId: req.user.id,
        })
        .sort({ createdAt: -1 })
        .toArray();

      return res.json({
        success: true,
        data: items,
      });
    } catch (error) {
      console.error("Vendor menu:", error);

      return res.status(500).json({
        success: false,
        message: "Could not load your menu items",
      });
    }
  }
);

// ========================================
// VENDOR: Create menu item
// ========================================

router.post(
  "/",
  verifyToken,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const item = validateItem(req.body);

      if (!item) {
        return res.status(400).json({
          success: false,
          message: "Please provide valid item details and image URLs",
        });
      }

      const vendorId = String(req.user.id);

      const plan = await getVendorPlan(vendorId);

      const activeCount = await menuCollection().countDocuments({
        vendorId,
        isActive: true,
        status: { $ne: "rejected" },
      });

      if (plan === "free" && activeCount >= 3) {
        return res.status(403).json({
          success: false,
          message: "Free plan allows up to 3 active menu items",
        });
      }

      const doc = {
        ...item,
        vendorId,
        status: "pending",
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await menuCollection().insertOne(doc);

      return res.status(201).json({
        success: true,
        message: "Item submitted for admin approval",
        data: {
          ...doc,
          _id: result.insertedId,
        },
      });
    } catch (error) {
      console.error("Create menu item:", error);

      return res.status(500).json({
        success: false,
        message: "Could not create menu item",
      });
    }
  }
);

// ========================================
// VENDOR: Edit own item
// ========================================

router.put(
  "/:id",
  verifyToken,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid item ID",
        });
      }

      const item = validateItem(req.body);

      if (!item) {
        return res.status(400).json({
          success: false,
          message: "Please provide valid item details and image URLs",
        });
      }

      const filter = {
        _id: new ObjectId(id),
        vendorId: String(req.user.id),
      };

      const existing = await menuCollection().findOne(filter);

      if (!existing) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found",
        });
      }

      await menuCollection().updateOne(filter, {
        $set: {
          ...item,
          status: "pending",
          updatedAt: new Date(),
          reviewedAt: null,
          reviewedBy: null,
        },
      });

      return res.json({
        success: true,
        message: "Item updated and submitted for approval",
      });
    } catch (error) {
      console.error("Edit menu item:", error);

      return res.status(500).json({
        success: false,
        message: "Could not update menu item",
      });
    }
  }
);

// ========================================
// VENDOR: Activate / Deactivate item
// ========================================

router.patch(
  "/:id/active",
  verifyToken,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { isActive } = req.body;

      if (
        !ObjectId.isValid(id) ||
        typeof isActive !== "boolean"
      ) {
        return res.status(400).json({
          success: false,
          message: "Valid item ID and isActive value are required",
        });
      }

      const filter = {
        _id: new ObjectId(id),
        vendorId: String(req.user.id),
      };

      const item = await menuCollection().findOne(filter);

      if (!item) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found",
        });
      }

      if (isActive && item.status !== "approved") {
        return res.status(403).json({
          success: false,
          message: "Only approved items can be activated",
        });
      }

      if (isActive && !item.isActive) {
        const plan = await getVendorPlan(req.user.id);

        const activeCount = await menuCollection().countDocuments({
          vendorId: String(req.user.id),
          isActive: true,
          status: { $ne: "rejected" },
          _id: { $ne: new ObjectId(id) },
        });

        if (plan === "free" && activeCount >= 3) {
          return res.status(403).json({
            success: false,
            message: "Free plan allows up to 3 active menu items",
          });
        }
      }

      await menuCollection().updateOne(filter, {
        $set: {
          isActive,
          updatedAt: new Date(),
        },
      });

      return res.json({
        success: true,
        message: isActive
          ? "Item activated"
          : "Item deactivated",
      });
    } catch (error) {
      console.error("Toggle menu item:", error);

      return res.status(500).json({
        success: false,
        message: "Could not update item status",
      });
    }
  }
);

// ========================================
// VENDOR: Delete own item
// ========================================

router.delete(
  "/:id",
  verifyToken,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid item ID",
        });
      }

      const result = await menuCollection().deleteOne({
        _id: new ObjectId(id),
        vendorId: String(req.user.id),
      });

      if (!result.deletedCount) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found",
        });
      }

      return res.json({
        success: true,
        message: "Menu item deleted successfully",
      });
    } catch (error) {
      console.error("Delete menu item:", error);

      return res.status(500).json({
        success: false,
        message: "Could not delete menu item",
      });
    }
  }
);

// ========================================
// VENDOR: Get own item details
// ========================================

router.get(
  "/vendor/mine/:id",
  verifyToken,
  allowRoles("vendor"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid item ID",
        });
      }

      const item = await menuCollection().findOne({
        _id: new ObjectId(id),
        vendorId: String(req.user.id),
      });

      if (!item) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found",
        });
      }

      return res.json({
        success: true,
        data: item,
      });
    } catch (error) {
      console.error("Vendor item details:", error);

      return res.status(500).json({
        success: false,
        message: "Could not load item details",
      });
    }
  }
);

// ========================================
// PUBLIC: Get one approved active item
// ========================================

router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid item ID",
      });
    }

    const item = await menuCollection().findOne({
      _id: new ObjectId(id),
      status: "approved",
      isActive: true,
    });

    if (!item) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found",
      });
    }

    return res.json({
      success: true,
      data: item,
    });
  } catch (error) {
    console.error("Get menu item:", error);

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
});

export default router;
