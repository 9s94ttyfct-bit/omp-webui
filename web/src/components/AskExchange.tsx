import { MessageCircleQuestion } from "lucide-react";
import { useT } from "../i18n/index.ts";
import type { AskExchange as Exchange } from "../lib/answered-ask.ts";

export function AskExchange({ exchange }: { exchange: Exchange }) {
	const t = useT();
	return (
		<div
			className="my-1.5 rounded-xl border border-border bg-bg-soft px-3 py-2 text-sm [overflow-wrap:anywhere]"
			data-testid="ask-exchange"
		>
			<p className="mb-1.5 flex items-center gap-2 text-xs font-medium text-muted">
				<MessageCircleQuestion size={14} className="shrink-0 text-accent" aria-hidden />
				{t("panel.reqReview")}
			</p>
			{exchange.context ? <p className="mb-2 whitespace-pre-wrap text-muted">{exchange.context}</p> : null}
			<dl className="space-y-2">
				{exchange.questions.map(({ question, answer, context }, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: one immutable list, with potentially repeated question text.
					<div key={i}>
						<dt className="font-medium whitespace-pre-wrap">{question}</dt>
						{context ? <dd className="whitespace-pre-wrap text-muted">{context}</dd> : null}
						<dd className="mt-0.5 border-l-2 border-accent/40 pl-2 whitespace-pre-wrap" data-testid="ask-answer">
							{answer}
						</dd>
					</div>
				))}
			</dl>
		</div>
	);
}
