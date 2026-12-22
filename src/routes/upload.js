
import { Router } from "express";
import multer from "multer";
import { verifyToken, allowRoles } from "../middleware/auth.js";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (req, file, callback) => {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
    ];

    if (!allowedTypes.includes(file.mimetype)) {
      return callback(
        new Error("Only JPG, PNG and WEBP images are allowed.")
      );
    }

    callback(null, true);
  },
});

router.post(
  "/image",
  verifyToken,
  allowRoles("vendor"),
  upload.single("image"),
  async (req, res) => {
    try {
      const apiKey = process.env.IMGBB_API_KEY;

      if (!apiKey) {
        return res.status(500).json({
          success: false,
          message: "Image upload service is not configured.",
        });
      }

      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "Please select an image.",
        });
      }

      const formData = new FormData();

      const imageBlob = new Blob([req.file.buffer], {
        type: req.file.mimetype,
      });

      formData.append("image", imageBlob, req.file.originalname);

      const response = await fetch(
        `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          body: formData,
        }
      );

      const result = await response.json();

      if (!response.ok || !result.success || !result.data?.url) {
        console.error("ImgBB upload failed:", result.error?.message);

        return res.status(502).json({
          success: false,
          message: "Image upload failed. Please try again.",
        });
      }

      return res.status(201).json({
        success: true,
        message: "Image uploaded successfully.",
        data: {
          url: result.data.url,
          displayUrl: result.data.display_url,
          deleteUrl: result.data.delete_url,
        },
      });
    } catch (error) {
      console.error("Image upload error:", error);

      return res.status(500).json({
        success: false,
        message: "Could not upload image.",
      });
    }
  }
);

// Multer errors
router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({
      success: false,
      message:
        error.code === "LIMIT_FILE_SIZE"
          ? "Image must be 5 MB or smaller."
          : "Image upload limit exceeded.",
    });
  }

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.message || "Invalid image upload.",
    });
  }

  next();
});

export default router;
