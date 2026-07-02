import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB || "shopify";

console.log("URI:", uri);
console.log("DBName:", dbName);

async function run() {
  await mongoose.connect(uri, { dbName });
  console.log("Connected to Mongo");

  const collections = await mongoose.connection.db.listCollections().toArray();
  console.log("Collections:", collections.map(c => c.name));

  const settings = await mongoose.connection.db.collection("shopsettings").find({}).toArray();
  console.log("Shop Settings:", JSON.stringify(settings, null, 2));

  await mongoose.disconnect();
}

run().catch(console.error);
