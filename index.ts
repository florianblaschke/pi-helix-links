import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getCapabilities } from "@earendil-works/pi-tui";
import { randomBytes } from "node:crypto";
import { accessSync, constants, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
const sourceRuntime = join(homedir(), "helix/runtime");
const helixRuntime = process.env.HELIX_RUNTIME || (existsSync(sourceRuntime) ? sourceRuntime : undefined);

function findHelix(): string | undefined {
  const directories = (process.env.PATH || "").split(delimiter).filter(isAbsolute);
  const candidates = process.env.PI_HELIX_BIN
    ? [process.env.PI_HELIX_BIN]
    : [...directories, join(homedir(), ".cargo/bin"), "/opt/homebrew/bin", "/usr/local/bin"].map((dir) => join(dir, "hx"));
  for (const candidate of candidates) {
    try {
      if (!isAbsolute(candidate) || !statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch { /* Try the next directory. */ }
  }
}

const scheme = "pi-helix";
const app = join(homedir(), "Applications/Pi Helix Links.app");

export function fileTarget(raw: string, cwd: string): string | undefined {
  try {
    let input = raw.trim();
    let position = "";
    const anchor = /#L?(\d+)(?:C(\d+)|-L?\d+)?$/i.exec(input);
    if (anchor) {
      input = input.slice(0, anchor.index);
      position = `:${anchor[1]}${anchor[2] ? `:${anchor[2]}` : ""}`;
    }
    if (/^file:\/\//i.test(input)) input = fileURLToPath(input);
    else {
      if (/^[a-z][a-z+.-]*:/i.test(input) && !/^[^:/]+:\d+(?::\d+)?$/.test(input)) return;
      input = decodeURIComponent(input);
    }
    if (!input || /[\u0000-\u001f\u007f]/.test(input)) return;
    const suffix = /:\d+(?::\d+)?$/.exec(input);
    if (suffix) {
      if (position) return;
      position = suffix[0];
      input = input.slice(0, suffix.index);
    }
    // Helix also treats colon-number suffixes as positions. Avoid ambiguity.
    if (!input || /:\d+(?::\d+)?$/.test(input)) return;
    const path = resolve(cwd, input.startsWith("~/") ? join(homedir(), input.slice(2)) : input);
    if (statSync(path).isFile()) return path + position;
  } catch {
    // Missing file, invalid URL or malformed path: leave the original text alone.
  }
}

export function rewrite(markdown: string, linkFor: (path: string) => string | undefined) {
  let fence: string | undefined;
  return markdown.split("\n").map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      return line;
    }
    if (marker) { fence = marker[1]; return line; }
    if (/^(?: {4}|\t)/.test(line)) return line;
    // Match links before code spans so a backticked label isn't linked twice.
    return line.replace(/\\.|!?\[[^\]\n]*\]\(<?[^<>\s)]+>?\)|(`+)([^`\n]+)\1/g, (whole, ticks?: string, code?: string) => {
      if (whole.startsWith("!") || whole.startsWith("\\")) return whole;
      if (ticks && code) {
        if (!/[./]|:\d/.test(code)) return whole;
        const url = linkFor(code);
        return url ? `[${whole}](${url})` : whole;
      }
      const link = /^(\[[^\]]*\])\(<?([^<>\s)]+)>?\)$/.exec(whole);
      if (!link) return whole;
      const url = linkFor(link[2]);
      return url ? `${link[1]}(${url})` : whole;
    });
  }).join("\n");
}

export default function (pi: ExtensionAPI) {
  const block = process.env.REX_BLOCK;
  const rexDir = process.env.REX_BIN_DIR;
  if (process.platform !== "darwin" || process.env.TERM_PROGRAM !== "rex" || !block || !rexDir) return;

  let cwd: string;
  let directory: string | undefined;
  let server: ReturnType<typeof createServer> | undefined;
  const byToken = new Map<string, string>();
  const byTarget = new Map<string, string>();

  async function open(target: string) {
    const hx = findHelix();
    if (!hx) throw new Error("Helix not found. Add hx to PATH or set PI_HELIX_BIN to its absolute path.");
    const rex = join(rexDir!, "rex");
    const options = { timeout: 5000 };
    const inspect = await pi.exec(rex, ["--autostart=false", "block", "inspect", block!, "--json"], options);
    const owner = inspect.code === 0 ? JSON.parse(inspect.stdout).block?.owner : undefined;
    const client = typeof owner === "string" ? ["-C", owner] : [];
    const helixEnv = [`XDG_CONFIG_HOME=${configHome}`];
    if (helixRuntime) helixEnv.push(`HELIX_RUNTIME=${helixRuntime}`);
    const result = await pi.exec(rex, [
      "--autostart=false", ...client, "run", "--split=right", "--focus=true",
      "--block", block!, "--cwd", cwd, "--shell=none", "--",
      "/usr/bin/env", ...helixEnv, hx, target,
    ], options);
    if (result.code !== 0) throw new Error(result.stderr.trim() || "Rex could not open Helix");
  }

  pi.on("session_start", async (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    cwd = ctx.cwd;
    try { if (!statSync(app).isDirectory()) return; } catch { return; }
    const launch = await pi.exec("/usr/bin/open", ["-g", app], { timeout: 5000 });
    if (launch.code !== 0) {
      ctx.ui.notify(`Helix links: ${launch.stderr.trim() || "Could not start the URL handler"}`, "error");
      return;
    }
    const dir = mkdtempSync("/tmp/pi-hx-"); // private (0700), short enough for macOS Unix sockets
    server = createServer((socket) => {
      socket.setTimeout(2000, () => socket.destroy());
      socket.on("error", () => {});
      let request = "";
      socket.setEncoding("ascii").on("data", (chunk) => {
        request += chunk;
        if (request.length > 49) { socket.destroy(); return; }
        if (!request.endsWith("\n")) return;
        socket.end();
        const target = byToken.get(request.slice(0, -1));
        if (target) void open(target).catch((error) => ctx.ui.notify(String(error), "error"));
      });
    });
    try {
      await new Promise<void>((done, fail) => {
        server!.once("error", fail);
        server!.listen(join(dir, "click.sock"), done);
      });
      directory = dir;
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      ctx.ui.notify(`Helix links: ${error}`, "error");
    }
  });

  pi.on("session_shutdown", () => {
    server?.close();
    if (directory) rmSync(directory, { recursive: true, force: true });
    directory = undefined;
    byToken.clear();
    byTarget.clear();
  });

  pi.registerMarkdownTransformer((markdown, { isStreaming }) => {
    if (!directory || isStreaming || !getCapabilities().hyperlinks) return markdown;
    const socketId = directory.slice("/tmp/pi-hx-".length);
    return rewrite(markdown, (path) => {
      const target = fileTarget(path, cwd);
      if (!target) return;
      let token = byTarget.get(target);
      if (!token) {
        token = randomBytes(24).toString("hex");
        byTarget.set(target, token);
        byToken.set(token, target);
      }
      return `${scheme}://open/${socketId}/${token}`;
    });
  }, { messageTypes: ["assistant", "user", "custom"] });

  pi.registerCommand("hx", {
    description: "Open a local file in a Rex split: /hx path[:line[:column]]",
    handler: async (args, ctx) => {
      cwd = ctx.cwd;
      const target = fileTarget(args, cwd);
      if (!target) { ctx.ui.notify("Usage: /hx path[:line[:column]] (existing file)", "warning"); return; }
      try { await open(target); } catch (error) { ctx.ui.notify(String(error), "error"); }
    },
  });
}
