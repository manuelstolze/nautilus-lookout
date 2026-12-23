// The view's terminal session on Ink. runView keeps the state, reads the
// keys, runs the check child and the fix child, reads the saved report
// every 2 seconds, and
// hands each new state to Ink, which draws it on the alternate screen. On
// quit, a signal, or an error it stops its children first, then unmounts
// Ink, leaves the alternate screen, shows the cursor, and turns raw mode off.
// The view writes no files except its records in the Lookout log; only the
// check child writes the report.
//
// Ink and the drawing load only after the terminal check, so a view that
// cannot start reports it without loading them. Ported from the Bridge
// viewer's ui/app.ts, without the watcher and the changes.

import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { emitKeypressEvents } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Instance } from "ink";
import { runCommand, startProcess } from "../adapters/processes.ts";
import { noopLog, type Log } from "../log/writer.ts";
import { errorExitCode } from "../readiness/errors.ts";
import { readReadiness, type ReadinessReport } from "../readiness/readiness-file.ts";
import type { Environment } from "../readiness/types.ts";
import { supportedBridge, type BridgeLookup } from "../readiness/versions.ts";
import { createCheckController, type CheckControllerOptions } from "./check.ts";
import { createFixController, type FixController, type FixControllerOptions, type FixResult } from "./fix.ts";
import {
  applyRefresh,
  clampDetailScroll,
  fixFailedNotice,
  fixOffNotice,
  fixOpenedNotice,
  handleKey,
  initialState,
  terminalKey,
  type TerminalKey,
  type ViewState,
} from "./model.ts";
import { colorDepth, setColorDepth } from "./ui/palette.ts";

const ALT_SCREEN_OFF = "\u001b[?1049l";
const CURSOR_SHOW = "\u001b[?25h";
const POLL_MS = 2_000;
// The Lookout's own command, run with the same Node, for the check child.
const LOOKOUT_BIN = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "bin", "lookout.js");

export const NO_TERMINAL_MESSAGE = "lookout view needs an interactive terminal";

export type ViewOptions = {
  // The state folder that holds readiness.json.
  stateDirectory: string;
  environment: Environment;
  // Prints an error as the command line does and returns the exit code.
  fail: (code: "no-terminal" | "external", message: string) => number;
  readReport?: () => ReadinessReport | undefined;
  // The check child's command, process port, and kill, for tests; by default
  // this Lookout's own command, started through the real process port.
  check?: Partial<CheckControllerOptions>;
  // Finds a supported `bridge` once when the view starts; without one the
  // fix key is hidden and does nothing.
  bridge?: () => Promise<BridgeLookup>;
  // The fix child's process port and kill, for tests; the command comes from bridge.
  fix?: Partial<Omit<FixControllerOptions, "command" | "prefix">>;
  // The Lookout log for the view's failed children and opened sessions.
  log?: Log;
  // Called with every state the view draws, for tests.
  onDraw?: (state: ViewState) => void;
};

