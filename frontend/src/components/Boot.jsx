import { useState } from "react";
import { MARK } from "@/components/brand/paths";

// The loading screen from index.html (styles live there too), shown while the app checks the sign-in or loads the
// staff screens. It picks up the same fade and moving bar, so the hand-over from the page to the app doesn't jump.
export function BootScreen() {
  const [style] = useState(() => {
    const t = typeof performance !== "undefined" ? Math.round(performance.now()) : 10000;
    return { animationDelay: `${150 - t}ms`, "--boot-t": `${-(t % 1100)}ms` };
  });
  return (
    <div className="boot" style={style}>
      <svg viewBox={`0 0 ${MARK.w} ${MARK.h}`} fillRule="evenodd" aria-hidden="true"><path className="s" d={MARK.s} /><path className="a" d={MARK.a} /></svg>
      <i aria-hidden="true" />
      <span role="status" className="sr-only">Loading</span>
    </div>
  );
}
