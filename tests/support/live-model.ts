/** Release tests use one explicit model for every real turn, including resumes and auxiliary calls. */
const haiku = {
	provider: "anthropic",
	id: "claude-haiku-5-5",
	name: "Claude Haiku 5.5",
	api: "anthropic-messages",
	tokenEnv: "ANTHROPIC_OAUTH_TOKEN",
	login: "Anthropic",
	other: { model: "anthropic/claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
};
const luna = {
	provider: "openai-codex",
	id: "gpt-6-luna",
	name: "GPT-6 Luna",
	api: "openai-codex-responses",
	tokenEnv: "OPENAI_CODEX_OAUTH_TOKEN",
	login: "OpenAI Codex",
	other: { model: "openai-codex/gpt-6-sol", name: "GPT-6 Sol" },
};

const selected = process.env.OMPW_E2E_OFFLINE ? undefined : process.env.OMPW_LIVE_MODEL;
export const liveModel = selected === "openai-codex/gpt-6-luna" ? luna : haiku;
export const modelRef = `${liveModel.provider}/${liveModel.id}`;
if (selected && selected !== modelRef) throw new Error(`Unsupported OMPW_LIVE_MODEL: ${selected}`);
