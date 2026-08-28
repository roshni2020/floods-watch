import { useEffect, useRef, useState } from "react";

const LIBRECHAT_URL = import.meta.env.VITE_LIBRECHAT_URL ?? "http://localhost:3080";

/**
 * LibreChat, embedded.
 *
 * The agent is the officer-facing surface: the dashboard is for a room with a
 * projector, and this is for one person with a question at three in the morning.
 * It reaches the same Postgres the dashboard reads, over MCP, with a read-only
 * connection to the four views — it has no thresholds of its own and cannot
 * raise or clear an alert. The database already decided; the agent's job is to
 * say it in a sentence someone can act on.
 *
 * A cross-origin iframe cannot be inspected from here, so there is no reliable
 * way to ask "did that load?". The first version treated a missed `onLoad` as
 * proof of failure and hid the frame — which was wrong twice over: LibreChat is
 * a heavy SPA that can take well over six seconds cold, and hiding a frame that
 * was in fact working replaced a slow chat with a permanent error page.
 *
 * So the frame is always rendered and never hidden. The help text appears
 * underneath it, only after a long wait, and only until the frame loads. A slow
 * start now looks slow instead of broken.
 */
export function Ask() {
  const [loaded, setLoaded] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), 15000);
    return () => clearTimeout(timer);
  }, []);

  const struggling = timedOut && !loaded;

  return (
    <div className="ask">
      <section className="panel">
        <header>
          <h3>Ask the network</h3>
          <span className="eyebrow">LibreChat · MCP · read-only</span>
        </header>
        <p className="hint">
          Connected to the same Postgres the dashboard reads, through the four agent-facing
          views. Try: <em>&ldquo;Why did Liping alert but Benighat did not?&rdquo;</em> — both
          are rising fast, and only one of them has rain over it.
        </p>
      </section>

      <div className="frame-wrap">
        {/* Always rendered, never hidden. If it is slow, it looks slow. */}
        <iframe
          ref={frame}
          src={LIBRECHAT_URL}
          title="LibreChat"
          onLoad={() => setLoaded(true)}
        />
      </div>

      {struggling && (
        <section className="panel">
          <div className="warn">
            <b>LibreChat has not loaded from {LIBRECHAT_URL} yet.</b> If the frame
            above is still blank, it is usually one of two things — and neither
            breaks the rest of the dashboard.
          </div>
          <ol className="reasoning">
            <li>
              It is not running. From <code>librechat-app/</code>, run{" "}
              <code>docker compose up -d</code> and give it a minute.
            </li>
            <li>
              It is refusing to be framed. Set <code>X_FRAME_OPTIONS=off</code> in{" "}
              <code>librechat-app/.env</code>, then{" "}
              <code>docker compose up -d --force-recreate api</code>. See{" "}
              <code>librechat/AGENT.md</code>.
            </li>
          </ol>
          <a className="btn primary" href={LIBRECHAT_URL} target="_blank" rel="noreferrer">
            Open LibreChat in a new tab
          </a>
        </section>
      )}
    </div>
  );
}
