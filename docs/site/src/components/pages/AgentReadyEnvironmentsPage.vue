<script setup lang="ts">
import { onMounted, ref } from "vue";
import { UiAlert, UiBadge, UiBreadcrumbs, UiCodeBlock, UiFigure, UiScore } from "@filipgutica/ui";
import type { Catalog } from "../../catalog";
import { guideAt, guidesHref } from "../../guides";
import AuditFigure from "../lesson/AuditFigure.vue";
import CastFigure from "../lesson/CastFigure.vue";
import CatchFigure from "../lesson/CatchFigure.vue";
import CoverFigure from "../lesson/CoverFigure.vue";
import DecayTestFigure from "../lesson/DecayTestFigure.vue";
import FitFigure from "../lesson/FitFigure.vue";
import HostFigure from "../lesson/HostFigure.vue";
import LevelStairsFigure from "../lesson/LevelStairsFigure.vue";
import NewProjectFigure from "../lesson/NewProjectFigure.vue";
import StaleFigure from "../lesson/StaleFigure.vue";
import StartFigure from "../lesson/StartFigure.vue";
import WeakestFigure from "../lesson/WeakestFigure.vue";
import PillarSection from "../lesson/PillarSection.vue";
import PillarTags from "../lesson/PillarTags.vue";
import PrinciplesFigure from "../lesson/PrinciplesFigure.vue";
import ReturnLink from "../lesson/ReturnLink.vue";
import ProofFigure from "../lesson/ProofFigure.vue";
import TimelineFigure from "../lesson/TimelineFigure.vue";
import { sources } from "../lesson/sources";
import { lessonPillars, maintenanceFile, principles } from "../lesson/pillars";
import { useScrollStory } from "../lesson/useScrollStory";

// This lesson is written for people. The skill it teaches is written for
// agents. getStaticPaths checks that every reference linked here exists.
// It reads as a scroll story: each .slide holds one idea, and useScrollStory
// reveals it and plays its figure. Without JavaScript, or with reduced motion,
// every slide and figure shows its final state.
const { catalog } = defineProps<{ catalog: Catalog }>();
const lesson = guideAt("/filip-stack/agent-ready-environments/");
const skill = catalog.standalone.find(
  ({ name }) => name === "agent-ready-environments",
);
if (!skill) throw new Error("The lesson's skill, agent-ready-environments, is missing.");
const referenceBase = skill.source.replace(/SKILL\.md$/, "references/");
const repository = "https://github.com/filipgutica/filip-stack";
const install =
  "npx skills add filipgutica/filip-stack -g -a claude-code codex -s agent-ready-environments -y";
// The cast answers "who builds the gates": people decide and sign off, the
// agent works inside the environment, and tools enforce it.
const cast = [
  { who: "You and your team", does: "Build the environment once and grow it. You can ask an agent to do most of the setup work." },
  { who: "The coding agent", does: "Works inside the environment on every task, and runs its checks before it says done." },
  { who: "Tools and CI", does: "Enforce checks and limits automatically, whatever the agent decides." },
  { who: "A reviewer agent", does: "Checks the diff in a fresh context, without the author's reasoning." },
  { who: "A person", does: "Checks the proof and signs off on merges, deploys, and irreversible actions, per action or in advance with stated limits." },
  { who: "This skill", does: "Audits the environment and says what to add next. It does not run during normal tasks." },
];
// The worked example keeps the rows that show the fix order at work; the
// prose under the table covers the other five.
const scorecard = [
  {
    pillar: 7,
    name: "Bounded autonomy",
    gap: "The no-AI-attribution rule was text-only, and a session reminder contradicted it.",
    fix: "Hook blocking attribution trailers, plus approval rules for merges and 1Password.",
    channel: "Enforced",
  },
  {
    pillar: 6,
    name: "Reproducible environment",
    gap: "A fresh worktree could not install dependencies inside the sandbox.",
    fix: "Share dependencies into worktrees or narrow the sandbox rule. Document setup in AGENTS.md and add PR site previews.",
    channel: "Enforced and advisory",
  },
  {
    pillar: 3,
    name: "Test gates",
    gap: "No 20-test sample, no single-test command in AGENTS.md, and an unverified flake rate.",
    fix: "Run the sample and add node --test <file> to AGENTS.md.",
    channel: "Advisory",
  },
];
const glossary = [
  { term: "Blast radius", definition: "How much damage a miss causes. Secrets, protected paths, and irreversible actions rank highest." },
  { term: "Decay test", definition: "Remove one section of guidance and compare matched runs with and without it." },
  { term: "Deny rule", definition: "A host rule that blocks reading or editing given files or paths, such as .env." },
  { term: "Fresh context", definition: "A separate session that sees only the spec and the diff, not the author's reasoning." },
  { term: "Harness", definition: "The tool that runs the agent, such as Claude Code or Codex, and its settings." },
  { term: "Health check", definition: "The last setup step: it confirms the app started and fails loudly when something is missing." },
  { term: "Host", definition: "The tool that runs the agent, such as Claude Code or Codex. It loads instructions and enforces limits." },
  { term: "Hook", definition: "A script the host runs automatically at an event, such as a tool call or the agent finishing." },
  { term: "Principle", definition: "One of six qualities the pillars serve, such as verifiability. Principles add no score." },
  { term: "Proof", definition: "What a pull request carries so a person can check it without reading the diff: an end result that fits the change, a reproducible run, and key metrics." },
  { term: "Required CI", definition: "CI checks configured to block a merge when they fail." },
  { term: "Review angle", definition: "A focused review for one risk, such as security or performance." },
  { term: "Sandbox", definition: "A restricted runtime that limits which files, commands, and network hosts the agent can reach." },
  { term: "Seeded app", definition: "A running app preloaded with repeatable sample data that covers key states, with no real personal data." },
  { term: "Skill", definition: "Packaged instructions that the agent loads only when a task needs them." },
  { term: "Stop hook", definition: "A hook that runs when the agent tries to finish and sends any failing check back to it." },
  { term: "Suppression", definition: "An inline directive, a rule turned off in config, or an allowlist entry that silences a static check." },
  { term: "Two-question test", definition: "Could the agent find this line in the code, and would it look? If yes to both, delete the line." },
  { term: "Worktree", definition: "A separate git checkout in its own folder. It starts without ignored files or installed dependencies." },
];
const pillars = lessonPillars.map(({ file, ...pillar }) => ({
  ...pillar,
  reference: file,
}));
const pillar = (number: number) => pillars[number - 1]!;
const pillarAnchor = (number: number) => `#${pillar(number).reference.replace(/\.md$/, "")}`;
const pillarMap = (["Tell", "Check", "Bound"] as const).map((job) => ({
  job,
  pillars: pillars.filter((pillar) => pillar.job === job),
}));
// Figure 5: the score ladder. A marker hops up the levels and lands on the top one.
const scoreLevels = [
  { score: 0, name: "Absent", text: "Missing, or no verified evidence." },
  { score: 1, name: "Present", text: "Policy, script, or partial setup with a level 2 check unmet or unverified." },
  { score: 2, name: "Runnable", text: "The audit check passes when run. Only pillar 6 requires a fresh checkout." },
  { score: 3, name: "Enforced and measured", text: "Blocks the guarded action, with results tracked over at least 20 runs or 30 days." },
];
// Figure 6 numbers the fix steps 1 to 8 across both groups. The pillar
// number is a separate tag, so readers do not take it for a position.
const fixOrder = [
  { label: "First, by blast radius", start: 1, pillars: [7] },
  { label: "Then by durability", start: 2, pillars: [6, 3, 2, 5, 1, 8, 4] },
];
const enhanced = ref(false);
onMounted(() => {
  enhanced.value = true;
});
const story = ref<HTMLElement>();
const progress = ref<HTMLElement>();
useScrollStory(story, progress);
</script>

