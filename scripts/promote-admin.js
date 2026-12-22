
import "dotenv/config";
import { connectDB, getDB } from "../src/config/db.js";

async function promoteAdmin() {
  try {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();

    if (!email) {
      throw new Error("ADMIN_EMAIL is missing from .env");
    }

    await connectDB();

    const users = getDB().collection("user");

    const user = await users.findOne({ email });

    if (!user) {
      throw new Error(
        "User not found. Register this email before promoting it."
      );
    }

    const result = await users.updateOne(
      { _id: user._id, email },
      {
        $set: {
          role: "admin",
          subscriptionPlan: "free",
          updatedAt: new Date(),
        },
      }
    );

    if (!result.matchedCount) {
      throw new Error("Could not find the account to update");
    }

    console.log(`Admin role assigned to ${email}`);
  } catch (error) {
    console.error("Admin setup failed:", error.message);
    process.exitCode = 1;
  } finally {
    process.exit();
  }
}

promoteAdmin();
