import { Breadcrumbs } from "@filipgutica/react-ui";
import { SiteHeader, SiteNav } from "@filipgutica/react-ui/site";
import type { Catalog, CatalogSkill, SkillContent } from "./catalog";
import { pageContents } from "./page-contents";
import OverviewPage from "./components/pages/OverviewPage";
import CliPage from "./components/pages/CliPage";
import DesignSystemPage from "./components/pages/DesignSystemPage";
import FieldGuidePage from "./components/pages/FieldGuidePage";
import AgentReadyEnvironmentsPage from "./components/pages/AgentReadyEnvironmentsPage";
import GuidesPage from "./components/pages/GuidesPage";
import { guides, guidesHref } from "./guides";
import SkillPage from "./components/pages/SkillPage";

interface AppProps {
  catalog: Catalog;
  page: string;
  skill?: CatalogSkill;
  content?: SkillContent;
}

const repository = "https://github.com/filipgutica/filip-stack";

const WorkflowAnalyticsPage = () => (
  <>
    <section className="intro" aria-labelledby="title">
      <Breadcrumbs items={[{ label: "Overview", href: "/filip-stack/" }, { label: "Workflow Analytics" }]} />
      <h1 id="title">Workflow Analytics</h1>
      <p className="lede">View counts of coding sessions, reviews, and delegates in a separate hub.</p>
      <p>
        Choose 7, 14, 28, 90 or 180 days on any page. Page updated shows when the hub calculated this view.
        Check the latest report date and open Collection gaps to see what’s missing.
      </p>
      <p>
        On Overview, open Daily requests to see answered T3 question cards by topic and permission decisions
        by machine. Topics are estimates. The records cannot show who answered or whether work stopped.{" "}
        <a href={`${repository}#workflow-analytics`}>Enable counts across projects</a>.
      </p>
      <p>
        Overview counts typed prompts up to the first Ready to close: Yes reply in each measured session. It
        cannot tell whether you closed the thread or why you followed up. It cannot measure guidance cost or
        assign tokens to a PR or task.
      </p>
      <p>
        On Overview, press New tokens, then Flow, to follow tokens from each machine to its models and to the
        main agent or sub-agents.{" "}
        <a href={`${repository}#where-new-tokens-went`}>See how they are counted</a>.
      </p>
      <p>
        On Machines, pick a model to compare errors caused by each machine’s setup, such as a missing program,
        with all tool errors and new tokens. At a glance names the lowest and highest machine when their gap is clear. It opens on the model that machines share and that used the most new tokens. Claude and Codex are compared apart, because they report
        errors differently. A machine without enough counts says why. Machines do different work, so a gap
        shows a difference and not its cause.{" "}
        <a href={`${repository}#errors-and-efficiency-by-machine`}>See what each count means</a>.
      </p>
      <p>
        On Review loops, compare loop and panel findings by round. The table shows how many review attempts
        have a recorded decision from the lead, including a delegated implementer who started a review.
        A Claude continuation can complete the original round.
        A reviewer verdict alone leaves the decision counts unknown. Separate critic and council counts and budget hits are unknown.
        Loops by model shows who built and who reviewed each change, and how many loops went to an arbiter.
      </p>
      <p>
        On Log, press a session, review round or delegate to see its counts, its models and the other rounds
        of the same loop. Reports groups daily counts into weekly downloads.
      </p>
    </section>
    <section aria-labelledby="stored-data">
      <h2 id="stored-data">What the hub stores</h2>
      <p>
        The hub stores counts, fixed categories, and keyed identifiers formatted as <code>k:</code> followed
        by 64 hexadecimal characters. The pages omit those identifiers. It never stores memory text: the
        Memories page reads it from Field Guide each time you open it.
      </p>
      <p>
        Newer clients also send how many tool calls failed in each session, by kind. No command, path, tool name
        or error text is sent.
      </p>
    </section>
    <section aria-labelledby="try-the-demo">
      <h2 id="try-the-demo">Try the synthetic demo</h2>
      <p>
        Run the hub on loopback and open Overview, Review loops, Log, or Reports.{" "}
        <a href={`${repository}#workflow-analytics`}>Read the demo instructions</a>.
      </p>
    </section>
    <section aria-labelledby="run-a-hub">
      <h2 id="run-a-hub">Run your own hub</h2>
      <p>
        To open Overview from a trusted HTTPS directory on the same hostname, set <code>directoryPort</code>{" "}
        and configure the link to send only its origin.
      </p>
      <p>
        In Safari, tap <strong>Open Analytics</strong> on the confirmation page to view the dashboard. If the
        browser hides the referrer, paste the Overview address into the address bar.
      </p>
      <p>
        Set up the hub on one always-on Linux machine. Setup prints the Tailscale Serve command for you to
        run, and refuses while Funnel is on. Rerun it after an update, and roll back to the previous release
        if the update misbehaves. <a href={`${repository}#set-up-the-hub`}>Read the hub setup steps</a>.
      </p>
    </section>
    <section aria-labelledby="review-memories">
      <h2 id="review-memories">Review what agents remember</h2>
      <p>
        Open Field Guide on the hub and choose Memories to see what Field Guide saved on the hub machine.
        Promote a suggestion so agents start using it, or remove a memory and undo that later. Memories is off
        by default, and only the machines you list can open it.{" "}
        <a href={`${repository}#review-memories-on-the-hub`}>Turn on Memories</a>.
      </p>
    </section>
    <section aria-labelledby="collect-counts">
      <h2 id="collect-counts">Collect your counts</h2>
      <p>
        Choose the directories you want to measure and when to start collecting. Preview a night’s rows before
        you enable push. <a href={`${repository}#set-up-a-client`}>Read the client setup steps</a>.
      </p>
    </section>
    <section aria-labelledby="keep-history">
      <h2 id="keep-history">Keep your Field Guide history</h2>
      <p>
        If Field Guide’s nightly report already runs, import its measured days and collect the days it
        skipped. <a href={`${repository}#keep-field-guide-history`}>Read the migration steps</a>.
      </p>
    </section>
    <section aria-labelledby="field-guide-section">
      <h2 id="field-guide-section">Show Field Guide counts</h2>
      <p>
        A client set up from a Field Guide root that writes <code>analytics-export.json</code> also sends its
        captures, misses, and last sync on a separate route. On Field Guide’s Activity page, open a tile to check daily
        counts. Scoring shows how many eligible prompts the nightly run checked for corrections. Missing or
        partial days in either period hide the comparison.{" "}
        <a href={`${repository}#show-field-guide-counts`}>Read how the section works</a>.
      </p>
    </section>
  </>
);

