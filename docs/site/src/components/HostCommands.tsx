import { CodeBlock } from "@filipgutica/react-ui";

interface HostCommandsProps {
  claude: string;
  codex: string;
  /** An anchor on the Claude Code block, for links that jump to it. */
  claudeId?: string;
}

// One command block per host, side by side on wide screens.
export default function HostCommands({ claude, codex, claudeId }: HostCommandsProps) {
  return (
    <div className="cmd-pair">
      <div id={claudeId}>
        <p className="cmd-label">Claude Code</p>
        <CodeBlock code={claude} language="bash" variant="compact" wrap />
      </div>
      <div>
        <p className="cmd-label">Codex</p>
        <CodeBlock code={codex} language="bash" variant="compact" wrap />
      </div>
    </div>
  );
}
