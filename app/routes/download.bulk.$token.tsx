import type { LoaderFunctionArgs } from "react-router";
import { connectMongo } from "../lib/mongodb.server";
import { TempExport } from "../lib/models.server";

export const loader = async ({ params }: LoaderFunctionArgs) => {
  const { token } = params;
  if (!token) return new Response("Not found", { status: 404 });

  await connectMongo();

  const tempExport = await TempExport.findOne({ token });
  if (!tempExport) {
    return new Response("Export file not found or expired.", { status: 404 });
  }

  const response = new Response(new Uint8Array(tempExport.data), {
    status: 200,
    headers: {
      "Content-Type": tempExport.content_type,
      "Content-Disposition": `attachment; filename="${tempExport.filename}"`,
    },
  });

  // Delete the temporary record to clean up space immediately
  await TempExport.deleteOne({ _id: tempExport._id });

  return response;
};
