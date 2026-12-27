<script setup lang="ts">
import { UiBreadcrumbs } from "@filipgutica/ui";
import { UiSiteHeader, UiSiteNav } from "@filipgutica/ui/site";
import type { Catalog, CatalogSkill, SkillContent } from "./catalog";
import { pageContents } from "./page-contents";
import OverviewPage from "./components/pages/OverviewPage.vue";
import CliPage from "./components/pages/CliPage.vue";
import DesignSystemPage from "./components/pages/DesignSystemPage.vue";
import FieldGuidePage from "./components/pages/FieldGuidePage.vue";
import AgentReadyEnvironmentsPage from "./components/pages/AgentReadyEnvironmentsPage.vue";
import GuidesPage from "./components/pages/GuidesPage.vue";
import { guides, guidesHref } from "./guides";
import SkillPage from "./components/pages/SkillPage.vue";

const { catalog, page, skill, content } = defineProps<{
  catalog: Catalog;
  page: string;
  skill?: CatalogSkill;
  content?: SkillContent;
}>();
const repository = "https://github.com/filipgutica/filip-stack";
const link = ({ label, href, code = false }: { label: string; href: string; code?: boolean }) => ({
  label,
  href,
  code,
  current: href === page,
});
const skillLink = ({ name }: CatalogSkill) =>
  link({ label: name, href: `/filip-stack/skills/${name}/`, code: true });
// Guides sit on their own page rather than at the end of the long skill list.
const groups = [
  {
    items: [
      link({ label: "Overview", href: "/filip-stack/" }),
      link({ label: "Guides", href: guidesHref }),
    ],
  },
  { label: "Workflow skills", items: catalog.workflow.map(skillLink) },
  { label: "Standalone skills", items: catalog.standalone.map(skillLink) },
  {
    label: "Setup",
    items: [
      link({ label: "filip-stack CLI", href: "/filip-stack/cli/" }),
      link({ label: "Design system", href: "/filip-stack/design-system/" }),
      link({ label: "Field Guide", href: "/filip-stack/field-guide/" }),
      link({ label: "Workflow Analytics", href: "/filip-stack/workflow-analytics/" }),
    ],
  },
];
// The pager walks the sidebar order, with each guide read right after the Guides page.
const order = groups
  .flatMap(({ items }) => items)
  .flatMap((item) =>
    item.href === guidesHref
      ? [item, ...guides.map(({ title, href }) => link({ label: title, href }))]
      : [item],
  );
const position = order.findIndex(({ current }) => current);
const previous = order[position - 1];
const next = order[position + 1];

const contents = skill && content
  ? [{
      items: [
        ...content.sections.map(({ id, heading }) => ({ href: `#${id}`, label: heading })),
        ...(content.related.length ? [{ href: "#related", label: "Related skills" }] : []),
      ],
    }]
  : pageContents[page];
</script>

