import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB || "shopify";

async function run() {
  await mongoose.connect(uri, { dbName });
  console.log("Connected to Mongo");

  const shops = await mongoose.connection.db.collection("shops").find({}).toArray();
  console.log("Shops:", JSON.stringify(shops, null, 2));

  await mongoose.disconnect();
}

run().catch(console.error);
