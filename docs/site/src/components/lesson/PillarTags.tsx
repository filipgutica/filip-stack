import { lessonPillars } from "./pillars";

interface PillarTagsProps {
  pillars: readonly number[];
  className?: string;
}

const tags = (numbers: readonly number[]) =>
  numbers.map((number) => {
    const { title, file } = lessonPillars[number - 1]!;
    return { number, title, anchor: `#${file.replace(/\.md$/, "")}` };
  });

// Links to the pillar sections. Each shows the pillar's numbered tile, the
// same mark the "How it fits together" map uses, and its title, so a tag
// reads on its own wherever it appears.
export default function PillarTags({ pillars, className }: PillarTagsProps) {
  return (
    <span className={className ? `pillar-tags ${className}` : "pillar-tags"}>
      {tags(pillars).map((tag) => (
        <a
          key={tag.number}
          className="pillar-tag"
          href={tag.anchor}
          aria-label={`Pillar ${tag.number}: ${tag.title}`}
        >
          <span className="pillar-tag__tile" aria-hidden="true">
            {tag.number}
          </span>
          {tag.title}
        </a>
      ))}
    </span>
  );
}