// An unexpected error ends the view as `external`.
const UNEXPECTED_EXIT_CODE = errorExitCode("external");

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function runView(options: ViewOptions): Promise<number> {
  const input = process.stdin;
  const output = process.stdout;
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== "function") {
    return options.fail("no-terminal", NO_TERMINAL_MESSAGE);
  }
  const [{ render: renderInk }, { createElement: h }, { ViewApp, geometry }] = await Promise.all([
    import("ink"),
    import("react"),
    import("./draw.ts"),
  ]);

  const readReport = options.readReport ?? (() => readReadiness(options.stateDirectory));
  const log = options.log ?? noopLog;
  const check = createCheckController({
    spawn: startProcess,
    ...(options.check ?? { command: process.execPath, prefix: [LOOKOUT_BIN] }),
    onFailure: (failure) => {
      log.write(
        "lookout.view.check.failed",
        `The check child failed: ${failure.error ?? failure.stderr.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? "no output"}`,
        {
          "process.command_args": failure.args,
          ...(failure.code === null ? {} : { "exit.code": failure.code }),
          ...(failure.signal === null ? {} : { signal: failure.signal }),
          stderr: failure.error === undefined ? failure.stderr : `${failure.stderr}${failure.error}`,
        },
      );
    },
  });
  // The colour depth comes from COLORTERM, TERM, and NO_COLOR (ADR 0004).
  const depth = colorDepth(options.environment);
  if (depth !== "none") setColorDepth(depth);
  let viewState = applyRefresh(
    initialState({
      report: undefined,
      width: output.columns || 80,
      height: output.rows || 24,
      color: depth !== "none",
    }),
    readReport(),
  );

  return new Promise<number>((resolveResult) => {
    let restored = false;
    let finished = false;
    let stopping = false;
    let ink: Instance | undefined;
    let drawFailed = false;
    let interval: NodeJS.Timeout | undefined;
    // Set once a supported `bridge` is found.
    let fix: FixController | undefined;
    let noticeTimer: NodeJS.Timeout | undefined;

    // Unmounting Ink leaves the alternate screen and shows the cursor. If Ink
    // never drew or could not unmount, the view writes both itself.
    const restore = () => {
      if (restored) return;
      restored = true;
      clearInterval(interval);
      clearTimeout(noticeTimer);
      input.off("keypress", onKeypress);
      output.off("resize", onResize);
      process.off("SIGINT", onSigint);
      process.off("SIGTERM", onSigterm);
      process.off("SIGHUP", onSighup);
      process.off("uncaughtException", onUncaught);
      process.off("unhandledRejection", onUncaught);
      let screenRestored = false;
      try {
        if (ink) {
          ink.unmount();
          screenRestored = true;
        }
      } catch {
        // Fall back to the escape sequences below.
      }
      if (!screenRestored) {
        try {
          output.write(`${ALT_SCREEN_OFF}${CURSOR_SHOW}`);
        } catch {
          // The terminal may be closed while the view exits.
        }
      }
      try {
        if (input.isRaw) input.setRawMode(false);
      } catch {
        // Keep cleanup going if the terminal has already closed.
      }
      input.pause();
    };

    const finish = (code: number, error?: unknown) => {
      if (finished) return;
      finished = true;
      restore();
      if (error !== undefined) process.stderr.write(`ERROR: ${errorMessage(error)}\n`);
      resolveResult(code);
    };

    // After a drawing error the view draws no more; it stops and reports it.
    const onDrawError = (error: unknown) => {
      drawFailed = true;
      void requestStop(UNEXPECTED_EXIT_CODE, error);
    };

    // Hands the current state to Ink, which writes only what changed.
    const draw = () => {
      // A refresh that ends after quitting must not draw on the restored terminal.
      if (finished || drawFailed) return;
      viewState = clampDetailScroll(
        { ...viewState, check: check.state(), fixAvailable: fix !== undefined, fixRunning: fix?.running() ?? false },
        geometry(viewState).detailMaxScroll,
      );
      options.onDraw?.(viewState);
      const app = h(ViewApp, { state: viewState, onError: onDrawError });
      try {
        if (ink) ink.rerender(app);
        else {
          ink = renderInk(app, {
            stdout: output,
            stdin: input,
            exitOnCtrlC: false,
            patchConsole: false,
            interactive: true,
            alternateScreen: true,
            incrementalRendering: true,
            // Every state is drawn: a short state such as a running check
            // still reaches the screen.
            maxFps: 1000,
          });
        }
      } catch (error) {
        onDrawError(error);
      }
    };

    const requestStop = async (code: number, error?: unknown): Promise<void> => {
      if (finished || stopping) return;
      stopping = true;
      clearInterval(interval);
      // Both children get SIGTERM at once, and the view waits for both.
      const stopChild = (stop: () => Promise<void>): Promise<void> => {
        try {
          return stop();
        } catch (stopError) {
          return Promise.reject(stopError);
        }
      };
      const stops = [stopChild(() => check.stop()), stopChild(() => fix?.stop() ?? Promise.resolve())];
      const pending = Promise.allSettled(stops).then((results) => {
        const failed = results.find((result) => result.status === "rejected");
        if (failed) throw failed.reason;
      });
      draw();
      let exitCode = code;
      try {
        await pending;
      } catch (stopError) {
        if (error === undefined) {
          error = stopError;
          exitCode = UNEXPECTED_EXIT_CODE;
        }
      }
      finish(exitCode, error);
    };

    const refresh = () => {
      if (finished || stopping) return;
      try {
        viewState = applyRefresh(viewState, readReport());
      } catch (error) {
        viewState = { ...viewState, check: { status: "error", reason: errorMessage(error) } };
      }
      draw();
    };

    // Starts the full check, or the re-check of one repository, and reads the
    // report again once the child has exited.
    const startCheck = (id?: string) => {
      const completion = check.start(id);
      draw();
      if (completion) void completion.then(refresh);
    };

    // Opens a specify session through the Bridge for one repository. It runs
    // apart from the check child, so neither waits for the other.
    // The notice of an opened session goes after its time, with a redraw.
    let fixingId = "";
    const onFixResult = (result: FixResult) => {
      if (finished || stopping || result.status === "stopped") return;
      clearTimeout(noticeTimer);
      if (result.status === "failed") viewState = { ...viewState, notice: fixFailedNotice(result.reason) };
      else {
        log.write("lookout.view.fix.opened", `A specify session for ${fixingId} opened in ${result.space}`, {
          "repository.id": fixingId,
          space: result.space,
        });
        const notice = fixOpenedNotice(result.space, Date.now());
        viewState = { ...viewState, notice };
        noticeTimer = setTimeout(
          () => {
            if (viewState.notice === notice) viewState = { ...viewState, notice: undefined };
            draw();
          },
          Math.max(0, (notice.until ?? 0) - Date.now()),
        );
      }
      draw();
    };
    const startFix = (id: string) => {
      const completion = fix?.start(id);
      if (completion) fixingId = id;
      draw();
      if (completion) void completion.then(onFixResult);
    };

    const onKeypress = (text: string | undefined, key: TerminalKey) => {
      if (stopping) return;
      const pressed = terminalKey(text, key);
      const result = handleKey(viewState, pressed, geometry(viewState));
      viewState = result.state;
      if (result.effect?.type === "quit") {
        void requestStop(pressed === "ctrl-c" ? 130 : 0);
        return;
      }
      if (result.effect?.type === "check") return startCheck();
      if (result.effect?.type === "recheck") return startCheck(result.effect.id);
      if (result.effect?.type === "fix") return startFix(result.effect.id);
      draw();
    };

    // Registered before Ink renders, so the new size reaches the state before
    // Ink redraws for the resize.
    const onResize = () => {
      viewState = { ...viewState, width: output.columns || 80, height: output.rows || 24 };
      draw();
    };
    const onSigint = () => {
      void requestStop(130);
    };
    const onSigterm = () => {
      void requestStop(143);
    };
    const onSighup = () => {
      void requestStop(129);
    };
    const onUncaught = (error: unknown) => {
      void requestStop(UNEXPECTED_EXIT_CODE, error);
    };

    try {
      emitKeypressEvents(input);
      input.setRawMode(true);
      input.resume();
      input.on("keypress", onKeypress);
      output.on("resize", onResize);
      process.on("SIGINT", onSigint);
      process.on("SIGTERM", onSigterm);
      process.on("SIGHUP", onSighup);
      process.once("uncaughtException", onUncaught);
      process.once("unhandledRejection", onUncaught);
      draw();
      interval = setInterval(refresh, POLL_MS);
      // The Bridge is looked up once, after the first draw, so the view
      // never waits for it.
      const findBridge = options.bridge ?? (() => supportedBridge(options.environment, homedir(), runCommand));
      void findBridge().then(
        ({ location, reason }) => {
          if (finished || stopping) return;
          if (reason !== undefined) {
            viewState = { ...viewState, notice: fixOffNotice(reason) };
            draw();
          }
          if (!location) return;
          fix = createFixController({
            spawn: startProcess,
            ...options.fix,
            command: location.command,
            prefix: location.args,
            onFailure: (failure) => {
              log.write("lookout.view.fix.failed", `The fix run for ${failure.id} failed`, {
                "repository.id": failure.id,
                ...(failure.code === null ? {} : { "exit.code": failure.code }),
                ...(failure.signal === null ? {} : { signal: failure.signal }),
                stderr: failure.error === undefined ? failure.stderr : `${failure.stderr}${failure.error}`,
              });
            },
          });
          draw();
        },
        () => {
          // A lookup that fails leaves the fix key hidden.
        },
      );
    } catch (error) {
      void requestStop(UNEXPECTED_EXIT_CODE, error);
    }
  });
}
