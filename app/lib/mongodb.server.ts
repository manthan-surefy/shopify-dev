import mongoose from "mongoose";
import { startDelayedJobProcessor } from "./automation.server";

let isConnected = false;

export async function connectMongo() {
  if (isConnected) return;

  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set in .env");

  await mongoose.connect(uri, { dbName: process.env.MONGODB_DB || "invoice_app" });
  isConnected = true;
  console.log("✅ MongoDB connected");

  // Start background queue runner
  try {
    startDelayedJobProcessor();
  } catch (err) {
    console.error("Failed to start delayed job processor:", err);
  }
}