const Page = ({ catalog, page, skill, content }: AppProps) => {
  if (skill && content) return <SkillPage skill={skill} content={content} catalog={catalog} />;
  switch (page) {
    case "/filip-stack/cli/":
      return <CliPage />;
    case "/filip-stack/design-system/":
      return <DesignSystemPage />;
    case "/filip-stack/field-guide/":
      return <FieldGuidePage />;
    case "/filip-stack/workflow-analytics/":
      return <WorkflowAnalyticsPage />;
    case guidesHref:
      return <GuidesPage />;
    case "/filip-stack/agent-ready-environments/":
      return <AgentReadyEnvironmentsPage catalog={catalog} />;
    default:
      return <OverviewPage catalog={catalog} />;
  }
};

export default function App({ catalog, page, skill, content }: AppProps) {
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
      label: "Documentation",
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

  const contents =
    skill && content
      ? [
          {
            items: [
              ...content.sections.map(({ id, heading }) => ({ href: `#${id}`, label: heading })),
              ...(content.related.length ? [{ href: "#related", label: "Related skills" }] : []),
            ],
          },
        ]
      : pageContents[page];

  return (
    <>
      {/* A plain link, so the page also scrolls back to the start of the content. */}
      <a className="fg-site-skip" href="#main">
        Skip to content
      </a>
      {/* The docs shell places the rail and contents before main. */}
      <div className="fg-site-docs">
        <SiteHeader
          project="filip-stack"
          links={[
            { label: "GitHub", href: repository },
            { label: "Releases", href: `${repository}/releases` },
            { label: "Changelog", href: `${repository}/blob/main/CHANGELOG.md` },
          ]}
        />
        <SiteNav label="Documentation" groups={groups} contents={contents} />
        <main id="main" className="fg-site-prose">
          <Page catalog={catalog} page={page} skill={skill} content={content} />
          <nav className="pager" aria-label="Pages">
            {previous ? (
              <a rel="prev" href={previous.href}>
                <span>Previous</span>
                {previous.label}
              </a>
            ) : null}
            {next ? (
              <a rel="next" href={next.href}>
                <span>Next</span>
                {next.label}
              </a>
            ) : null}
          </nav>
        </main>
        <footer className="fg-site-footer">
          <a href="https://github.com/filipgutica">Built by Filip Gutica</a>
          <nav aria-label="Project links">
            <a href={`${repository}/blob/main/CHANGELOG.md`}>Changelog</a>
            <a href={`${repository}/issues`}>Report an issue</a>
          </nav>
        </footer>
      </div>
    </>
  );
}