<template>
  <div ref="story" class="story">
    <div class="story__progress" aria-hidden="true"><span ref="progress" /></div>
    <ReturnLink :within="story" />

    <section class="slide cover reveal" aria-labelledby="agent-ready-environments">
      <UiBreadcrumbs
        :items="[{ label: 'Overview', href: '/filip-stack/' }, { label: 'Guides', href: guidesHref }, { label: 'Agent-ready environments' }]"
      />
      <p class="lesson-label">Guide</p>
      <h1 id="agent-ready-environments">Agent-ready environments</h1>
      <p class="lede">
        An agent-ready environment is the setup a coding agent needs to check
        its own work and stay within safe limits: commands that test the code,
        an app it can run, and rules it cannot break.
      </p>
      <p class="prose">
        The more of that setup it has, the more work it can finish without you
        checking every step.
      </p>
      <CoverFigure />
      <dl class="fg-site-facts">
        <div>
          <dt>Reading time</dt>
          <dd>About {{ lesson.readingMinutes }} minutes</dd>
        </div>
        <div>
          <dt>Companion skill</dt>
          <dd>
            <a href="/filip-stack/skills/agent-ready-environments/"
              ><code>agent-ready-environments</code></a
            >
          </dd>
        </div>
      </dl>
      <p class="scroll-hint" data-loop>Scroll to read <span aria-hidden="true">↓</span></p>
    </section>

    <section class="slide slide--fit reveal" aria-labelledby="at-a-glance">
      <h2 id="at-a-glance">At a glance</h2>
      <dl class="terms">
        <div>
          <dt>Goal</dt>
          <dd>Let the agent carry a change to review, leaving only decisions for a person.</dd>
        </div>
        <div>
          <dt><a href="#who-does-what">Who builds it</a></dt>
          <dd>You build it once, and an agent can do the setup work. A person decides what counts as done, what must never happen, and who signs off.</dd>
        </div>
        <div>
          <dt><a href="#when-each-piece-runs">When it runs</a></dt>
          <dd>At each stage of a change, from the agent's first step to the merge.</dd>
        </div>
        <div>
          <dt><a href="#where-to-start">Where to start</a></dt>
          <dd>Ask an agent to audit an existing repository, or add the gates before you code a new project.</dd>
        </div>
      </dl>
    </section>

    <section class="slide reveal" aria-labelledby="how-it-fits-together">
      <h2 id="how-it-fits-together">How it fits together</h2>
      <div class="prose">
        <p>The guide sorts the setup into three groups. Each has its own mark below.</p>
        <ul>
          <li><strong>Pillars</strong> are eight areas of setup, shown as numbered tiles. An audit scores each one from 0 to 3.</li>
          <li><strong>Jobs</strong> group the pillars. Each pillar does one job: tell the agent, check its work, or bound what it can touch.</li>
          <li><strong>Principles</strong> are six qualities the pillars serve, shown as the rows of the map. They are a lens on the pillars and add no score.</li>
        </ul>
      </div>
      <UiFigure class="lesson-figure">
        <FitFigure />
        <template #caption>
          Each pillar sits under one job. A principle can rely on pillars
          from several jobs.
        </template>
      </UiFigure>
    </section>

    <section class="slide reveal" aria-labelledby="who-does-what">
      <h2 id="who-does-what">Who does what</h2>
      <p class="prose">Six parties share the work, so no single person has to catch every mistake.</p>
      <UiFigure class="lesson-figure">
        <CastFigure />
        <template #caption>One change, six parties, each with its own part.</template>
      </UiFigure>
      <dl class="terms stagger">
        <div v-for="member in cast" :key="member.who">
          <dt>{{ member.who }}</dt>
          <dd>{{ member.does }}</dd>
        </div>
      </dl>
    </section>

    <section class="slide reveal" aria-labelledby="when-each-piece-runs">
      <h2 id="when-each-piece-runs">When each piece runs</h2>
      <div class="prose">
        <p>
          A <strong>host</strong>, such as Claude Code or Codex, is the tool that
          runs the agent. It reads <strong>instruction files</strong> such as
          <code>AGENTS.md</code>: plain-text notes on how to work in the
          repository. It enforces limits through a <strong>sandbox</strong>,
          which restricts the files, commands, and network hosts the agent can
          reach, and through <strong>hooks</strong>, scripts it runs
          automatically at events such as a tool call.
        </p>
        <ul>
          <li>A <strong>deny rule</strong> is a host rule that blocks given files or paths, such as secrets in <code>.env</code>.</li>
          <li>A <strong><code>Stop</code> hook</strong> runs when the agent tries to finish, and sends any failing check back to it.</li>
          <li><strong>Required CI</strong> is CI set to block a merge when it fails. With the repository's rules (branch protection or rulesets on GitHub, GitLab, and similar) requiring checks on the commit being merged (including a review check, when review must block the merge) and an approval of its latest changes (or a merge authorized in advance within enforced limits), with no direct pushes or bypass, it keeps code that fails its checks or skipped review out of the main branch, whether an agent or a person wrote it.</li>
          <li>A <strong>review angle</strong> is a focused review for one risk, such as security.</li>
        </ul>
      </div>
      <UiFigure class="lesson-figure">
        <HostFigure />
        <template #caption>
          Where each piece sits. Instructions only advise; the sandbox, deny
          rule, <code>Stop</code> hook, and required CI enforce.
        </template>
      </UiFigure>
    </section>

    <div class="slide reveal">
      <p class="prose">
        Figure 1 follows the path one code change takes, from the agent's
        first step to merge, and what checks it at each point. Each point
        tags the pillars it uses, with the same numbered tiles as the map
        above. Scroll through it: the stage you are reading stays marked.
      </p>
      <UiFigure class="lesson-figure path-figure" :number="1">
        <TimelineFigure />
        <template #caption>
          The path of one change. Setup happens once before any change, and
          maintenance runs on its own schedule.
        </template>
      </UiFigure>
      <p class="prose">
        That is the sequence on paper. Next, see what happens to one change
        when those safeguards are off or on.
      </p>
    </div>

    <section class="slide slide--fit reveal" aria-labelledby="why-agents-stop-early">
      <h2 id="why-agents-stop-early">See it in action</h2>
      <blockquote class="pull">
        An agent stops when the work <em>looks</em> done. The environment
        decides whether “looks done” and “is done” are the same thing.
      </blockquote>
      <div class="prose">
        <p>
          A coding agent edits files, runs the checks it has, and stops when the
          work looks done. What it catches depends on what the environment
          gives it.
        </p>
        <p>
          Figure 2 tests four safeguards: a check command and tests for code
          errors, a <strong>seeded app</strong> (a running app preloaded with
          sample data) for crashes on real pages, and a deny rule to keep the
          agent out of secrets such as <code>.env</code>. Turn each one on to see who
          catches each hidden problem.
        </p>
      </div>
    </section>

    <div class="slide reveal">
      <UiFigure class="lesson-figure" :number="2">
        <CatchFigure />
        <template #caption>
          Who catches it? The same change with and without four parts of an
          agent-ready environment. Illustrative scenario.
        </template>
      </UiFigure>
      <p class="prose">
        Each safeguard in Figure 2 belongs to a pillar: the check command and
        tests to static and test gates, the seeded app to a reproducible
        environment, and the deny rule to bounded autonomy. Next come the
        principles those pillars serve, then the pillars themselves.
      </p>
    </div>

    <section class="slide reveal" aria-labelledby="principles">
      <h2 id="principles">Six principles</h2>
      <p class="prose">
        Six principles say what the pillars are for: the rows of the map in
        <a href="#how-it-fits-together">How it fits together</a>. They are a
        lens on the pillars, not extra pillars, and they add no score.
      </p>
      <UiFigure class="lesson-figure">
        <PrinciplesFigure />
        <template #caption>
          Each principle adds to one environment. No single one makes it
          agent-ready.
        </template>
      </UiFigure>
    </section>

    <section class="slide reveal" aria-labelledby="principles-and-pillars">
      <h3 id="principles-and-pillars">What each principle asks, and the pillars that serve it</h3>
      <dl class="terms principle-list stagger">
        <div v-for="principle in principles" :key="principle.name">
          <dt>{{ principle.name }}</dt>
          <dd>
            {{ principle.meaning }}
            <PillarTags class="principle-list__pillars" :pillars="principle.pillars" />
          </dd>
        </div>
      </dl>
    </section>

    <section class="slide reveal" aria-labelledby="principles-at-work">
      <h3 id="principles-at-work">Three principles at work</h3>
      <dl class="terms stagger">
        <div>
          <dt>Continuous improvement</dt>
          <dd>
            The loop the audit already runs: a correction made twice becomes an
            instruction line (pillar 4), a repeated review finding that verifies a gap becomes a
            lint rule, test, or documented decision, and the
            <a href="#maintenance">decay test</a> removes a line a newer model
            no longer needs.
          </dd>
        </div>
        <div>
          <dt>Simplicity</dt>
          <dd>
            A test for every fix the audit proposes. A fix must not add more to
            maintain than it removes: lines, hooks, rules, steps, or tools. The
            manual work it removes, such as a person rerunning checks, counts.
            When two fixes close the same gap, the audit proposes the one with
            less to maintain. The test never drops the fix for an unenforced
            “never” rule or for a gap in how far an agent can carry a change.
          </dd>
        </div>
        <div>
          <dt>Verifiability</dt>
          <dd>
            Moves a person's review from the code to the proof. Agents and tools
            check the code; a person checks the end result and key metrics.
            <a href="#review-the-proof">Review the proof</a> shows how.
          </dd>
        </div>
      </dl>
    </section>

    <section class="slide reveal" aria-labelledby="the-pillars">
      <h2 id="the-pillars">The eight pillars</h2>
      <p class="prose">
        The pillars are the map's columns, and every pillar does one of three
        jobs: tell, check, or bound. Each rule
        also travels on one of two channels: advisory text the agent can
        weigh, or an enforced gate that runs regardless.
      </p>
      <h3 id="tell-check-bound">Three jobs: tell, check, bound</h3>
      <dl class="terms jobs stagger">
        <div>
          <dt>Tell</dt>
          <dd>
            Give the agent what the code cannot show, such as an old helper to
            avoid or the command that runs every check.
          </dd>
        </div>
        <div>
          <dt>Check</dt>
          <dd>
            Return pass or fail through a type checker, tests, or a setup health
            check.
          </dd>
        </div>
        <div>
          <dt>Bound</dt>
          <dd>
            Limit what the agent can touch and name who approves results, such as
            blocking <code>.env</code> files or requiring merge approval.
          </dd>
        </div>
      </dl>
      <p class="prose">
        In Figure 2, the check command, tests, and seeded app check the work,
        and the deny rule bounds it. Written rules only tell. They cannot
        verify results.
      </p>
    </section>

    <section class="slide reveal" aria-labelledby="placement-advisory-or-enforced">
      <h3 id="placement-advisory-or-enforced">Advisory or enforced</h3>
      <div class="prose">
        <ul>
          <li><strong>Advisory</strong> guidance is text: prompts, <code>AGENTS.md</code> or <code>CLAUDE.md</code>, and skills. The agent weighs it and may skip it.</li>
          <li><strong>Enforced</strong> checks, such as hooks, deny rules, or required CI, run at a tool call, commit, or merge regardless.</li>
        </ul>
      </div>
      <UiFigure class="lesson-figure" :number="3">
        <ol class="channels stagger" aria-label="How a rule reaches an action">
          <li class="channels__advisory">
            <span class="lesson-label">Advisory</span>
            <span>Prompt, <code>AGENTS.md</code>, skills</span>
          </li>
          <li>
            <span class="lesson-label">The agent</span>
            <span>Weighs the guidance and decides what to do</span>
          </li>
          <li class="channels__enforced">
            <span class="lesson-label">Enforced, at the boundary</span>
            <span>Hooks, deny rules, sandbox, type checker, required CI</span>
          </li>
          <li>
            <span class="lesson-label">The action</span>
            <span>Runs the tool call, commit, or merge, or blocks it</span>
          </li>
        </ol>
        <template #caption>
          Enforced checks run between decision and action, whatever the agent
          chose.
        </template>
      </UiFigure>
    </section>

    <div class="slide slide--fit reveal">
      <p class="prose">Four layers carry these channels, from the agent outward:</p>
      <ol class="layers stagger">
        <li><strong>The host and its sandbox</strong> decide what the agent can reach at all.</li>
        <li><strong>Instruction files and skills</strong> advise.</li>
        <li><strong>Hooks</strong> enforce at each tool call and when the agent tries to finish.</li>
        <li><strong>Repository rules and required CI</strong> enforce at merge. Set to require checks on the commit being merged (including a review check, when review must block the merge) and an approval of its latest changes (or a merge authorized in advance within enforced limits), with no direct pushes or bypass, they physically stop an agent or a person from merging code that fails its checks or skipped review. Production deploys need a gate of their own.</li>
      </ol>
    </div>

    <div class="slide slide--fit reveal">
      <p class="prose">
        Put the fast checks (tests, lint, type checks, complexity, coverage)
        behind one cheap local command, and name it in the instruction files.
        People run checks that cost them nothing, and an agent usually runs
        the command its instructions name. Hooks and required CI enforce it
        where no exception is acceptable.
      </p>
      <div class="prose">
        <p>Choose the channel by whether the rule allows exceptions.</p>
        <ul>
          <li>
            Enforce rules with no exceptions. When text fails, put the rule in
            code, as OpenAI's
            <a :href="sources.harnessEngineering.href">harness engineering article</a>
            describes.
          </li>
          <li>
            When an agent keeps missing an advisory line, enforce it if it has no
            exceptions, or shorten the file. Emphasis fixes neither.
          </li>
          <li>
            Keep preferences advisory. Hooks sometimes block valid actions and
            need upkeep, so a large enforced set means preferences leaked in.
          </li>
          <li>
            Write error messages that state how to fix the failure.
          </li>
        </ul>
      </div>
    </div>

    <div class="slide reveal">
      <p class="prose">
        Below are the eight pillars, grouped by job. Each says who builds it,
        when it runs, how an audit checks it, and which principles it serves,
        and links its full criteria.
      </p>
      <UiFigure class="lesson-figure" :number="4">
        <ul class="pillar-map stagger">
          <li v-for="group in pillarMap" :key="group.job">
            <span class="lesson-label">{{ group.job }}</span>
            <ul>
              <li v-for="pillar in group.pillars" :key="pillar.number">
                <a :href="`#${pillar.reference.replace(/\.md$/, '')}`"
                  >{{ pillar.title }}
                  <span class="pillar-tag">Pillar {{ pillar.number }}</span></a
                >
              </li>
            </ul>
          </li>
        </ul>
        <template #caption>
          The pillars by job. Select one to jump to it.
        </template>
      </UiFigure>
    </div>

    <div class="slide reveal">
      <PillarSection
        v-bind="pillar(1)"
        :reference-base="referenceBase"
      >
        <template #who>Your team sets module boundaries and the tools that check them.</template>
        <template #when>Whenever the agent reads code for an example to copy, and in checks and CI.</template>
        <p>
          Agents copy patterns they find, including ones you are replacing. With
          one pattern per job, the nearest example is right.
        </p>
        <template #check>
          In three recent features, each decision (such as validation or
          permissions) lives in one place. Duplication and boundary tools pass.
        </template>
        <template #good>
          <ul>
            <li>One module owns each concept, and others call it.</li>
            <li>Tools enforce dependency direction: dependency-cruiser, import-linter, Go <code>internal/</code> packages, or ArchUnit.</li>
            <li>Legacy areas say “do not copy,” enforced where possible with a lint rule banning old imports.</li>
          </ul>
        </template>
      </PillarSection>
    </div>

    <div class="slide reveal">
      <PillarSection
        v-bind="pillar(2)"
        :reference-base="referenceBase"
      >
        <template #who>Your team, or an agent you ask, puts every static check behind one <code>check</code> command and makes CI require it.</template>
        <template #when>While the agent works, in a <code>Stop</code> hook before it finishes, and in required CI.</template>
        <p>
          The command that runs types and lint is the most useful line in an
          instruction file. A <code>Stop</code> hook makes running it required
          before the agent finishes.
        </p>
        <template #check>
          One command runs every static check locally and in CI. Clean
          <code>main</code> passes, and you count <strong>suppressions</strong>
          (lines or settings that silence a check) by kind: inline directives,
          rules turned off in config, and allowlist entries.
        </template>
        <template #good>
          <ul>
            <li>Strict types: TypeScript <code>strict</code>, mypy or Pyright strict, <code>go vet</code> with staticcheck, Clippy denying warnings.</li>
            <li>Lint, dead code, unused dependencies, complexity, and duplication checks.</li>
            <li>Warnings fail builds, and every suppression states why.</li>
            <li>Error messages say how to fix failures.</li>
            <li>A dependency audit, such as <code>pnpm audit</code>, runs in the gate, and automated update pull requests (Renovate or Dependabot) pass the same gates as any other change.</li>
          </ul>
        </template>
      </PillarSection>
    </div>

    <div class="slide reveal">
      <PillarSection
        v-bind="pillar(3)"
        :reference-base="referenceBase"
      >
        <template #who>Your team sets up the test runner and a single-file command. Whoever makes a change, agent or person, adds its tests.</template>
        <template #when>While the agent works, before it finishes, and in required CI.</template>
        <p>
          Agents often stop after unit tests or a <code>curl</code> call, yet
          catch more bugs testing end to end. A test that cannot fail gives false
          confidence.
        </p>
        <template #check>
          One command runs a single test file. Sampled tests each verify one
          behavior and guard against one realistic regression.
        </template>
        <template #good>
          <ul>
            <li>Each layer owns one risk: unit for pure logic, component for public contracts, integration for real boundaries, and end-to-end for key user journeys.</li>
            <li>Regression tests fail before the fix.</li>
            <li>Mutation testing on critical modules proves tests can fail.</li>
            <li>Performance budgets on the app (bundle size, page load, latency) and on test and CI duration fail the build when crossed.</li>
          </ul>
        </template>
      </PillarSection>
    </div>

    <div class="slide reveal">
      <PillarSection
        v-bind="pillar(4)"
        :reference-base="referenceBase"
      >
        <template #who>Your team writes and prunes <code>AGENTS.md</code> or <code>CLAUDE.md</code>, and the skills.</template>
        <template #when><code>AGENTS.md</code> and skill descriptions load at session start. A full skill loads only when a task needs it.</template>
        <p>
          Files loaded into every session cost attention on every task. Put each
          line through the <strong>two-question test</strong>: could the agent
          find this in the code, and would it look? If yes to both, delete it.
          Keep check commands anyway. For global rules, use the
          <a href="#maintenance">decay test</a>.
        </p>
        <template #check>
          Every always-loaded line passes the two-question or decay test, and
          every documented command runs.
        </template>
        <template #good>
          <ul>
            <li>Always-loaded files list install, single-test, typecheck, lint, and run commands, plus non-obvious decisions and mistakes corrected twice.</li>
            <li>Repeated procedures live in skills, loaded only when needed.</li>
            <li>Skip directory layouts: agents find them fast, and descriptions go stale.</li>
          </ul>
        </template>
      </PillarSection>
    </div>

    <div class="slide reveal">
      <PillarSection
        v-bind="pillar(5)"
        :reference-base="referenceBase"
      >
        <template #who>Your team chooses the review angles, what triggers each, and a read-only reviewer agent.</template>
        <template #when>On each pull request, before it merges.</template>
        <p>
          A reviewer in a fresh context never saw the author's reasoning, so it
          is not swayed by it. Asked to find problems, a model always finds some,
          and fixing them all adds needless code. Tell the reviewer what to skip,
          and check each finding against the code before anyone fixes it.
        </p>
        <template #check>
          Each review angle (such as security) has a trigger, runs read-only in
          a fresh context, and has its findings verified before fixes.
        </template>
        <template #good>
          <ul>
            <li>Leave anything a tool can check to pillar 2.</li>
            <li>Check every change against its spec or ticket. Run other angles only when the diff carries that risk: simplicity for over-engineered code, test value for brittle or overlapping tests, security, or performance.</li>
            <li>Automated reviewers in CI, such as CodeRabbit or the Codex and Claude code review integrations, run on every pull request without anyone starting them. Their findings are checked like any other.</li>
            <li>A person reviews the proof, not the code: an end result that fits the change, a reproducible run, and the key metrics it can move. A pull request with only the diff and green checks is a finding.</li>
            <li>A person authorizes merges, per PR or in advance under pillar 7.</li>
          </ul>
        </template>
      </PillarSection>
    </div>

    <div class="slide reveal">
      <PillarSection
        v-bind="pillar(6)"
        :reference-base="referenceBase"
      >
        <template #who>Your team, or an agent you ask, scripts setup, seed data, and teardown, and proves them inside the agent's sandbox.</template>
        <template #when>Whenever the agent needs to see its change running. It starts from a fresh <strong>worktree</strong>: a separate git checkout without ignored files or installed dependencies.</template>
        <p>
          Agents need a running app with realistic test data. A setup failure may
          not stop them:
          <a :href="sources.copilotEnvironment.href">GitHub's Copilot documentation</a>
          notes it continues in a partial environment. End setup with a
          <strong>health check</strong> that fails loudly when the app did not
          start.
        </p>
        <template #check>
          Inside the agent's sandbox, one command starts a seeded, healthy app
          from a fresh worktree. Two worktrees run at once without collisions.
        </template>
        <template #good>
          <ul>
            <li>A repeatable seed loads key states (empty, error, each permission level) with no production personal data.</li>
            <li>Agents observe the app via browser automation, logs, and traces.</li>
            <li>Guidance repositories use a throwaway host home and a harness that runs agents against it.</li>
          </ul>
        </template>
      </PillarSection>
    </div>

    <div class="slide reveal">
      <PillarSection
        v-bind="pillar(7)"
        :reference-base="referenceBase"
      >
        <template #who>A person decides the limits: what must never happen, the run caps, and who signs off. An agent can write the configuration.</template>
        <template #when>On every tool call, and at each merge, deploy, or irreversible action.</template>
        <p>Before an agent runs unattended, answer five questions:</p>
        <ol>
          <li>What counts as done?</li>
          <li>Can it check its own work?</li>
          <li>What may it touch?</li>
          <li>What stops it?</li>
          <li>Where does the result go, and who signs off?</li>
        </ol>
        <p>
          Put rules that must never break in deny rules, hooks, or the sandbox,
          or in repository rules, which enforce them at merge.
          A model that judges whether an action is safe can be wrong.
        </p>
        <template #check>
          Every “never” rule is a deny rule, hook, sandbox limit, or repository
          rule. Unattended
          runs have turn or spend caps and named sign-off.
        </template>
        <template #good>
          <ul>
            <li>Deny rules block secrets and protected paths.</li>
            <li>Worktrees or containers isolate runs with least-privilege tokens.</li>
            <li>A person authorizes merges, deploys, and irreversible actions, either per action or in advance with stated scope, enforced limits, a run cap, and named sign-off. Skipping repeated prompts is not a gap.</li>
          </ul>
        </template>
      </PillarSection>
    </div>

    <div class="slide reveal">
      <PillarSection
        v-bind="pillar(8)"
        :reference-base="referenceBase"
      >
        <template #who>Whoever maintains the instruction files and skills.</template>
        <template #when>When the guidance changes, and after a new model ships.</template>
        <p>
          <a :href="sources.skillAuthoring.href">Anthropic's skill authoring guide</a>
          says to measure the agent without guidance first, then add the minimum
          needed to fix observed failures. Test every target model: one may need
          an instruction another does not.
        </p>
        <template #check>
          Each instruction file or skill has evidence that it changes behavior
          compared with no guidance.
        </template>
        <template #good>
          <ul>
            <li>Evaluations compare guidance against none on matched tasks, model, and harness.</li>
            <li>Routing checks confirm skill descriptions trigger when expected.</li>
            <li>Pruning deletes instructions the current model already follows.</li>
          </ul>
        </template>
      </PillarSection>
    </div>

    <section class="slide reveal" aria-labelledby="review-the-proof">
      <h2 id="review-the-proof">Review the proof, not the code</h2>
      <blockquote class="pull">
        Agents and tools check the code. A person checks the proof.
      </blockquote>
      <UiFigure class="lesson-figure">
        <ProofFigure />
        <template #caption>
          The person who signs off checks what the change does, not every line
          that does it.
        </template>
      </UiFigure>
      <p class="prose">
        When agents write most of the code, a person cannot read every line,
        and the gates above make it unnecessary.
      </p>
    </section>

    <section class="slide reveal" aria-labelledby="what-the-proof-holds">
      <h3 id="what-the-proof-holds">What the proof holds</h3>
      <p class="prose">
        Each pull request carries proof that a person can check without
        reading the diff:
      </p>
      <dl class="terms stagger">
        <div>
          <dt>An end result that fits the change</dt>
          <dd>The change working in the running app, with screenshots or a recording for UI; command output for a CLI; the rendered page for documentation; eval results for guidance.</dd>
        </div>
        <div>
          <dt>A reproducible run</dt>
          <dd>The commands and their output, and for a fix, the run that failed before it and passes after.</dd>
        </div>
        <div>
          <dt>Key metrics</dt>
          <dd>Where the change can move them, such as performance budgets, coverage, error rates, or eval scores.</dd>
        </div>
      </dl>
      <div class="prose">
        <p>
          A person reads code only where the proof falls short, or where a
          review angle's risk calls for it, such as security.
        </p>
        <p>
          An audit counts a pull request whose only evidence is the diff and
          green checks as a gap that an agent can fix, whether or not the
          person who signs off reads the diff. The sign-off itself stays.
        </p>
      </div>
    </section>

    <section class="slide reveal" aria-labelledby="where-to-start">
      <h2 id="where-to-start">Where to start</h2>
      <div class="prose">
        <p>
          You do not need all eight pillars to begin: audit an existing
          repository, or add the gates before you write code on a new one.
        </p>
        <p>
          For an existing repository, install the skill below and ask: “Audit
          this repository for agent readiness.”
        </p>
      </div>
      <UiCodeBlock
        :code="install"
        language="bash"
        variant="compact"
        :copyable="enhanced"
        :wrap="true"
      />
      <StartFigure />
    </section>

    <section class="slide reveal" aria-labelledby="new-project">
      <h3 id="new-project">New project</h3>
      <div class="prose">
        <p>
          Add the gates before you write code, while they cost the least. Aim
          first for an agent that can start the app, run every check, and stay
          out of what it must never touch. Then it can carry a change to a pull
          request that a person reviews, and each later gate lets that person
          review less.
        </p>
        <p>
          Ask the skill to set up a new project, or follow the order in its
          <a :href="skill.source">New project procedure</a>.
        </p>
        <p>
          When you ask the skill for an audit, here is how it scores each pillar
          and orders the fixes.
        </p>
      </div>
      <NewProjectFigure />
    </section>

    <section class="slide reveal" aria-labelledby="audit-procedure">
      <h2 id="audit-procedure">Run an audit</h2>
      <div class="prose">
        <p>
          An audit turns the eight pillar checks into scores, a statement of how
          much the agent can do alone, and an ordered fix list.
        </p>
        <p>
          The skill audits two things: the repository itself, and its agent
          guidance (instruction files, skills, and review gates). A repository
          that ships guidance, like Filip Stack, needs both.
        </p>
      </div>
      <AuditFigure />
    </section>

    <div class="slide reveal">
      <h3 id="scoring">How a pillar is scored</h3>
      <UiFigure class="lesson-figure" :number="5">
        <ol class="ladder stagger" aria-label="Score levels">
          <li v-for="(level, index) in scoreLevels" :key="level.score" :style="{ '--step': index }">
            <span class="ladder__score">{{ level.score }}</span>
            <strong>{{ level.name }}</strong>
            <span>{{ level.text }}</span>
            <span class="ladder__dot" aria-hidden="true" />
          </li>
        </ol>
        <template #caption>
          Each level builds on the last. Required CI blocking merge, or a
          blocking hook, is enforced. Optional CI stays at level 2.
        </template>
      </UiFigure>
    </div>

    <div class="slide reveal">
      <div class="prose">
        <ul>
          <li>Give each pillar the highest level its verified evidence meets. Checks you could not run stay Unverified.</li>
          <li>When a pillar covers several files, skills, or review angles, score the weakest one that applies.</li>
          <li>Mark a pillar N/A when it does not apply, with a one-line reason, and leave it out of the total.</li>
          <li>The strongest evidence is a run in a fresh checkout inside the sandbox. Reading a script supports level 1 at most.</li>
        </ul>
        <p>
          <a :href="skill.source">SKILL.md</a> has the full rubric.
        </p>
      </div>
      <WeakestFigure />
    </div>

    <section class="slide reveal" aria-labelledby="try-it">
      <h3 id="try-it">Try it: score your static gates</h3>
      <div class="prose">
        <ol>
          <li>Find the command that runs every static gate, such as types, lint, dead code, complexity, and duplication.</li>
          <li>Run it on clean <code>main</code>. Note commit, duration, and result.</li>
          <li>Check that CI runs the same command, and count suppressions.</li>
          <li>Compare with pillar 2's audit check and Figure 5. Level 2 needs all of steps 1 to 3: one command, a green run on clean <code>main</code>, the same command in CI, and counted suppressions.</li>
          <li>For level 3, confirm the branch rules require the check to merge, and that its results are tracked over at least 20 runs or 30 days.</li>
        </ol>
        <p>
          Write one gap and its fix, such as making an optional CI check required
          (enforced, because it blocks merge).
        </p>
      </div>
      <LevelStairsFigure />
    </section>

    <section class="slide slide--fit reveal" aria-labelledby="report">
      <h3 id="report">What the report contains</h3>
      <div class="prose">
        <ul>
          <li>Each pillar's score, evidence, top gap, and fix.</li>
          <li>For each fix, its channel (advisory or enforced) and its owner: an agent can build it, or a person must decide it.</li>
          <li>How far an agent can carry a change today, where it first stops, and the fix that unlocks the next stage. Sign-offs the team chose stay as policy.</li>
          <li>Each check it could not verify, and what that check needs.</li>
        </ul>
        <p>
          Fixes sort first by <strong>blast radius</strong>: how much damage a
          miss causes. Unenforced pillar 7 rules on secrets, protected paths, or
          irreversible actions come first, with anything hiding them, such as a
          truncated instruction file. Durability and cost follow.
        </p>
        <p>
          Every fix must also pass the <a href="#principles-at-work">simplicity
          test</a>, except a fix for an unenforced “never” rule or a gap in how
          far an agent can carry a change. Those get the fix with the least to
          maintain.
        </p>
      </div>
    </section>

    <div class="slide reveal">
      <UiFigure class="lesson-figure" :number="6">
        <div class="order">
          <div v-for="group in fixOrder" :key="group.start">
            <span class="lesson-label">{{ group.label }}</span>
            <ol class="order__chips stagger" :start="group.start">
              <li v-for="(number, index) in group.pillars" :key="number" class="order__chip">
                <span class="order__step"
                  ><span class="fg-site-sr-only">Step </span
                  >{{ group.start + index }}</span
                >
                {{ pillar(number).title }}
                <a
                  class="pillar-tag"
                  :href="pillarAnchor(number)"
                  >Pillar {{ number }}</a
                >
              </li>
            </ol>
          </div>
          <p class="order__scale" aria-hidden="true">
            <span>Most durable</span><span>Least durable</span>
          </p>
        </div>
        <template #caption>
          After blast radius, fixes follow durability.
        </template>
      </UiFigure>
    </div>

    <section class="slide slide--fit reveal" aria-labelledby="worked-example">
      <h2 id="worked-example">Worked example: auditing this repository</h2>
      <p class="prose">
        Filip Stack ships both code and agent guidance, so its audit checked
        both.
      </p>
      <UiAlert class="lesson-caveat">
        <p>
        This audit ran on 2026-11-01 at <code>bc1587d1</code> in the thread that
        wrote the skill, so it is not independent. CI results were unreadable
        from the sandbox, so scores rest on local runs or source inspection.
        </p>
      </UiAlert>
      <div class="prose">
        <p>
          A fresh <code>pnpm install --frozen-lockfile</code> failed inside
          Claude Code's sandbox: one dependency ships a <code>.env</code> file,
          and the sandbox blocks writes to <code>**/.env*</code>. It works on a
          workstation, so timing setup there would score an environment agents
          never get.
        </p>
      </div>
    </section>

    <div class="slide reveal">
      <p class="prose">
        Every pillar scored 1, for a total of 8 of 24. The first three rows of
        the fix list:
      </p>
      <div class="lesson-table">
        <table class="scorecard">
          <caption class="fg-site-sr-only">First three fixes for Filip Stack, in fix order</caption>
          <thead>
            <tr>
              <th scope="col">Pillar, in fix order</th>
              <th scope="col">Top gap and fix</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in scorecard" :key="row.pillar">
              <th scope="row">
                <span>{{ row.name }}</span>
                <span class="pillar-tag">Pillar {{ row.pillar }}</span>
                <UiScore :score="1" />
              </th>
              <td>
                <p>{{ row.gap }}</p>
                <p class="scorecard__fix">
                  <span>Fix:</span> {{ row.fix }}
                  <UiBadge>{{ row.channel }}</UiBadge>
                </p>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="slide reveal">
      <div class="prose">
        <p>
          The other five gaps: about 4,700 lines of root scripts and tests had
          no static check, pull requests had no fresh-context reviewer, no
          duplication tool ran, some documented commands were never run, and
          global guidance had no baseline test.
        </p>
        <p>Fixes merged since:</p>
        <ul>
          <li>
            <a :href="`${repository}/pull/83`">#83</a> added the Guardrails
            plugin, whose hook enforces the no-AI-attribution and 1Password rules
            (pillar 7).
          </li>
          <li>
            <a :href="`${repository}/pull/79`">#79</a> added setup and
            single-test commands to <code>AGENTS.md</code> (pillars 3 and 6).
          </li>
          <li>
            <a :href="`${repository}/pull/82`">#82</a> added Fallow to
            <code>pnpm check</code> (pillars 1 and 2). Root scripts still lack a
            type check, keeping pillar 2 partial.
          </li>
        </ul>
        <p>
          An independent rerun on 2026-11-03 at <code>7c09fbed</code>, with
          borrowed dependencies, scored 10 of 24. Code shape and test gates
          reached 2. Fresh setup still failed, keeping pillar 6 at 1.
        </p>
        <p>
          Once the gates are in place, the written guidance still ages as vendor
          sources change and newer models improve.
        </p>
      </div>
    </div>

    <section class="slide reveal" aria-labelledby="maintenance">
      <h2 id="maintenance">Keeping guidance current</h2>
      <p class="prose">Agent guidance, including this page, goes stale in two ways.</p>
      <dl class="terms stagger">
        <div>
          <dt>Drift</dt>
          <dd>A vendor source changes, so a cited claim no longer matches.</dd>
        </div>
        <div>
          <dt>Decay</dt>
          <dd>A newer model follows an instruction by default, so it adds no value or hurts results.</dd>
        </div>
      </dl>
      <StaleFigure />
    </section>

    <div class="slide reveal">
      <div class="prose">
        <p>Review the guidance when any of these happens:</p>
        <ul>
          <li>A frontier model your agents use is released.</li>
          <li>A source you cite, or a vendor changelog you watch, changes.</li>
          <li>An audit score disagrees with how agents actually perform in that repository.</li>
          <li>A quarter passes with no review.</li>
        </ul>
        <p>
          The
          <a :href="`${referenceBase}${maintenanceFile}`">maintenance procedure</a>
          has the steps. Its core is the decay test: remove one section at a
          time, and delete it only when matched runs with and without it show no
          difference. Because it runs paid evaluations, set tasks and budget
          first. A monthly agent can recheck sources and open a PR.
        </p>
      </div>
      <DecayTestFigure />
    </div>

    <section class="slide reveal" aria-labelledby="durable-and-decaying-guidance">
      <h3 id="durable-and-decaying-guidance">Durable and decaying guidance</h3>
      <p class="prose">
        Guidance that makes up for a model's weaknesses loses value as models
        improve. Guidance that gives the model what it cannot get alone lasts.
        <a :href="sources.claudeCodeBestPractices.href">Anthropic's Claude Code best practices</a>
        now include “What you can stop doing.”
      </p>
      <div class="lesson-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Decaying: makes up for the model</th>
              <th scope="col">Durable: gives the model what it cannot get</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Emphasis, <code>IMPORTANT</code>, ALL CAPS</td>
              <td>Facts that are not in the repository</td>
            </tr>
            <tr>
              <td>“Think harder”, “keep going”, “don't be lazy”</td>
              <td>A check that returns pass or fail</td>
            </tr>
            <tr>
              <td>Architecture tours and file-layout descriptions</td>
              <td>Deterministic enforcement of rules with no exceptions</td>
            </tr>
            <tr>
              <td>Aggressive context management</td>
              <td>A running, observable, seeded environment</td>
            </tr>
            <tr>
              <td>Delegating to a subagent “for a better answer”</td>
              <td>An independent reviewer that did not see the author's reasoning</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="prose">
        A reproducible environment (pillar 6) lasts longest: no model can
        inspect an app that never started. Static and test gates follow.
        Documentation shrinks as models read code better.
      </p>
    </section>

    <div class="slide closing reveal">
      <CoverFigure small />
      <blockquote class="pull">
        Each gap is a place where a person still acts as the test suite or the
        guardrail. Each fix moves that person to a sign-off.
      </blockquote>
    </div>

    <section class="appendix" aria-labelledby="glossary">
      <h2 id="glossary">Glossary</h2>
      <dl class="fg-site-definitions">
        <template v-for="entry in glossary" :key="entry.term">
          <dt>{{ entry.term }}</dt>
          <dd>{{ entry.definition }}</dd>
        </template>
      </dl>
    </section>

    <section class="appendix" aria-labelledby="next-steps">
      <h2 id="next-steps">Next steps</h2>
      <ul class="parts">
        <li>
          <a href="/filip-stack/skills/agent-ready-environments/">Skill page</a>
          <p>When to use the skill and what you get.</p>
        </li>
        <li>
          <a :href="skill.source">Skill source</a>
          <p>The full procedure, rubric, and sources the agent follows.</p>
        </li>
        <li>
          <a :href="`${referenceBase}${maintenanceFile}`">Maintenance procedure</a>
          <p>The review triggers and steps, including the decay test.</p>
        </li>
      </ul>
    </section>

    <section class="appendix" aria-labelledby="further-reading">
      <h2 id="further-reading">Further reading</h2>
      <p class="prose">
        The vendor guidance behind this skill, last verified between 2026-11-01
        and 2026-11-17.
      </p>
      <ul class="further-reading">
        <li v-for="source in sources" :key="source.href">
          <a :href="source.href">{{ source.title }}</a>
          <span v-if="'note' in source" class="further-reading__note">{{ source.note }}</span>
        </li>
      </ul>
      <h3>Notes</h3>
      <ul class="further-reading">
        <li>The principles, the score ladder, the fix order, and the durability ranking are the skill's own. The vendor guides do not rank the pillars.</li>
        <li>The test layers in pillar 3 come from field practice, not vendor guidance.</li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
