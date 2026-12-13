import { CircleAlert, Download, ExternalLink, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import type { ShellState } from "@cadflow/contracts/shell";
import { Button } from "@cadflow/ui/components/button";
import { Tooltip } from "@cadflow/ui/components/tooltip";
import { run } from "../bridge.ts";

const icon = { className: "size-4", strokeWidth: 1.75 };

// The circle the download fills, drawn around the button's icon.
function Progress({ percent }: { percent: number }) {
  const r = 12;
  const length = 2 * Math.PI * r;
  return (
    <svg
      aria-hidden
      viewBox="0 0 28 28"
      className="absolute inset-0 size-7 -rotate-90"
    >
      <circle
        cx="14"
        cy="14"
        r={r}
        fill="none"
        strokeWidth="2"
        className="stroke-border"
      />
      <circle
        cx="14"
        cy="14"
        r={r}
        fill="none"
        strokeWidth="2"
        strokeDasharray={length}
        strokeDashoffset={length * (1 - percent / 100)}
        className="stroke-primary"
      />
    </svg>
  );
}

// Marks an update waiting on the person.
const Dot = () => (
  <span
    aria-hidden
    className="absolute top-1 right-1 size-1.5 rounded-full bg-primary ring-2 ring-toolbar"
  />
);

/** One button for a cadflow update, from the moment one is found until it is installed. Hidden when there is none. */
export function UpdateButton({
  state,
  keysOf,
}: {
  state: ShellState;
  keysOf: (state: ShellState, id: string) => string | undefined;
}) {
  const { update } = state;
  const version = update.version ? `cadflow ${update.version}` : "The update";
  const shown = ((): {
    label: string;
    command: string;
    content: ReactNode;
    tone?: string;
    busy?: boolean;
  } | null => {
    switch (update.state) {
      case "available":
        return update.install === "download"
          ? {
              label: `${version} is out. Get it from GitHub`,
              command: "updates.download",
              content: (
                <>
                  <ExternalLink {...icon} />
                  <Dot />
                </>
              ),
            }
          : {
              label: `${version} is out. Download it`,
              command: "updates.download",
              content: (
                <>
                  <Download {...icon} />
                  <Dot />
                </>
              ),
            };
      case "downloading":
        return {
          label: `Downloading ${version}: ${update.percent ?? 0}%`,
          command: "",
          busy: true,
          content: (
            <>
              <Progress percent={update.percent ?? 0} />
              <Download aria-hidden className="size-3" strokeWidth={1.75} />
            </>
          ),
        };
      case "ready":
        return {
          label: `Restart to update to ${version}`,
          command: "updates.restart",
          content: (
            <>
              <RotateCcw {...icon} />
              <Dot />
            </>
          ),
        };
      case "failed":
        return {
          label:
            update.failed === "check"
              ? "The update check failed. Try again"
              : update.failed === "install"
                ? `${version} did not install. Try again`
                : `The download of ${version} failed. Try again`,
          command:
            update.failed === "check" ? "updates.check" : "updates.download",
          tone: "text-warning",
          content: <CircleAlert {...icon} />,
        };
      default:
        return null;
    }
  })();
  if (!shown) return null;
  return (
    <Tooltip
      side="left"
      label={shown.label}
      keys={shown.command ? keysOf(state, shown.command) : undefined}
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label={shown.label}
        aria-busy={shown.busy}
        // A button that is busy keeps its focus and its tooltip, so it is never disabled.
        onClick={() => shown.command && run(shown.command)}
        className={`relative animate-grow-in ${shown.tone ?? "text-primary"}`}
      >
        {shown.content}
      </Button>
    </Tooltip>
  );
}
