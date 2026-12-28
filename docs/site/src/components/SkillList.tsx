import { Badge } from "@filipgutica/react-ui";
import type { CatalogSkill } from "../catalog";

interface SkillListProps {
  skills: CatalogSkill[];
  related?: boolean;
  /** False hides the right-hand trait, for a list whose skills all share it. */
  trait?: boolean;
}

const Trait = ({ skill, related }: { skill: CatalogSkill; related: boolean }) => {
  if (related) return <span className="trait">{skill.group}</span>;
  if (skill.manual)
    return (
      <span className="trait">
        <Badge>Manual</Badge> · /{skill.name}
      </span>
    );
  return <span className="trait">Picked by request</span>;
};

export default function SkillList({ skills, related = false, trait = true }: SkillListProps) {
  return (
    <ul className="skill-rows">
      {skills.map((skill) => (
        <li key={skill.name}>
          <a href={`/filip-stack/skills/${skill.name}/`}>
            <code>{skill.name}</code>
          </a>
          <p dangerouslySetInnerHTML={{ __html: skill.summaryHtml }} />
          {trait ? <Trait skill={skill} related={related} /> : null}
        </li>
      ))}
    </ul>
  );
}