/* The story: one idea per screen. Every motion rule sits under .motion, which
   useScrollStory adds only when JavaScript runs and reduced motion is off. */
/* Text size for the lesson's SVG figures. A figure scales to its column, so phones raise it to keep labels readable.
   It grows with the reader's font size up to 16.8px, the size every figure's layout was checked at; browser zoom still scales the whole drawing. */
.story { --figure-text: min(var(--text-xs), 16.8px); display: grid; grid-template-columns: minmax(0, 1fr); }
.story__progress { position: fixed; inset: 0 0 auto; z-index: 20; display: none; height: 3px; pointer-events: none; }
.story.ready .story__progress { display: block; }
.story__progress > span { display: block; height: 100%; background: var(--color-accent); transform: scaleX(0); transform-origin: 0 50%; }

.slide { display: flex; flex-direction: column; justify-content: center; gap: var(--space-4); min-height: 100svh; padding-block: var(--space-16); }
.slide > * { min-width: 0; }
/* A text-only slide with no figure to draw takes its content's height, so it never leaves most of a screen empty. */
.slide--fit { min-height: auto; }
.cover { min-height: calc(100svh - 5rem); padding-block: var(--space-6) var(--space-12); gap: var(--space-5); }
.cover h1 { margin: 0; font-size: clamp(2.25rem, 6vw, 3.25rem); line-height: 1.05; }
.slide h2 { margin: 0; font-size: clamp(1.75rem, 4.5vw, 2.5rem); line-height: 1.15; }
.slide > h3 { margin: 0; font-size: clamp(1.375rem, 3vw, 1.75rem); line-height: 1.2; }
/* The Back button's empty slot can follow a slide's heading after a jump; the element after it keeps its margin. */
.slide h3 + *, .slide h2 + *, .slide h2 + :deep(.return-link-slot + *), .slide > h3 + :deep(.return-link-slot + *) { margin-top: var(--space-1); }
/* With a large default font a long word can be wider than a phone, so headings and pull quotes may break inside it. */
.slide :is(h1, h2, h3, .pull) { overflow-wrap: anywhere; }
.scroll-hint { color: var(--color-muted); font-size: var(--text-sm); }
.scroll-hint span { display: inline-block; }
.motion .live.scroll-hint span { animation: hint-bob 1.6s ease-in-out infinite; }
@keyframes hint-bob { 50% { transform: translateY(4px); } }
.pull { max-width: 30ch; margin: 0; padding-left: var(--space-4); border-left: 3px solid var(--color-accent); font-size: clamp(1.375rem, 3.6vw, var(--text-2xl)); font-weight: var(--weight-semibold); line-height: 1.3; }
.closing { align-items: flex-start; gap: var(--space-8); }
.appendix { display: grid; gap: var(--space-4); padding-block: var(--space-8); }
.appendix + .appendix { border-top: 1px solid var(--color-border-subtle); }