<template>
  <a class="fg-site-skip" href="#main">Skip to content</a>
  <!-- The docs shell places the rail and contents before main. -->
  <div class="fg-site-docs">
    <UiSiteHeader
      project="filip-stack"
      :links="[
        { label: 'GitHub', href: repository },
        { label: 'Releases', href: `${repository}/releases` },
        { label: 'Changelog', href: `${repository}/blob/main/CHANGELOG.md` },
      ]"
    />
    <UiSiteNav label="Documentation" :groups="groups" :contents="contents" />
    <main id="main" class="fg-site-prose">
      <SkillPage
        v-if="skill && content"
        :skill="skill"
        :content="content"
        :catalog="catalog"
      />
      <CliPage v-else-if="page === '/filip-stack/cli/'" />
      <DesignSystemPage
        v-else-if="page === '/filip-stack/design-system/'"
      />
      <FieldGuidePage v-else-if="page === '/filip-stack/field-guide/'" />
      <template v-else-if="page === '/filip-stack/workflow-analytics/'">
        <section class="intro" aria-labelledby="title">
          <UiBreadcrumbs
            :items="[{ label: 'Overview', href: '/filip-stack/' }, { label: 'Workflow Analytics' }]"
          />
          <h1 id="title">Workflow Analytics</h1>
          <p class="lede">View counts of coding sessions, reviews, and delegates in a separate hub.</p>
          <p>Choose 7, 14, 28, 90 or 180 days on any page. Page updated shows when the hub calculated this view. Check the latest report date and open Collection gaps to see what’s missing.</p>
          <p>On Overview, open Daily requests to see answered T3 question cards by topic and permission decisions by machine. Topics are estimates. The records cannot show who answered or whether work stopped. <a :href="`${repository}#workflow-analytics`">Enable counts across projects</a>.</p>
          <p>Overview counts typed prompts up to the first Ready to close: Yes reply in each measured session. It cannot tell whether you closed the thread or why you followed up. It cannot measure guidance cost or assign tokens to a PR or task.</p>
          <p>On Review loops, compare loop and panel findings by round. The table shows how many review attempts have a recorded decision. Separate critic and council counts, budget hits and arbiter calls are unknown.</p>
          <p>Log shows recent activity. Reports groups daily counts into weekly downloads.</p>
        </section>
        <section aria-labelledby="stored-data">
          <h2 id="stored-data">What the hub stores</h2>
          <p>The hub stores counts, fixed categories, and keyed identifiers formatted as <code>k:</code> followed by 64 hexadecimal characters. The pages omit those identifiers.</p>
        </section>
        <section aria-labelledby="try-the-demo">
          <h2 id="try-the-demo">Try the synthetic demo</h2>
          <p>Run the hub on loopback and open Overview, Review loops, Log, or Reports. <a :href="`${repository}#workflow-analytics`">Read the demo instructions</a>.</p>
        </section>
        <section aria-labelledby="run-a-hub">
          <h2 id="run-a-hub">Run your own hub</h2>
          <p>To open Overview from a trusted HTTPS directory on the same hostname, set <code>directoryPort</code> and configure the link to send only its origin.</p>
          <p>In Safari, tap <strong>Open Analytics</strong> on the confirmation page to view the dashboard. If the browser hides the referrer, paste the Overview address into the address bar.</p>
          <p>Set up the hub on one always-on Linux machine. Setup prints the Tailscale Serve command for you to run, and refuses while Funnel is on. Rerun it after an update, and roll back to the previous release if the update misbehaves. <a :href="`${repository}#set-up-the-hub`">Read the hub setup steps</a>.</p>
        </section>
        <section aria-labelledby="collect-counts">
          <h2 id="collect-counts">Collect your counts</h2>
          <p>Choose the directories you want to measure and when to start collecting. Preview a night’s rows before you enable push. <a :href="`${repository}#set-up-a-client`">Read the client setup steps</a>.</p>
        </section>
        <section aria-labelledby="keep-history">
          <h2 id="keep-history">Keep your Field Guide history</h2>
          <p>If Field Guide’s nightly report already runs, import its measured days and collect the days it skipped. <a :href="`${repository}#keep-field-guide-history`">Read the migration steps</a>.</p>
        </section>
        <section aria-labelledby="field-guide-section">
          <h2 id="field-guide-section">Show Field Guide counts</h2>
          <p>A client set up from a Field Guide root that writes <code>analytics-export.json</code> also sends its captures, misses, and last sync on a separate route. On Field Guide, open a tile to check daily counts. Scoring shows how many eligible prompts the nightly run checked for corrections. Missing or partial days in either period hide the comparison. <a :href="`${repository}#show-field-guide-counts`">Read how the section works</a>.</p>
        </section>
      </template>
      <GuidesPage v-else-if="page === guidesHref" />
      <AgentReadyEnvironmentsPage
        v-else-if="page === '/filip-stack/agent-ready-environments/'"
        :catalog="catalog"
      />
      <OverviewPage v-else :catalog="catalog" />
      <nav class="pager" aria-label="Pages">
        <a v-if="previous" rel="prev" :href="previous.href"
          ><span>Previous</span>{{ previous.label }}</a
        >
        <a v-if="next" rel="next" :href="next.href"
          ><span>Next</span>{{ next.label }}</a
        >
      </nav>
    </main>
    <footer class="fg-site-footer">
      <a href="https://github.com/filipgutica">Built by Filip Gutica</a>
      <nav aria-label="Project links">
        <a :href="`${repository}/blob/main/CHANGELOG.md`">Changelog</a>
        <a :href="`${repository}/issues`">Report an issue</a>
      </nav>
    </footer>
  </div>
</template>
