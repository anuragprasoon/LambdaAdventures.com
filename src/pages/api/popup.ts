import type { NextApiRequest, NextApiResponse } from "next";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_KEY!);

// Fields the browser needs. Targeting and priority stay on the server.
const PUBLIC_FIELDS =
  "id,name,image_desktop,image_mobile,link_url,alt_text,delay_seconds,frequency,until_date";

function normalisePath(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

// Patterns: "*" = every page, "/trek/*" = /trek and anything under it, "/bike" = exact match.
function targetMatches(patterns: string[] | null, path: string): boolean {
  if (!patterns?.length) return false;
  return patterns.some((p) => {
    if (p === "*") return true;
    if (p.endsWith("/*")) {
      const base = p.slice(0, -2);
      return path === base || path.startsWith(base + "/");
    }
    return p === path;
  });
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const raw = req.query.path;
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > 300) {
    return res.status(400).json({ error: "Invalid path" });
  }
  const path = normalisePath(raw.split(/[?#]/)[0]);

  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("popups")
    .select(`${PUBLIC_FIELDS},target_paths,priority,starts_at`)
    .eq("is_active", true)
    .or(`starts_at.is.null,starts_at.lte.${nowIso}`)
    .gt("until_date", nowIso)
    .order("priority", { ascending: false })
    .order("starts_at", { ascending: false, nullsFirst: false })
    .limit(50);

  if (error) {
    console.error("Popup fetch error:", error);
    return res.status(500).json({ error: "Failed to load popup" });
  }

  const match = (data ?? []).find((row) => targetMatches(row.target_paths, path));

  // Short edge cache: changes in Supabase reach visitors within about a minute.
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");

  if (!match) return res.status(200).json(null);

  const { target_paths, priority, starts_at, ...publicFields } = match;
  return res.status(200).json(publicFields);
}