/* Reveal: each child of a slide rises in turn; lists marked .stagger follow item by item. */
.motion .reveal > *, .motion .reveal .stagger > * { opacity: 0; transform: translateY(22px); transition: opacity 0.7s ease, transform 0.7s cubic-bezier(0.2, 0.7, 0.2, 1); transition-delay: calc(var(--i, 0) * 90ms); }
.motion .reveal.in > *, .motion .reveal.in .stagger > * { opacity: 1; transform: none; }
/* A slide reached through an in-page link shows at once (see ReturnLink). */
.motion .reveal.arrived > *, .motion .reveal.arrived .stagger > * { opacity: 1; transform: none; transition: none; }
/* Keyboard focus shows its slide at once, so focus never lands on hidden content.
   Only opacity jumps: moving the content would shift a link between mouse down and up and cancel the click. */
.motion .reveal:focus-within > *, .motion .reveal:focus-within .stagger > * { opacity: 1; transition-property: transform; }

/* Plain lists: a bold term over a muted sentence, with no bullets or boxes. */
.terms { display: grid; gap: var(--space-4); max-width: var(--measure); margin: 0; }
.terms > div { display: grid; gap: var(--space-1); }
.terms dt { font-weight: var(--weight-semibold); }
.terms dd { margin: 0; color: var(--color-muted); }
.principle-list__pillars { margin-top: var(--space-1); }
.layers { display: grid; gap: var(--space-3); max-width: var(--measure); padding-inline-start: 1.25em; }

