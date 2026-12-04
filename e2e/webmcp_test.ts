// e2e/webmcp_test.ts
//
// Plays the agent: launches Chrome with WebMCP switched on, opens the built
// app, and calls the page's tools through the DevTools `WebMCP` domain (the
// same path Chrome's own agent and DevTools' WebMCP pane use). Skipped when no
// Chrome is installed; set CHROME_PATH to point at one.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { startProdServer } from "./_helpers.ts";

const CHROME = Deno.env.get("CHROME_PATH") ??
  [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
  ].find((p) => {
    try {
      return Deno.statSync(p).isFile;
    } catch {
      return false;
    }
  });

type Msg = {
  id?: number;
  method?: string;
  // deno-lint-ignore no-explicit-any
  params?: any;
  // deno-lint-ignore no-explicit-any
  result?: any;
  error?: unknown;
};

async function launchChrome() {
  const userDataDir = await Deno.makeTempDir();
  const child = new Deno.Command(CHROME!, {
    args: [
      "--headless=new",
      "--enable-features=WebMCP",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      ...(Deno.build.os === "linux" ? ["--no-sandbox"] : []),
      "about:blank",
    ],
    stdout: "null",
    stderr: "piped",
  }).spawn();

  // Chrome prints "DevTools listening on ws://127.0.0.1:<port>/..." on stderr.
  const reader = child.stderr.pipeThrough(new TextDecoderStream()).getReader();
  let out = "";
  let port: string | undefined;
  while (!port) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`Chrome exited before DevTools came up:\n${out}`);
    out += value;
    port = out.match(/DevTools listening on ws:\/\/[^:]+:(\d+)/)?.[1];
  }
  (async () => { // keep draining so Chrome never blocks on a full pipe
    while (!(await reader.read()).done) { /* drain */ }
  })();

  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`))
    .json();
  const ws = new WebSocket(
    targets.find((t: { type: string }) => t.type === "page")
      .webSocketDebuggerUrl,
  );
  await new Promise((r) => (ws.onopen = r));

  let nextId = 0;
  const replies = new Map<number, (m: Msg) => void>();
  let events: Msg[] = [];
  ws.onmessage = (e) => {
    const msg: Msg = JSON.parse(e.data);
    if (msg.id) replies.get(msg.id)?.(msg);
    else events.push(msg);
  };
  // deno-lint-ignore no-explicit-any
  const send = (method: string, params = {}): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      replies.set(
        id,
        (m) =>
          m.error
            ? reject(new Error(`${method}: ${JSON.stringify(m.error)}`))
            : resolve(m.result),
      );
      ws.send(JSON.stringify({ id, method, params }));
    });
  const waitFor = async (pick: () => Msg | undefined) => {
    for (let i = 0; i < 100; i++) {
      const found = pick();
      if (found) return found;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("timed out waiting for a DevTools event");
  };

  await send("WebMCP.enable");

  return {
    /** Load `url` and resolve once the page has registered `toolCount` tools. */
    async open(url: string, toolCount: number) {
      events = [];
      await send("Page.navigate", { url });
      const tools = () =>
        events.filter((e) => e.method === "WebMCP.toolsAdded")
          // deno-lint-ignore no-explicit-any
          .flatMap((e) => e.params.tools as any[]);
      await waitFor(() =>
        new Set(tools().map((t) => t.name)).size >= toolCount ? {} : undefined
      );
      return tools();
    },
    /** What an agent does: call a tool and wait for its answer. */
    async call(frameId: string, toolName: string, input: object) {
      const { invocationId } = await send("WebMCP.invokeTool", {
        frameId,
        toolName,
        input,
      });
      const done = await waitFor(() =>
        events.find((e) =>
          e.method === "WebMCP.toolResponded" &&
          e.params.invocationId === invocationId
        )
      );
      // deno-lint-ignore no-explicit-any
      return done.params as { status: string; output?: any };
    },
    async evaluate(expression: string) {
      const r = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
      });
      return r.result.value;
    },
    async close() {
      ws.close();
      child.kill("SIGTERM");
      await child.status;
      await Deno.remove(userDataDir, { recursive: true }).catch(() => {});
    },
  };
}

Deno.test({
  name: "WebMCP tools on the page, called by an agent",
  ignore: !CHROME,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const server = await startProdServer();
    const chrome = await launchChrome();
    try {
      const tools = await chrome.open(`${server.baseUrl}/`, 2);
      const frameId = tools[0].frameId;

      await t.step("page registers exactly two tools", () => {
        assertEquals([...new Set(tools.map((x) => x.name))].sort(), [
          "generate_password",
          "list_charset_presets",
        ]);
      });

      await t.step("list_charset_presets returns the catalog", async () => {
        const res = await chrome.call(frameId, "list_charset_presets", {});
        assertEquals(res.status, "Completed");
        assert(Array.isArray(res.output) && res.output.length > 40);
      });

      await t.step("generate_password sets the controls you see", async () => {
        const res = await chrome.call(frameId, "generate_password", {
          length: 6,
          requirements: [{ preset: "numbers" }],
        });
        assertEquals(res.status, "Completed");
        assertEquals(res.output!.length, 7);
        // All digits, yet still strings: returned as an array, not a string.
        for (const l of res.output!) assert(/^\d{6}$/.test(l), l);
        assertEquals(
          await chrome.evaluate("location.search"),
          "?length=6&r=numbers",
        );
        assertEquals(
          await chrome.evaluate(
            "[...document.querySelectorAll('input[type=checkbox]')].map(c => c.checked)",
          ),
          [false, false, true, false],
        );
      });

      await t.step("generate_password shows what it returns", async () => {
        const res = await chrome.call(frameId, "generate_password", {
          length: 20,
          requirements: [{ preset: "greek" }],
        });
        assertEquals(res.status, "Completed");
        const lines = res.output!;
        assertEquals(lines.length, 7);
        assertEquals(
          await chrome.evaluate("location.search"),
          "?length=20&r=greek",
        );
        for (const l of lines) {
          assert(
            await chrome.evaluate(
              `document.body.innerText.includes(${JSON.stringify(l)})`,
            ),
            `${l} is not on the page`,
          );
        }
      });

      await t.step(
        "bad input is a tool error and changes nothing",
        async () => {
          const res = await chrome.call(frameId, "generate_password", {
            length: 2,
            requirements: [{ charSet: "ab", min: 9 }],
          });
          assertEquals(res.status, "Error");
          assertEquals(
            await chrome.evaluate("location.search"),
            "?length=20&r=greek",
          );
        },
      );
    } finally {
      await chrome.close();
      await server.close();
    }
  },
});
