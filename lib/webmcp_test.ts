import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { createTools, type GeneratorPage } from "./webmcp.ts";

function setup() {
  const shown: Parameters<GeneratorPage["show"]>[] = [];
  const tools = createTools({
    passwordCount: 3,
    show: (...args) => shown.push(args),
  });
  const tool = (name: string) => tools.find((t) => t.name === name)!;
  return { shown, tool };
}

Deno.test("generate_password updates the page and returns what it shows", () => {
  const { shown, tool } = setup();
  const out = tool("generate_password").execute({
    length: 8,
    requirements: [{ preset: "numbers" }],
  });
  assertEquals(shown.length, 1);
  const [length, reqs, passwords] = shown[0];
  assertEquals(length, 8);
  assertEquals(reqs, [{ charSet: "0123456789", min: 1 }]);
  assertEquals(out, passwords);
  assertEquals(passwords.length, 3);
  for (const p of passwords) assertEquals(/^\d{8}$/.test(p), true);
});

Deno.test("generate_password defaults to length 12 and the default mix", () => {
  const { shown, tool } = setup();
  tool("generate_password").execute({});
  tool("generate_password").execute({ requirements: [] });
  for (const [length, reqs] of shown) {
    assertEquals(length, 12);
    assertEquals(reqs.length, 4);
  }
});

Deno.test("generate_password leaves the page alone on bad input", () => {
  const { shown, tool } = setup();
  assertThrows(() =>
    tool("generate_password").execute({
      length: 2,
      requirements: [{ charSet: "ab", min: 9 }],
    })
  );
  assertThrows(() =>
    tool("generate_password").execute({
      length: 8,
      requirements: [{ preset: "klingon" }],
    })
  );
  assertEquals(shown.length, 0);
});