.lesson-label { display: block; color: var(--color-muted); font-size: var(--text-xs); font-weight: var(--weight-semibold); }

/* UiFigure sets no outer margin; the lesson spaces its figures here. */
.lesson-figure { margin-block: var(--space-2); }
/* Figure 1 pins its stage list, which a scrolling plate would trap. */
.path-figure :deep(.fg-figure__plate) { overflow: visible; }

/* Figure 3: four nodes joined by arrows; the enforced node sits on the boundary in the accent. */
.channels, .ladder, .pillar-map, .order__chips, .order p { max-width: none; }
.channels { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-6); margin: 0; padding: 0; list-style: none; font-size: var(--text-sm); }
.channels > li { position: relative; display: grid; gap: var(--space-1); align-content: start; padding: var(--space-3); border: 1px solid var(--color-border-subtle); border-radius: var(--radius-panel); background: var(--color-surface-raised); }
.channels > li + li::before { content: '→'; position: absolute; top: 50%; left: calc(-1 * var(--space-6)); width: var(--space-6); color: var(--color-muted); text-align: center; translate: 0 -50%; }
.channels > .channels__advisory { border-style: dashed; }
.channels > .channels__enforced { border-color: var(--color-accent); box-shadow: 0 0 0 1px var(--color-accent); }
.motion .in .channels > .channels__enforced { animation: enforce 0.6s 1.1s both; }
@keyframes enforce { from { border-color: var(--color-border-subtle); box-shadow: 0 0 0 1px transparent; } }

