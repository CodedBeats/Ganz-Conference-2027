import type { AttendeeSummary, SummaryCard, SummaryGroup } from "@/lib/registration/summary";

const Group = ({ group }: { group: SummaryGroup }) => (
    <div>
        {group.heading && <h4 className="mb-2 text-sm font-medium text-teal-dark/60">{group.heading}</h4>}
        <dl className="space-y-1.5 text-sm">
            {group.items.map((item) => (
                <div key={item.label} className="flex items-baseline justify-between gap-4">
                    <dt className="text-teal-dark/80">{item.label}</dt>
                    <dd className={item.count === 0 ? "text-teal-dark/40 tabular-nums" : "font-medium text-teal-dark tabular-nums"}>{item.count}</dd>
                </div>
            ))}
        </dl>
    </div>
);

const Card = ({ card }: { card: SummaryCard }) => (
    <article aria-labelledby={`summary-${card.id}`} className="rounded-2xl bg-teal-pale p-5">
        <h3 id={`summary-${card.id}`} className="mb-4 text-lg leading-tight font-heading">
            {card.title}
        </h3>
        <div className="space-y-5">
            {card.groups.map((group) => (
                <Group key={group.heading ?? card.id} group={group} />
            ))}
        </div>
        {card.note && <p className="mt-4 text-xs text-teal-dark/60">{card.note}</p>}
    </article>
);

/** The Summary page's numbers (P2-24d): the attendee total, then one card per group. */
export const SummaryCards = ({ summary }: { summary: AttendeeSummary }) => (
    <div className="space-y-6">
        <p className="text-teal-dark">
            <span className="text-4xl leading-none font-heading tabular-nums">{summary.total}</span>{" "}
            <span className="text-teal-dark/70">{summary.total === 1 ? "person is" : "people are"} coming</span>
        </p>
        <div className="grid gap-4 md:grid-cols-2">
            {summary.cards.map((card) => (
                <Card key={card.id} card={card} />
            ))}
        </div>
    </div>
);
