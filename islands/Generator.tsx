import { IS_BROWSER } from "fresh/runtime";
import { genChars, type Requirement } from "@jakeave/synthima";
import { computed, effect, signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { CharSet } from "../components/CharSet.tsx";
import { CharLength } from "./CharLength.tsx";
import Passwords from "./Passwords.tsx";
import { SimpleControls } from "../components/SimpleControls.tsx";
import { Container } from "../components/Container.tsx";
import {
  type CharSetPreset,
  PRESET_LOWERCASE,
  PRESET_NUMBERS,
  PRESET_SPECIAL,
  PRESET_UPPERCASE,
} from "../lib/charsets.ts";
import { PresetPicker } from "../components/PresetPicker.tsx";
import { DEFAULT_LENGTH, MAX_LENGTH } from "../lib/password-core.ts";
import { parseRequirements, serializeRequirements } from "../lib/url-params.ts";
import { registerTools } from "../lib/webmcp.ts";

const NUMBER_OF_PASSWORDS = 7;

type PresetKey = "uppercase" | "lowercase" | "numbers" | "special";

const PRESET_KEYS: PresetKey[] = [
  "uppercase",
  "lowercase",
  "numbers",
  "special",
];

const PRESETS: Record<PresetKey, Requirement> = {
  uppercase: { charSet: PRESET_UPPERCASE.charSet, min: 1 },
  lowercase: { charSet: PRESET_LOWERCASE.charSet, min: 1 },
  numbers: { charSet: PRESET_NUMBERS.charSet, min: 1 },
  special: { charSet: PRESET_SPECIAL.charSet, min: 1 },
};

const BASIC_CHARSET_SET = new Set(
  PRESET_KEYS.map((k) => PRESETS[k].charSet),
);

function checksFor(reqs: Requirement[]): Record<PresetKey, boolean> {
  const has = new Set(reqs.map((r) => r.charSet));
  return Object.fromEntries(
    PRESET_KEYS.map((k) => [k, has.has(PRESETS[k].charSet)]),
  ) as Record<PresetKey, boolean>;
}

interface Props {
  length: number;
  requirements: Requirement[];
}

export function Generator(props: Props) {
  // A prerendered (static) page is built without a query string, so re-read
  // the live URL in the browser; on a live server this equals the SSR props.
  const { length: rawLength, requirements: requirementsArg } = IS_BROWSER
    ? parseRequirements(new URLSearchParams(globalThis.location.search))
    : props;
  // synthima rejects non-integer / < 1 lengths; fall back rather than crash.
  const lengthArg = Number.isInteger(rawLength) && rawLength >= 1 &&
      rawLength <= MAX_LENGTH
    ? rawLength
    : DEFAULT_LENGTH;

  // Empty requirements (no URL params) = simple mode with all defaults on.
  // All-basic requirements = simple mode with matching toggles.
  const isSimple = requirementsArg.length === 0 ||
    requirementsArg.every((r) => BASIC_CHARSET_SET.has(r.charSet));

  const initReqs = requirementsArg.length > 0
    ? requirementsArg
    : PRESET_KEYS.map((k) => PRESETS[k]);

  const isAdvancedMode = signal<boolean>(!isSimple);
  const isPickerOpen = signal<boolean>(false);
  const simpleChecks = signal<Record<PresetKey, boolean>>(
    isSimple ? checksFor(initReqs) : checksFor([]),
  );

  const requirements = signal<Requirement[]>(initReqs);
  const charLength = signal<number>(lengthArg);

  // Contradictory URL requirements render blank; Generate shows the alert.
  let initialPasswords: string[];
  try {
    initialPasswords = new Array(NUMBER_OF_PASSWORDS).fill("").map(() =>
      genChars(lengthArg, initReqs)
    );
  } catch {
    initialPasswords = new Array(NUMBER_OF_PASSWORDS).fill("");
  }
  const passwords = signal<string[]>(initialPasswords);

  // Live URL sync — runs whenever requirements or charLength change
  useEffect(() => {
    return effect(() => {
      const params = serializeRequirements(
        requirements.value,
        charLength.value,
      );
      globalThis.history?.replaceState(null, "", "?" + params.toString());
    });
  }, []);

  // Agent-driven changes land here, so the screen and URL always match.
  function show(length: number, reqs: Requirement[], pws: string[]) {
    isAdvancedMode.value = !reqs.every((r) => BASIC_CHARSET_SET.has(r.charSet));
    simpleChecks.value = isAdvancedMode.value ? checksFor([]) : checksFor(reqs);
    requirements.value = reqs;
    charLength.value = length;
    passwords.value = pws;
  }

  // WebMCP: hand this page's tools to an in-browser agent.
  useEffect(
    () => registerTools({ passwordCount: NUMBER_OF_PASSWORDS, show }),
    [],
  );

  function generate() {
    try {
      const reqs = requirements.value.filter((r) => !!r.charSet);
      if (reqs.length === 0) {
        globalThis.alert("Select at least one character set.");
        return;
      }
      passwords.value = new Array(NUMBER_OF_PASSWORDS).fill("").map(() =>
        genChars(charLength.value, [...reqs])
      );
    } catch {
      globalThis.alert(
        "Requirements are contradictory. Try making the Number of Characters higher.",
      );
    }
  }

  function onToggle(key: PresetKey) {
    const checks = { ...simpleChecks.value, [key]: !simpleChecks.value[key] };
    simpleChecks.value = checks;
    requirements.value = PRESET_KEYS.filter((k) => checks[k]).map((k) =>
      PRESETS[k]
    );
  }

  function onReset() {
    isAdvancedMode.value = false;
    simpleChecks.value = {
      uppercase: true,
      lowercase: true,
      numbers: true,
      special: true,
    };
    requirements.value = PRESET_KEYS.map((k) => PRESETS[k]);
  }

  function onDirectEdit() {
    isAdvancedMode.value = true;
  }

  function addPresets(presets: CharSetPreset[]) {
    if (presets.length === 0) return;
    onDirectEdit();
    requirements.value = [
      ...requirements.value,
      ...presets.map((p) => ({ charSet: p.charSet, min: 1 })),
    ];
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") isPickerOpen.value = false;
    };
    globalThis.addEventListener("keydown", handler);
    return () => globalThis.removeEventListener("keydown", handler);
  }, []);

  const requirementElements = computed(() =>
    requirements.value.map((r, i) => (
      <CharSet
        key={i}
        reqSignal={requirements}
        index={i}
        onDirectEdit={onDirectEdit}
        {...r}
      />
    ))
  );

  return (
    <>
      <Container
        bgColor="bg-neutral-50 dark:bg-neutral-800"
        class="min-h-[95dvh] flex flex-col"
      >
        <h1 class="w-full text-center mb-8 text-4xl lg:text-6xl">
          Synthima <br />
          <span class="text-base tracking-widest">Password Generator</span>
        </h1>
        <div class="grid grid-flow-row gap-8 content-center flex-1">
          <Passwords passwordsSignal={passwords} />
          <button
            type="button"
            disabled={!IS_BROWSER}
            class="px-4 py-2 bg-neutral-700 text-white rounded-sm justify-self-center text-2xl"
            onClick={generate}
          >
            Generate
          </button>
          <button
            type="button"
            class="text-center"
            onClick={() =>
              scrollBy({
                top: globalThis.innerHeight * .75,
                behavior: "smooth",
              })}
          >
            ⌄ Configure ⌄
          </button>
        </div>
      </Container>
      <Container
        bgColor="bg-neutral-200 dark:bg-neutral-500"
        class="flex flex-col gap-8"
      >
        <h2 class="text-4xl lg:text-6xl">Configuration</h2>
        <CharLength charLengthSignal={charLength} />
        <SimpleControls
          simpleChecks={simpleChecks}
          isAdvancedMode={isAdvancedMode}
          onToggle={onToggle}
          onReset={onReset}
        />
      </Container>
      <Container
        bgColor="bg-neutral-50 dark:bg-neutral-800"
        class="grid grid-flow-row gap-8"
      >
        <h2 id="advanced" class="text-4xl lg:text-6xl">Advanced</h2>
        <div class="grid gap-8 grid-cols-1 md:grid-cols-2">
          {requirementElements}
        </div>
        <button
          type="button"
          class="px-4 py-2 text-2xl bg-neutral-700 text-white rounded-sm justify-self-center"
          onClick={() => {
            isPickerOpen.value = true;
          }}
        >
          Add requirement
        </button>
        <PresetPicker
          isOpen={isPickerOpen}
          onAdd={(presets) => {
            addPresets(presets);
            isPickerOpen.value = false;
          }}
        />
      </Container>
      <Container
        bgColor="bg-neutral-200 dark:bg-neutral-500"
        class="flex flex-col gap-8"
      >
        <div class="grid place-content-center">
          &copy; {new Date().getFullYear()} Synthima Password Generator
        </div>
      </Container>
    </>
  );
}
