<script setup lang="ts">
import { UiAlert, UiBreadcrumbs } from "@filipgutica/ui";
import { UiCommandList } from "@filipgutica/ui/site";
import HostCommands from "../HostCommands.vue";
const commands = {
  claude: "claude plugin install field-guide@filip-stack",
  codex: "codex plugin add field-guide@filip-stack",
  notice:
    'Field-guide: Activated shared guidance: "Prefer pnpm over npm." Say "undo that learning" to reverse it.',
};
const management = [
  {
    command: "/field-guide:field-guide audit",
    description:
      "Lists stored guidance without changing it (in Codex, use $field-guide:field-guide audit).",
  },
  {
    command: "Say “undo that learning”",
    description: "Reverses the last saved learning.",
  },
  {
    command: "Ask the agent to consolidate overlapping guidance",
    description:
      "Merges overlapping project records into one and gives an undo command.",
  },
  {
    command: "Ask the agent to make a rule standing",
    description:
      "Shows up to eight shared records first in every session, for rules no prompt would match (standing set).",
  },
  {
    command: "Ask the agent to suppress a record that conflicts with your instructions",
    description:
      "Hides the record everywhere and blocks confirming it until you remove it (suppress add).",
  },
];
</script>

<template>
  <section class="intro" aria-labelledby="title">
    <UiBreadcrumbs
      :items="[{ label: 'Overview', href: '/filip-stack/' }, { label: 'Field Guide' }]"
    />
    <h1 id="title">Field Guide</h1>
    <p class="lede">
      Field Guide is an optional plugin that saves your preferences and
      corrections locally so you do not repeat them.
    </p>
    <dl class="fg-site-facts">
      <div>
        <dt>Stores in</dt>
        <dd><code>~/.field-guide</code>, local and untracked</dd>
      </div>
      <div>
        <dt>Hosts</dt>
        <dd>Claude Code and Codex</dd>
      </div>
      <div>
        <dt>Needed by</dt>
        <dd>Nothing. Workflow does not depend on it.</dd>
      </div>
    </dl>
  </section>

  <section aria-labelledby="install">
    <h2 id="install">Install</h2>
    <p class="section-intro">
      Add the marketplace first (see the
      <a href="/filip-stack/">overview</a>), then install:
    </p>
    <HostCommands :claude="commands.claude" :codex="commands.codex" />
    <p class="hint">
      Adds hooks that run at session start, on each prompt, and after shell
      commands. In Codex, review and trust the hooks, then restart to load the
      plugin.
    </p>
  </section>

  <section aria-labelledby="first-use">
    <h2 id="first-use">Save your first preference</h2>
    <div class="prose">
      <p>Tell the agent what to remember:</p>
      <blockquote><p>Remember that I prefer pnpm over npm.</p></blockquote>
      <p>
        The agent creates <code>~/.field-guide</code> if needed, saves a short
        paraphrase, and confirms in one line:
      </p>
      <div class="code-scroll" tabindex="0" role="region" aria-label="Example notice">
        <pre><code>{{ commands.notice }}</code></pre>
      </div>
    </div>
    <p class="hint">
      Future sessions load it when it matches the repository or one of your
      prompts.
    </p>
  </section>

  <section aria-labelledby="hub">
    <h2 id="hub">Check shared memory</h2>
    <p>
      If your machines sync through a Field Guide hub, open <code>/memory</code>
      on the hub. Check which machines have acknowledged the current revision,
      see recent shared guidance changes, and review where confirmations came
      from. Reload the page to refresh it.
    </p>
    <p>
      The hub uses your Tailscale login for page access and can use a
      custom HTTPS port. Set it up with <code>field-guide-hub.mjs setup</code>
      on the hub host, then run <code>field-guide.mjs hub join</code> on each
      machine; your guide then syncs hourly. <code>field-guide.mjs hub status</code>
      lists every machine's last exchange and receipt and fails for one that is
      missing or stale. An upgrade keeps the previous runner, so
      <code>--rollback</code> returns to it. See the
      <a href="https://github.com/filipgutica/filip-stack/blob/main/plugins/field-guide/skills/field-guide/references/storage.md#hub-service">hub service reference</a>
      for setup, backups, and restore.
    </p>
  </section>

  <section aria-labelledby="manage">
    <h2 id="manage">See or undo what it saved</h2>
    <UiCommandList
      :items="management"
      :copyable="false"
      command-header="Do this"
      description-header="What happens"
    />
  </section>

  <section aria-labelledby="confirm">
    <h2 id="confirm">Confirm guidance for a gated action</h2>
    <div class="prose">
      <p>
        Some guidance covers a gated action your instructions normally ask about
        first, such as removing merged branches. For those records, the agent
        gives you an ID. Send a main-thread prompt containing only
        <code>confirm fg:&lt;id&gt;</code> to mark it <code>[confirmed]</code>.
      </p>
      <p>
        Only that exact prompt in a main thread confirms a record. Extra text,
        quoted IDs, pasted reports, and subagent or delegate prompts confirm
        nothing. No command creates a confirmation on its own, and agent
        guidance forbids the agent from sending one. Editing, withdrawing, or
        deleting the record removes its confirmation.
      </p>
    </div>
  </section>

  <section aria-labelledby="maintain">
    <h2 id="maintain">Keep the guide small</h2>
    <div class="prose">
      <p>
        Over time, several project records can overlap. Ask the agent to merge
        them into one record. You can undo any merge within 90 days, and undone
        merges are not suggested again.
      </p>
      <p>
        Merges never rewrite confirmed guidance automatically, and shared
        records are not merged yet. To approve a merge of confirmed records,
        send the exact <code>confirm fg:proposal:&lt;id&gt;</code> prompt the
        agent gives you. Nightly maintenance reviews overlaps and can apply
        reversible project merges and archives (90-day undo) without editing
        your instructions or skills. While confirmation history is intact, it
        never archives or merges any record you ever confirmed (even after
        unconfirming). It only flags or proposes changes for those protected
        records, and only flags other records when their subject holds a
        protected record. See the
        <a href="https://github.com/filipgutica/filip-stack/blob/main/plugins/field-guide/skills/field-guide/references/dreaming.md">maintenance reference</a>
        for exact rules.
      </p>
    </div>
  </section>

  <section aria-labelledby="decide">
    <h2 id="decide">What it keeps</h2>
    <p class="section-intro">
      Before each final reply, the agent chooses one of three actions:
    </p>
    <dl class="fg-site-definitions">
      <dt>Capture</dt>
      <dd>
        Saves a clear, lasting preference or correction (including when to use a
        manual-only skill) and shows a one-line notice.
      </dd>
      <dt>Ask</dt>
      <dd>
        If scope or wording is unclear, asks one question and waits to save.
      </dd>
      <dt>Skip</dt>
      <dd>
        Saves nothing that is task-specific, tentative, sensitive, or already in
        your instructions, code, or an automatic skill.
      </dd>
    </dl>
    <UiAlert tone="info"
      >Stores short paraphrases only, never transcripts, prompts, credentials,
      or code dumps. Your current request and live code always outrank stored
      guidance.</UiAlert
    >
  </section>

  <section aria-labelledby="how">
    <h2 id="how">How it works</h2>
    <ol class="fg-site-steps">
      <li>
        <div>
          <p>
            <strong>Session start.</strong> Injects up to eight standing records
            you picked, up to three records for this repository, and a one-line
            list of other subjects to look up. Outside a repository, it injects
            only a shorter standing list.
          </p>
        </div>
      </li>
      <li>
        <div>
          <p>
            <strong>Each prompt you type.</strong> Searches with your prompt and
            injects up to two new matching records, within a fixed amount of
            text per session. Notices a host sends, such as pull request updates, are skipped.
          </p>
        </div>
      </li>
      <li>
        <div>
          <p>
            <strong>The first prompt you type in a main thread, and the first
            after each compaction.</strong> Reminds the agent to choose capture,
            ask, or skip before replying. Nothing enforces it.
          </p>
        </div>
      </li>
    </ol>
    <p class="hint">
      The amounts belong to the session: compaction repeats the session-start
      text and restores earlier shared records, but adds no prompt allowance.
      For manual lookups, see the
      <a href="https://github.com/filipgutica/filip-stack/blob/main/plugins/field-guide/skills/field-guide/SKILL.md#retrieve-guidance">skill</a>.
    </p>
    <p class="hint">
      Guidance can also be tagged for a merge, new pull request, 1Password
      secret read, or handoff. After a successful, recognized main-thread
      <code>gh pr merge</code> (once per named PR per session),
      <code>gh pr create</code>, or 1Password <code>op read</code>,
      <code>op item get</code>, <code>op inject</code>, or <code>op run</code>,
      also piped or inside <code>$(…)</code> (once per session), the hook injects
      one block of up to three tagged records not already shown, from a
      separate amount, so
      it still fits after a long conversation. Before handoff, the agent looks
      them up. Tags grant no extra authority.
    </p>
    <p class="hint">
      Local analytics are off by default and log metadata only, never prompts or
      guidance text.
    </p>
    <p class="hint">
      The hook also logs how much text it adds to each session, as character
      counts and record IDs, so you can see what Field Guide costs. The log stays
      on your machine and keeps the current month and the two before it.
    </p>
  </section>

  <section aria-labelledby="nightly">
    <h2 id="nightly">Advanced: a nightly report</h2>
    <div class="prose">
      <p>
        An optional nightly job reads the day's sessions in folders you opt
        in, counts the corrections you made, how your review loops went, and
        how often delegates needed a follow-up, and leaves a short report for
        your next prompt. The local dashboard shows weekly token use by model
        across main threads and delegates. It also compares prompt, correction,
        and follow-up counts across observed guidance revisions. The report
        lists preferences you can choose to save.
      </p>
      <p>
        You choose the folders in <code>~/.field-guide/config.json</code>.
        Only your typed prompts are sent, from sessions that start there and
        open with a message you typed, after the host's own setup such as
        <code>AGENTS.md</code>. A prompt may come with a short excerpt of the
        reply before it. Names you
        mark private, links, emails, and other identifiers are removed first.
        A small model behind your own OpenAI-compatible endpoint on this
        machine classifies them, within a fixed daily cap. Follow-ups to
        delegates and session facts stay on this machine.
        <code>read --print</code> shows what a later shared hub would receive:
        counts and keyed IDs only, never typed text. It also estimates how
        many sessions could share text if that is built later. Nothing is
        sent yet.
        See the
        <a href="https://github.com/filipgutica/filip-stack/blob/main/plugins/field-guide/skills/field-guide/references/nightly-report.md">nightly report reference</a>
        to set it up and install its timer. Its <code>backfill</code> command
        scores days from before you set it up, so the trend has a baseline.
      </p>
    </div>
  </section>

  <section aria-labelledby="sync">
    <h2 id="sync">Advanced: share preferences between machines</h2>
    <div class="prose">
      <p>
        The hub shares global guidance by default. To also sync project guidance,
        update every Field Guide installation, then set <code>"projects": true</code>
        in each guide's <code>hub.json</code>. Open a session in a repository to
        subscribe that machine. The machine sends and receives project guidance and
        confirmations while the checkout still has a network origin for that repository.
        The nightly job flags possible archives and merges of synced project guidance
        for you to review.
      </p>
      <p>
        Sync <code>~/.config/filip-stack/field-guide.json</code> and
        <code>field-guide-annotations.json</code> with your dotfile manager. The
        second file carries confirmations and event tags.
        <code>filip-stack field-guide-sync</code> imports both, then exports
        shared guidance back. See the
        <a href="/filip-stack/cli/#sync">CLI page</a> for setup.
      </p>
      <p>
        After each nightly run and each successful sync, Field Guide writes
        <code>analytics-export.json</code>: counts of captures and misses, and
        the last sync, with no text. Workflow Analytics can show it on its hub.
      </p>
      <ul>
        <li>
          Removing a confirmation on one machine revokes it everywhere after
          each machine syncs.
        </li>
        <li>
          If an older plugin modifies the store, its confirmations stop counting
          until you confirm again.
        </li>
        <li>
          Undoing a replacement or an archive reaches other machines after
          repeated syncs. It reverses only its own change, while withdrawals or
          other retirements of the same record still win. Only an archive of
          active shared guidance, undone on the machine that made it within 90
          days, can be reversed; other archives stay final.
        </li>
        <li>
          Update the Field Guide plugin and restart your agent before running
          <code>filip-stack update</code>, because older plugins cannot read
          newer stores.
        </li>
      </ul>
    </div>
  </section>
</template>
