import { useReplaced } from "../lib/replaced.js";
import { CardLink } from "./CardPanel.js";

/** On a stopped card another card made unnecessary: which one finished the issue, and that nothing is needed. */
export function ReplacedLine({ packageId }: { packageId: string }) {
  const by = useReplaced().find((r) => r.package_id === packageId);
  if (!by) return null;
  return (
    <p className="small" role="note">
      Nothing is needed here: <CardLink id={by.replaced_by}>{by.title}</CardLink> finished issue #{by.issue}. Run this card again only if you still want its version.
    </p>
  );
}
