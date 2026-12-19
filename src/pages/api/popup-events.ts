import type { NextApiRequest, NextApiResponse } from "next";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_KEY!);

const EVENTS = ["viewed", "clicked", "closed"] as const;
const CLOSE_METHODS = ["x", "escape"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const clip = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.length > 0 ? value.slice(0, max) : null;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  // sendBeacon may deliver the body as a string when the content type is not parsed.
  let body: Record<string, unknown> | null = null;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object") {
    return res.status(400).json({ error: "Invalid body" });
  }

  const { popup_id, event, path, device, close_method, target_url } = body;

  if (typeof popup_id !== "string" || !UUID.test(popup_id)) {
    return res.status(400).json({ error: "Invalid popup_id" });
  }
  if (!EVENTS.includes(event as (typeof EVENTS)[number])) {
    return res.status(400).json({ error: "Invalid event" });
  }
  if (close_method !== undefined && !CLOSE_METHODS.includes(close_method as (typeof CLOSE_METHODS)[number])) {
    return res.status(400).json({ error: "Invalid close_method" });
  }
  if (device !== undefined && device !== "mobile" && device !== "desktop") {
    return res.status(400).json({ error: "Invalid device" });
  }

  const { error } = await supabase.from("popup_events").insert({
    popup_id,
    event,
    path: clip(path, 300),
    device: (device as string | undefined) ?? null,
    close_method: (close_method as string | undefined) ?? null,
    target_url: clip(target_url, 500),
  });

  if (error) {
    console.error("Popup event insert error:", error);
    return res.status(500).json({ error: "Failed to save event" });
  }

  return res.status(204).end();
}
