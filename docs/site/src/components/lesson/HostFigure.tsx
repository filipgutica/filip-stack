// Where each piece sits, top to bottom along one change: AGENTS.md, loaded
// every session, and skills and docs, loaded when a task needs them, feed the
// host; the sandbox surrounds the agent, a deny rule keeps it out of .env, the
// Stop hook guards its exit, and required CI guards the main branch. Motion
// builds the stack in that order; the base styles are the final state. HTML
// rather than SVG, so labels wrap at any text size.

export default function HostFigure() {
  return (
    <div
      className="host-map"
      role="img"
      aria-label="AGENTS.md, loaded every session, and skills and docs, loaded when a task needs them, feed the host. Inside the host, a sandbox surrounds the agent, and a deny rule blocks .env. The Stop hook sends failing checks back before the agent finishes. Required CI then blocks a failing merge into the main branch."
    >
      <div className="host-map__sources" style={{ "--n": 0 }}>
        <div className="host-map__item">
          <code>AGENTS.md</code>
          <small>loaded every session</small>
        </div>
        <div className="host-map__item">
          <span>
            Skills, <code>docs/</code>
          </span>
          <small>loaded when a task needs them</small>
        </div>
      </div>
      <span className="host-map__arrow" style={{ "--n": 1 }} aria-hidden="true" />
      <div className="host-map__host" style={{ "--n": 1 }}>
        <span className="host-map__label">Host: Claude Code or Codex</span>
        <div className="host-map__row">
          <div className="host-map__sandbox" style={{ "--n": 2 }}>
            <span className="host-map__label">Sandbox</span>
            <div className="host-map__agent">Agent</div>
          </div>
          <div className="host-map__item host-map__deny" style={{ "--n": 3 }}>
            <span>
              <span className="host-map__x" aria-hidden="true">
                ✕
              </span>{" "}
              <code>.env</code>
            </span>
            <small>deny rule blocks it</small>
          </div>
        </div>
        <div className="host-map__gate" style={{ "--n": 4 }}>
          <strong>
            <code>Stop</code> hook
          </strong>
          <small>sends failing checks back before done</small>
        </div>
      </div>
      <span className="host-map__arrow" style={{ "--n": 5 }} aria-hidden="true" />
      <div className="host-map__gate host-map__gate--ci" style={{ "--n": 5 }}>
        <strong>Required CI</strong>
        <small>blocks a failing merge</small>
      </div>
      <span className="host-map__arrow" style={{ "--n": 6 }} aria-hidden="true" />
      <div className="host-map__item host-map__main" style={{ "--n": 6 }}>
        Main branch
      </div>
    </div>
  );
}
