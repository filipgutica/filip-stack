import { Breadcrumbs, Figure } from "@filipgutica/react-ui";
import { formatGuideDate, guides, type Guide } from "../../guides";

const idOf = ({ href }: Guide) => `guide-${href.split("/").filter(Boolean).at(-1)}`;

export default function GuidesPage() {
  return (
    <>
      <section className="intro" aria-labelledby="guides-title">
        <Breadcrumbs items={[{ label: "Overview", href: "/filip-stack/" }, { label: "Guides" }]} />
        <h1 id="guides-title">Guides</h1>
        <p className="lede">
          Long-form lessons on setting up a repository for coding agents and working with them.
        </p>
      </section>

      <ol className="guides" aria-labelledby="guides-title">
        {guides.map((guide) => (
          <li key={guide.href}>
            <article className="guide" aria-labelledby={idOf(guide)}>
              {/* The title link is the one way in for keyboards and screen readers; the art repeats it for pointers. */}
              <a className="guide__art" href={guide.href} tabIndex={-1} aria-hidden="true">
                <Figure>
                  <guide.art />
                </Figure>
              </a>
              <div className="guide__text">
                <p className="guide__meta">
                  <span>Guide</span>
                  <time dateTime={guide.published}>{formatGuideDate(guide.published)}</time>
                  <span>{guide.readingMinutes} min read</span>
                </p>
                <h2 id={idOf(guide)}>
                  <a href={guide.href}>{guide.title}</a>
                </h2>
                <p className="guide__summary">{guide.summary}</p>
              </div>
            </article>
          </li>
        ))}
      </ol>
    </>
  );
}
