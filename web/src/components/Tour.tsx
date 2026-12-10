"use client";
import "driver.js/dist/driver.css";
import { driver, type Driver } from "driver.js";
import { Compass } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";

/** A 10-step guided tour across pages. Progress lives in sessionStorage so it survives navigation. */
const STEPS: Array<{ path: string; el?: string; title: string; text: string }> = [
  { path: "/", el: "#tour-hero", title: "Paid ≠ Settled", text: "On Aevum a block stays soft for about 80–95 minutes until validators verify its batch. Holdfast shows both states honestly." },
  { path: "/", el: "#tour-pill", title: "The soft zone, live", text: "How many blocks are above the verified frontier right now. Everything in amber can still be rolled back." },
  { path: "/try", el: "#tour-products", title: "A real store", text: "Three digital goods priced in tUSD8. A burner wallet is created in your browser; the key never leaves it." },
  { path: "/try", el: "#tour-pay", title: "Gasless checkout", text: "You sign an EIP-3009 authorization. Our relayer pays the gas; the money goes straight into a non-custodial escrow." },
  { path: "/try", el: "#tour-delivery", title: "Delivery follows policy", text: "Small orders unlock at Paid (the merchant accepts that risk on-chain). Large ones wait for Settled." },
  { path: "/monitor", el: "#tour-monitor", title: "Measured, not assumed", text: "Lag and time-to-verified are sampled from Aevum's own zkevm_* RPC methods every few seconds." },
  { path: "/agents", el: "#tour-agents", title: "Agents pay too", text: "An HTTP 402 flow: the agent checks the price, payee and chain before it signs, and refuses hostile bodies." },
  { path: "/merchant", el: "#tour-merchant", title: "For merchants", text: "Settled vs in-flight balances, a gasless on-chain policy, and signed webhooks for every stage." },
  { path: "/proof", el: "#tour-proof", title: "Every claim has a link", text: "Deploy, real payments, settlements, rollback drills and the test report, each with a transaction or test." },
  { path: "/docs", el: "#tour-docs", title: "Build on it", text: "Integrate checkout, verify webhooks, or call the 402 API. The threat model lists each control and its test." },
];
const KEY = "holdfast:tour";

function getStep(): number | null {
  try {
    const v = sessionStorage.getItem(KEY);
    return v === null ? null : Number(v);
  } catch {
    return null;
  }
}
function setStep(i: number | null) {
  try {
    if (i === null) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, String(i));
  } catch {
    /* ignore */
  }
}

export function TourButton() {
  const router = useRouter();
  const path = usePathname();
  const drv = useRef<Driver | null>(null);

  const show = useCallback(
    (i: number) => {
      const s = STEPS[i];
      drv.current?.destroy();
      const d = driver({
        popoverClass: "holdfast-tour",
        showProgress: true,
        allowClose: true,
        overlayOpacity: 0.6,
        steps: [
          {
            element: s.el && document.querySelector(s.el) ? s.el : undefined,
            popover: {
              title: s.title,
              description: s.text,
              progressText: `${i + 1} of ${STEPS.length}`,
              showButtons: ["next", "previous", "close"],
              nextBtnText: i === STEPS.length - 1 ? "Done" : "Next →",
              prevBtnText: "← Back",
              onNextClick: () => {
                d.destroy();
                go(i + 1);
              },
              onPrevClick: () => {
                d.destroy();
                if (i > 0) go(i - 1);
              },
              onCloseClick: () => {
                setStep(null);
                d.destroy();
              },
            },
          },
        ],
      });
      drv.current = d;
      d.drive();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const go = useCallback(
    (i: number) => {
      if (i >= STEPS.length) return setStep(null);
      setStep(i);
      if (window.location.pathname !== STEPS[i].path) router.push(STEPS[i].path);
      else setTimeout(() => show(i), 50);
    },
    [router, show],
  );

  useEffect(() => {
    const i = getStep();
    if (i === null || STEPS[i]?.path !== path) return;
    const t = setTimeout(() => show(i), 600); // let the page render its targets
    return () => clearTimeout(t);
  }, [path, show]);

  return (
    <button onClick={() => go(0)} className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-muted hover:bg-ink-800 hover:text-fg" aria-label="Start the guided tour">
      <Compass className="size-4" />
      <span className="hidden xl:inline">Tour</span>
    </button>
  );
}