/* Figure 5: each level is one step higher than the one before, and a marker hops up to the top. */
.ladder { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); align-items: end; gap: var(--space-2); margin: 0; padding: var(--space-4) 0 0; list-style: none; font-size: var(--text-sm); }
.ladder > li { position: relative; display: grid; gap: var(--space-1); align-content: start; padding: var(--space-3); border: 1px solid var(--color-border-subtle); border-radius: var(--radius-panel); background: var(--color-surface-raised); overflow-wrap: anywhere; }
.ladder > li:nth-child(1) { min-height: 7rem; }
.ladder > li:nth-child(2) { min-height: 9rem; }
.ladder > li:nth-child(3) { min-height: 11rem; }
.ladder > li:nth-child(4) { min-height: 13rem; border-color: var(--color-accent); }
.ladder > li > span:nth-child(3) { color: var(--color-muted); }
.ladder__score { font-size: var(--text-xl); font-weight: var(--weight-semibold); font-variant-numeric: tabular-nums; }
.ladder__dot { position: absolute; top: -8px; left: 50%; width: 14px; height: 14px; margin-left: -7px; border-radius: 50%; background: var(--color-accent); opacity: 0; }
.ladder > li:last-child .ladder__dot { opacity: 1; }
.motion .in .ladder__dot { animation: hop 0.5s both; animation-delay: calc(1s + var(--step) * 0.45s); }
.motion .in .ladder > li:last-child .ladder__dot { animation-name: land; }
@keyframes hop { 0% { opacity: 0; transform: translateY(-10px); } 35%, 70% { opacity: 1; transform: none; } 100% { opacity: 0; } }
@keyframes land { from { opacity: 0; transform: translateY(-10px); } 60% { transform: translateY(2px) scale(1.15); } }

