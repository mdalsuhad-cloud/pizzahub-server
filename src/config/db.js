
import dns from "node:dns";
import { MongoClient } from "mongodb";

// Use Google DNS for MongoDB SRV lookup
dns.setServers(["8.8.8.8", "8.8.4.4"]);

let client;
let db;

export async function connectDB() {
  if (db) return db;

  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error("MONGODB_URI is missing from .env");
  }

  client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 15000,
    connectTimeoutMS: 15000,
  });

  await client.connect();

  db = client.db(process.env.DB_NAME || "pizzahub");

  console.log("MongoDB connected");

  return db;
}

export function getDB() {
  if (!db) {
    throw new Error("Database not connected");
  }

  return db;
}
