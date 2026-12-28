import { Badge, Breadcrumbs, CodeBlock } from "@filipgutica/react-ui";
import SkillList from "../SkillList";
import type { Catalog, CatalogSkill, SkillContent } from "../../catalog";

interface SkillPageProps {
  skill: CatalogSkill;
  content: SkillContent;
  catalog: Catalog;
}

export default function SkillPage({ skill, content, catalog }: SkillPageProps) {
  const skills = [...catalog.workflow, ...catalog.standalone];
  const relatedSkills = content.related
    .map((name) => skills.find((skill) => skill.name === name))
    .filter((skill) => skill !== undefined);
  const install = `npx skills add filipgutica/filip-stack -g -a claude-code codex -s ${[skill.name, ...skill.requires].join(" ")} -y`;

  return (
    <>
      <section className="intro" aria-labelledby="title">
        <Breadcrumbs
          items={[
            { label: "Overview", href: "/filip-stack/" },
            skill.group === "Workflow"
              ? { label: "Workflow skills", href: "/filip-stack/#workflow" }
              : { label: "Standalone skills", href: "/filip-stack/#standalone" },
            { label: skill.name },
          ]}
        />
        <h1 id="title">
          <code>{skill.name}</code>
        </h1>
        <p className="lede" dangerouslySetInnerHTML={{ __html: skill.summaryHtml }} />
        <dl className="fg-site-facts">
          <div>
            <dt>{skill.group === "Workflow" ? "Plugin" : "Install"}</dt>
            <dd>{skill.group === "Workflow" ? "Workflow" : "On its own"}</dd>
          </div>
          <div>
            <dt>Runs</dt>
            <dd>
              {skill.manual ? (
                <>
                  <Badge>Manual</Badge> ·{" "}
                  <code>
                    /{skill.group === "Workflow" ? "workflow:" : ""}
                    {skill.name}
                  </code>
                </>
              ) : (
                "Picked when a request matches"
              )}
            </dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>
              <a href={skill.source}>SKILL.md</a>
            </dd>
          </div>
          {skill.upstreamHtml ? (
            <div>
              <dt>Adapted from</dt>
              <dd className="skill-origins" dangerouslySetInnerHTML={{ __html: skill.upstreamHtml }} />
            </div>
          ) : null}
        </dl>
        {skill.group === "Standalone" ? (
          <CodeBlock code={install} language="bash" variant="compact" wrap />
        ) : null}
      </section>
      {content.sections.map((section) => (
        <section key={section.id} aria-labelledby={section.id}>
          <h2 id={section.id}>{section.heading}</h2>
          <div className="prose" dangerouslySetInnerHTML={{ __html: section.html }} />
        </section>
      ))}
      {relatedSkills.length ? (
        <section aria-labelledby="related">
          <h2 id="related">Related skills</h2>
          <SkillList skills={relatedSkills} related />
        </section>
      ) : null}
    </>
  );
}