/* Figure 4: the pillars grouped by job. */
.pillar-map { display: grid; grid-template-columns: 1fr 1.3fr 1fr; gap: var(--space-4); margin: 0; padding: 0; list-style: none; }
.pillar-map > li { display: grid; gap: var(--space-2); align-content: start; }
.pillar-map ul { display: grid; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
.pillar-map a { display: grid; align-content: center; min-height: var(--control-touch); padding: var(--space-2) var(--space-3); border: 1px solid var(--color-border-subtle); border-radius: var(--radius-inline); background: var(--color-surface-raised); color: var(--color-text); font-size: var(--text-md); text-decoration: none; overflow-wrap: anywhere; }
@media (hover: hover) { .pillar-map a:hover { border-color: var(--color-border); text-decoration: none; } }
/* Figures 4 and 6: the pillar number is a tag, not a position. */
.pillar-tag { display: block; width: fit-content; margin-top: var(--space-1); color: var(--color-muted); font-size: var(--text-xs); }
@media (hover: hover) { a.pillar-tag:hover { color: var(--color-text); } }

/* Figure 6: the fix order. */
.order { display: grid; gap: var(--space-2); font-size: var(--text-sm); container-type: inline-size; }
.order > div { display: grid; gap: var(--space-2); }
.order > div + div { margin-top: var(--space-3); }
.order__chips { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
.order__chip { display: block; padding: var(--space-2); border: 1px solid var(--color-border-subtle); border-radius: var(--radius-panel); background: var(--color-surface-raised); line-height: var(--leading-tight); }
.order__step { display: block; font-size: var(--text-lg); font-weight: var(--weight-semibold); font-variant-numeric: tabular-nums; }
.order__scale { display: flex; justify-content: space-between; margin-top: var(--space-4); padding-top: var(--space-1); border-top: 1px solid var(--color-border-subtle); color: var(--color-muted); font-size: var(--text-xs); }
/* Seven steps share one row only when each has room for its longest word. */
@container (max-width: 52rem) {
  .order__chips { grid-template-columns: minmax(0, 1fr); }
  .order__scale { display: none; }
}

.lesson-table { min-width: 0; max-width: 100%; overflow-x: auto; font-size: var(--text-md); }
.lesson-table table { width: 100%; border-collapse: collapse; }
.lesson-table th { padding: 0 var(--space-4) var(--space-2) 0; color: var(--color-muted); font-size: var(--text-sm); font-weight: var(--weight-medium); text-align: start; vertical-align: top; }
.lesson-table td, .lesson-table tbody th, .lesson-table tfoot th { padding: var(--space-3) var(--space-4) var(--space-3) 0; border-top: 1px solid var(--color-border-subtle); color: var(--color-text); font-size: var(--text-md); vertical-align: top; }
.lesson-table tbody tr:last-child > * { border-bottom: 1px solid var(--color-border-subtle); }
.scorecard tbody th { width: min(13rem, 40%); font-weight: var(--weight-medium); }
.scorecard tbody th > span:first-child { display: block; }
.scorecard .pillar-tag { margin-bottom: var(--space-1); font-weight: var(--weight-regular); }
.scorecard td p + p { margin-top: var(--space-1); }
.scorecard__fix { color: var(--color-muted); }
.scorecard__fix > span:first-child { color: var(--color-text); font-weight: var(--weight-medium); }
.lesson-caveat { max-width: var(--measure); font-size: var(--text-md); }

.further-reading { display: grid; gap: var(--space-2); max-width: var(--measure); font-size: var(--text-md); }
.further-reading__note { display: block; color: var(--color-muted); font-size: var(--text-sm); }

/* rem follows the reader's text size, so large text stacks these layouts on wider screens too. */
@media (max-width: 50rem) {
  .channels { grid-template-columns: minmax(0, 1fr); gap: var(--space-5); }
  .channels > li + li::before { content: '↓'; top: calc(-1 * var(--space-5)); left: 50%; width: auto; height: var(--space-5); line-height: var(--space-5); translate: -50% 0; }
  .ladder { grid-template-columns: minmax(0, 1fr); gap: var(--space-4); }
  .ladder > li { min-height: 0 !important; margin-left: 0; }
  .ladder > li:nth-child(2) { margin-left: var(--space-4); }
  .ladder > li:nth-child(3) { margin-left: var(--space-8); }
  .ladder > li:nth-child(4) { margin-left: var(--space-12); }
  .pillar-map { grid-template-columns: minmax(0, 1fr); }
  .scorecard tbody th { width: 9rem; }
}
/* On phones a body slide takes its content's height, so short screens leave no gaps; the cover keeps a full screen. */
@media (max-width: 640px) {
  .slide { min-height: auto; padding-block: var(--space-12); }
  .slide.cover { min-height: calc(100svh - 4rem); }
  .story { --figure-text: min(calc(var(--text-xs) * 1.4), 16.8px); }
}
</style>
