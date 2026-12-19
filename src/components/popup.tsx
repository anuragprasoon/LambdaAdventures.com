import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import mixpanel from "mixpanel-browser";

export type Campaign = {
  id: string;
  name: string;
  image_desktop: string;
  image_mobile: string | null;
  link_url: string | null;
  alt_text: string;
  delay_seconds: number;
  frequency: "once" | "session" | "daily";
  until_date: string;
};

type EventName = "viewed" | "clicked" | "closed";
type TrackExtra = { close_method?: "x" | "escape"; target_url?: string };

const storageKey = (id: string) => `popup:${id}`;
const todayKey = () => new Date().toISOString().slice(0, 10);
const isMobile = () => window.matchMedia("(max-width: 639px)").matches;

function isDismissed(c: Campaign): boolean {
  try {
    if (c.frequency === "session") return sessionStorage.getItem(storageKey(c.id)) !== null;
    const stored = localStorage.getItem(storageKey(c.id));
    if (stored === null) return false;
    if (c.frequency === "daily") return stored === todayKey();
    return true; // "once"
  } catch {
    return false; // storage blocked: show the popup rather than hide it
  }
}

function markDismissed(c: Campaign) {
  try {
    if (c.frequency === "session") sessionStorage.setItem(storageKey(c.id), "1");
    else if (c.frequency === "daily") localStorage.setItem(storageKey(c.id), todayKey());
    else localStorage.setItem(storageKey(c.id), "1");
  } catch {
    // ignore: storage unavailable
  }
}

// Sends to Mixpanel (client analytics) and to our API (stored in Supabase).
// sendBeacon keeps the request alive when a click navigates away.
function track(event: EventName, c: Campaign, extra: TrackExtra = {}) {
  const path = window.location.pathname;
  const device = isMobile() ? "mobile" : "desktop";

  try {
    mixpanel.track(
      `popup_${event}`,
      { popup_id: c.id, popup_name: c.name, path, device, ...extra },
      { transport: "sendBeacon" } as never,
    );
  } catch {
    // analytics must never break the popup
  }

  const payload = JSON.stringify({ popup_id: c.id, event, path, device, ...extra });
  const sent =
    typeof navigator !== "undefined" &&
    navigator.sendBeacon?.("/api/popup-events", new Blob([payload], { type: "application/json" }));
  if (!sent) {
    fetch("/api/popup-events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  }
}

export default function PopUp() {
  const router = useRouter();
  const path = router.asPath.split(/[?#]/)[0];

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [visible, setVisible] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const viewedKey = useRef<string | null>(null);

  // Load the campaign for this page, then show it after its delay.
  // Runs on first load and on every client-side route change.
  useEffect(() => {
    setVisible(false);
    setCampaign(null);

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    fetch(`/api/popup?path=${encodeURIComponent(path)}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((c: Campaign | null) => {
        if (!c || isDismissed(c) || Date.parse(c.until_date) <= Date.now()) return;
        setCampaign(c);
        timer = setTimeout(() => setVisible(true), c.delay_seconds * 1000);
      })
      .catch(() => {
        // aborted or failed: show nothing
      });

    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [path]);

  const close = (method: "x" | "escape") => {
    if (!campaign) return;
    track("closed", campaign, { close_method: method });
    markDismissed(campaign);
    setVisible(false);
  };

  // Escape closes the popup, and focus moves to the close button when it opens.
  useEffect(() => {
    if (!visible || !campaign) return;
    closeButtonRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        track("closed", campaign, { close_method: "escape" });
        markDismissed(campaign);
        setVisible(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, campaign]);

  if (!campaign || !visible) return null;

  // Count one view per campaign per page, when the image has loaded.
  const onImageLoad = () => {
    const key = `${campaign.id}|${path}`;
    if (viewedKey.current === key) return;
    viewedKey.current = key;
    track("viewed", campaign);
  };

  const onLinkClick = () => {
    track("clicked", campaign, { target_url: campaign.link_url ?? "" });
    markDismissed(campaign);
  };

  const image = (
    <picture>
      {campaign.image_mobile && (
        <source media="(max-width: 639px)" srcSet={campaign.image_mobile} />
      )}
      <img
        src={campaign.image_desktop}
        alt={campaign.alt_text}
        className="rounded w-full h-auto"
        onLoad={onImageLoad}
        onError={() => setVisible(false)}
      />
    </picture>
  );

  const link = campaign.link_url;
  let content = image;
  if (link) {
    content = link.startsWith("/") ? (
      <Link href={link} onClick={onLinkClick} className="block">
        {image}
      </Link>
    ) : (
      <a href={link} onClick={onLinkClick} className="block" target="_blank" rel="noopener noreferrer">
        {image}
      </a>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={campaign.name}
      className="fixed z-[2] top-10 left-1/2 -translate-x-1/2 w-[90%] sm:w-[70%] p-4 sm:p-10 rounded text-black"
    >
      <button
        ref={closeButtonRef}
        type="button"
        aria-label="Close"
        onClick={() => close("x")}
        className="bg-white rounded-full p-2 m-2 absolute right-6 top-6 z-10"
      >
        X
      </button>
      {content}
    </div>
  );
}
