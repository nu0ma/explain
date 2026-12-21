<div align="center">

# explain

Your agent understands the code. Now let it show you.

Turn PRs, architectures, and incidents into diagrams and narrated walkthroughs—with automatic layout, synchronized narration, and visual feedback.

![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-D97757)
![Node 24.21+](https://img.shields.io/badge/node-24.21%2B-5FA04E)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![Output: Japanese](https://img.shields.io/badge/output-Japanese-BC002D)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

https://github.com/user-attachments/assets/1b36b279-ffea-496c-b2ee-9e6c4d920ac0

</div>

## Quick start

1. Install, inside a Claude Code session:

   ```
   /plugin marketplace add nu0ma/explain
   /plugin install explain@explain
   ```

   The marketplace installs the reviewed commit in [`source.sha`](.claude-plugin/marketplace.json). New commits on `main` do not change that release until a separate release PR advances the pin. Keep auto-update disabled for the `explain` marketplace to choose when to upgrade. See [installation, verification, and releases](docs/releases.md) for existing installs or a locally frozen catalog.

2. Ask for an explanation:

   ```
   この PR の変更前と変更後を図にして
   ```

3. The agent writes a Markdown script, renders it with the bundled CLI, fixes what the CLI reports, and gives you the path of the page.

Runs on macOS and Linux; Windows is not supported. Needs only Node 24.21+. `--png` and `--mp4` also use Chrome, MP4 export uses ffmpeg, and narration uses macOS `say` by default. [Irodori-TTS v5 Small](https://huggingface.co/Aratako/Irodori-TTS-v5-Small) is also available after you set it up; on Apple silicon, use `--voice irodori-cpu` (see [Use the CLI directly](#use-the-cli-directly)).

## Why explain

| | |
| --- | --- |
| **Instant** | A page in 0.08 s. An 84-second 1080p narrated video in 17 s. |
| **Zero dependencies** | One 177 KB file. Just Node. No API keys, no external TTS service. |
| **Agent-native** | The agent writes the script. The CLI lays it out, checks the prose, and returns a JSON report of what to fix. |
| **Self-contained output** | One HTML file per page, with no network requests. `--static` drops every `<script>`. |
| **Japanese first** | Built for one engineer who works in Japanese. Output and messages are Japanese only. |

## Gallery

### Transactional Outbox

Before/after flow, sequence, comparison table · [script](docs/demo/transactional-outbox.md)

[![Explainer page for Transactional Outbox](docs/demo/transactional-outbox.png)](docs/demo/transactional-outbox.html)

### OAuth 2.0 authorization code flow

13 steps across five actors · [script](docs/demo/oauth2-authorization-code.md)

[![Explainer page for the OAuth 2.0 authorization code flow](docs/demo/oauth2-authorization-code.png)](docs/demo/oauth2-authorization-code.html)

### TCP three-way handshake

Sequence with connection states · [script](docs/demo/tcp-handshake.md)

[![Explainer page for the TCP three-way handshake](docs/demo/tcp-handshake.png)](docs/demo/tcp-handshake.html)

### How MP4 export got 3x faster

Pipeline flow, measured times, what helped · [script](docs/demo/mp4-export-speedup.md)

[![Explainer page for the MP4 export speed-up](docs/demo/mp4-export-speedup.png)](docs/demo/mp4-export-speedup.html)

### Video: Transactional Outbox

Click for the MP4 · [script](docs/demo/transactional-outbox.video.md)

[![Explainer video for Transactional Outbox](docs/demo/transactional-outbox.video.gif)](docs/demo/transactional-outbox.video.mp4)

### Video: DNS name resolution

Click for the MP4 · [script](docs/demo/dns-resolution.video.md)

[![Explainer video for DNS name resolution](docs/demo/dns-resolution.video.gif)](docs/demo/dns-resolution.video.mp4)

## Commands

| Command | |
| --- | --- |
| `/explain <what to explain>` | Explain something as a page, or as a video when you ask for one |
| `/explain:config` | Show the settings and change one |
| `/explain:config set <key> <value>` | Change a setting, for example `open off` |
| `/explain:cache` | Show the narration cache |
| `/explain:cache clear` | Clear the narration cache, after confirming |

You do not need the command: asking 「図にして」, 「HTML で説明して」, or 「動画で説明して」 loads the skill too.

## Components

| Shape of the information | Component |
| --- | --- |
| What connects to what, architecture, decision branches | `flow` |
| Messages between actors over time | `sequence` |
| Hierarchy, directories, taxonomy | `tree` |
| History, phases | `timeline` |
| Values against a limit | `limits` |
| Comments on parts of one sentence | `annot` |
| Metadata, a title block | `kv` |
| Conclusion, warning | `callout` |
| Comparison across dimensions | Markdown table with `ok` / `no` / `warn` |

Diagrams lay out automatically: you write only the relationships. `explain help <component>` shows the syntax and when to use each one.

## How it works

<details>
<summary>From your request to the page</summary>

```mermaid
flowchart LR
  U[Your request] --> S[explain skill]
  S --> A[Agent writes a Markdown script]
  A -->|stdin| C[explain render --png --report json]
  C -->|warnings, layout issues| A
  C --> H[One HTML file]
  A -->|video| V[explain video --mp4]
  V --> M[Player page and MP4]
```

- Turns a PR's before and after, the flow of an incident, or a system's architecture into a one-page diagram.
- Lays out diagrams (flow / sequence / tree, etc.) automatically: you only write the relationships.
- Checks the prose in your script against Japanese STE rules (sentence length, redundant phrasing, hedging, etc.), and against the rules of the [yomiyasu](https://github.com/nanaism/yomiyasu) v3.4.1 checker for AI-style Japanese (buzzwords, metaphorical verbs, literal translations of English terms, fillers and stock closings, 「AではなくB」 and stacked negations, 「〜のは、」 followed by a bare list of nouns, decorative dashes, leftover instructions to the AI, emoji, heading shapes, trailing colons, repeated sentence endings, excessive bold or lists, `**` that does not render as bold, and commas right after a short subject or object). Reference-only findings (`（参考）`) also point out calques of English phrasing, katakana and nominalized verbs that thin the meaning, thin evaluations, and other phrasing common in AI output. yomiyasu's rules that apply only to a given document type are not included. `explain lint` also prints yomiyasu's 1–100 rule penalty score, which weighs the findings per 1,000 characters of body text.
- With `--static`, emits HTML without any `<script>`, for hosts that forbid JavaScript.

</details>

## Speed

<details>
<summary>Measured times and why</summary>

Measured on an Apple M3 Max with Node 24.21, Chrome 154, ffmpeg 8.0, and macOS `say`. Each number is the median of 3 runs on the demo scripts.

| Command | Time |
|---|---|
| `explain render` (page, Transactional Outbox) | 0.08 s |
| `explain render --png` (page, screenshot, and layout check) | 0.86 s |
| `explain video` (84 s DNS video, narration cached) | 0.74 s |
| `explain video` (84 s DNS video, narration synthesized) | 6.6 s |
| `explain video --mp4` (84 s, 1920×1080, 30 fps, narration cached) | 17 s |

- Parsing, layout, and the prose check run in one Node process with no runtime dependencies. The Markdown renderer and the flow layout are written in this repository, and the CLI ships as one file of about 177 KB.
- MP4 export screenshots only the frames that change. The player reports when each scene, step, camera move, and caption changes, and every other frame reuses the previous image. The frames are spread over several headless Chrome processes, because one Chrome takes about 40 ms per screenshot however many tabs it has.
- Narration is cached per sentence and voice, so re-rendering a video only synthesizes the lines that changed.
- The skill has the agent fix a video script with `explain lint` (under 0.1 s) before it renders the video once.

</details>

## Generated HTML and network access

Pages and video players block external resource loading by default with a Content Security Policy placed before author content. Inline HTML, SVG, CSS, event handlers, and JavaScript still work, including custom interactive diagrams. Images, fonts, and audio can be embedded as `data:` or `blob:` URLs. External scripts, stylesheets, images, fonts, media, `fetch`, WebSockets, frames, workers, objects, and form submissions are blocked. Relative file resources are blocked too: embed the assets to keep output self-contained. Dynamic code evaluation (`eval` / `new Function`) is also blocked by the default policy.

For a trusted manuscript that needs external resources, pass `--allow-network` to `explain render` or `explain video`. This opt-in removes the resource policy from the generated file and allows network access during `--png` / `--mp4`; it also permits remote code to run. It is deliberately unavailable in frontmatter and saved config, so a manuscript cannot grant itself permission. `--static --allow-network` still blocks JavaScript, frames, objects, workers, forms, and base URLs.

`--watch` permits just its local reload endpoint in the served copy; saved HTML keeps the default policy. PNG and MP4 exports additionally block network requests through Chrome DevTools before page scripts run, including newly attached popup targets. Offline exports stop if raw HTML creates a worker or worklet, before its code runs; generated HTML already disallows workers through CSP. Inline scripts and the video runtime remain enabled.

This is defense in depth, not a sandbox for hostile HTML or JavaScript. In a normal browser, CSP does not stop top-level navigation (including `location` changes and clicked links), and it does not cover every browser network feature such as WebRTC or all DNS activity. The export controls are browser-level request controls, not an OS network firewall. Raw HTML can read and alter the generated page and its embedded manuscript. Review untrusted content before opening or exporting it; use an externally isolated environment when zero network egress is required. Previously generated files must be regenerated to gain the policy. `--allow-network` files retain their opt-in when shared.

## Use the CLI directly

<details>
<summary>Install the CLI and its commands</summary>

```sh
pnpm install
pnpm add --global "$PWD"      # installs the explain command (or run node bin/explain.ts)

explain render script.md                            # build an explainer page and open it in the browser
explain render script.md --static                   # build HTML without <script>
explain render script.md --watch                    # serve the page and rebuild/reload on every save
explain render script.md --png                      # also save a full-page PNG and report layout problems (needs Chrome)
explain render script.md --png --report json        # print the result as JSON, for AI agents
explain lint   script.md                            # run the STE check only
explain video  script.md                            # build a video player page (add --mp4 for an MP4 file)
explain help format                                 # script format
explain list                                        # list components and themes
explain config                                      # show and change settings
explain cache [clear]                               # show (or clear) the narration audio cache
```

- Output goes to `~/.explain/pages/` and `~/.explain/videos/`; settings live in `~/.explain/config.json`. Set `EXPLAIN_HOME` to change the location. If only `~/.explain-cli/` (the directory from before the rename) exists, the CLI keeps using it.
- `pnpm run build` writes `skills/explain/scripts/explain.mjs`, a single file that bundles all dependencies. It runs on its own with Node 24.21 or later. The bundle is committed so that the plugin works without `pnpm install`; rebuild it whenever `src/` changes, because CI fails when it differs from the build output. The sources are TypeScript and run directly on Node without a build step.
- `--voice` picks how narration is read aloud: `say` (the default) uses macOS `say`, `irodori` uses [Irodori-TTS v5 Small](https://huggingface.co/Aratako/Irodori-TTS-v5-Small) locally, `irodori-cpu` runs the same model on the CPU even when a GPU (MPS or CUDA) is available, and `off` makes a subtitles-only video. No external TTS service or API key is used. Set the default with `explain config set voice <value>`.
- `--voice-name` (or `explain config set voice-name <value>`) picks the voice. With `say`, it is a voice name such as `Kyoko`; without it, the CLI looks for a Japanese voice (Kyoko, Eddy, Flo, or Reed, in that order). With `irodori` and `irodori-cpu`, a value ending in `.wav` is a recording whose voice is cloned, and any other value describes the voice in words, for example `低めで落ち着いた男性の声。`. A described voice is generated once and kept in the narration cache, so every sentence and every video uses the same voice. The cache key includes the voice, so changing it never mixes old audio in.
- To use `irodori`, clone [Aratako/Irodori-TTS](https://github.com/Aratako/Irodori-TTS), run `uv sync --extra cpu` (or the extra for your GPU) in it, and set `EXPLAIN_IRODORI_DIR` to the clone. The model loads once per video and takes a few seconds per sentence on Apple silicon (an 84-second video took about 90 s the first time). Without this setup, `--voice irodori` stops with an error. `irodori-cpu` uses the same setup and the same voice description, and keeps its audio in separate cache entries, because the CPU does not produce the same samples as the GPU. On Apple silicon, `irodori-cpu` is the recommended choice: to the maintainer's ear its voice sounds better than `irodori` on MPS. Synthesis takes about 1.3 times as long (63 s instead of 48 s for 5 sentences).
- Each engine is one entry in `TTS_ENGINES` in `src/video/tts.ts`. To add another TTS engine, add an entry that returns a provider; its key becomes a `--voice` choice.
- `--png` and `--mp4` use the installed Chrome, Chromium, Edge, or Brave. Set `EXPLAIN_CHROME` to use another binary. Pointing it to `chrome-headless-shell` (for example, from `npx @puppeteer/browsers install chrome-headless-shell@stable` or the Playwright cache) cuts the browser launch from about 0.5 s to about 0.1 s, which makes `--png` noticeably faster. The CLI does not pick the headless shell on its own: its version can differ from the installed Chrome, and layout checks and images can then differ by a few pixels.

</details>

## Stable flow node IDs

<details>
<summary>Give two nodes the same label, or keep a node across video scenes</summary>

Existing flow syntax still uses the label as the node ID (`A -> B`, `(Start)`, `[API]`). To give two nodes the same label, or rename a node between video scenes, declare an explicit ID before its shape brackets:

```flow LR
@api1[API] -> @api2[API]
api1 -> @db[(Database)]
group Backend: api2, db
```

Use `@id[Label]`, `@id(Label)`, `@id{Label}`, or `@id[(Label)]`. The ID starts with an ASCII letter or underscore and contains only ASCII letters, digits, underscores, hyphens, or dots. Put diff/highlight marks before the declaration, for example `+*@api1[API]`. References use the ID without `@`, including group members. A reference may precede its declaration. Within a diagram, the last explicit declaration supplies the label; bare references do not reset it.

In consecutive video scenes, `@api[Old API]` and `@api[New API]` share the same animation identity. Narration can target the ID with `[api]`. Declare the label in each diagram. Video animation and focus use IDs across the whole scene, so use distinct IDs for nodes in separate diagrams within one scene. IDs are case-sensitive; camera focus tries an exact ID before its existing fuzzy label matching. Different IDs remain different nodes even when their labels match. To show the new declaration syntax literally as a label, wrap it in a different pair of shape brackets, for example `(@api[API])`.

</details>

## Rewriting AI-style Japanese

<details>
<summary>Use the yomiyasu skill to rewrite a script</summary>

`explain lint` only points out AI-style phrasing; it does not rewrite your script. To rewrite a script drafted by an AI agent before running `explain render`, use the [yomiyasu](https://github.com/nanaism/yomiyasu) Agent Skill. It is declared in `apm.yml` (pinned to v3.4.1), so [APM](https://github.com/microsoft/apm) deploys it to `.claude/skills/`:

```sh
apm install --frozen
```

Then ask your agent to apply yomiyasu to the script, and run `explain lint` again to confirm the warnings are gone. Findings marked `（参考）` are yomiyasu's `info` level and do not block `style: strict`.

</details>

## Development

<details>
<summary>Build, test, and evaluate the prompt</summary>

```sh
pnpm install
pnpm test                        # unit tests; EXPLAIN_E2E=1 also runs the Chrome, say, and ffmpeg tests (CI runs them on macOS), and the Irodori-TTS test when EXPLAIN_IRODORI_DIR is set
pnpm run build                   # rebuild skills/explain/scripts/explain.mjs and commit it
claude plugin validate .
```

The marketplace installs the pinned release, even from a development checkout. To try your local changes, run `claude --plugin-dir "$PWD"` instead. Publishing a new release is a separate [pin update](docs/releases.md#publish-a-release).

### Evaluating the prompt

What the reader gets out of a page depends mostly on the script the agent writes, so `skills/explain/SKILL.md`, `commands/*.md`, and the CLI help text (`explain help format`, `explain help video`, `explain help <component>`) are the prompt. After changing any of them, run the eval suite in `evals/` and compare the scores with the previous run:

```sh
claude plugin eval . --judge-model sonnet --allow-tools 'Bash(node:*)' Write   # all cases, with the no-plugin baseline
claude plugin eval . --judge-model sonnet --allow-tools 'Bash(node:*)' Write --tag quality   # a subset: quality, trigger, quiet, args, video
```

- Cases in `quality` grade the script the agent wrote; `trigger` and `quiet` check that the skill loads only when it should; `args` checks `/explain config`.
- The default judge (haiku) fails good video scripts too often, so pass `--judge-model sonnet`.
- The eval sandbox cannot start Chrome, Irodori-TTS, or macOS `say`, so `--png` falls back to no image and videos get subtitles only. The graders read the script and the CLI report, not the images.

Each case runs 3 times with the plugin and 3 times without it by default, and every run uses model credit, so the suite runs locally and not in CI.

</details>

## License

[MIT](LICENSE)
