// A Pi extension with a model that follows a script, so a test drives real Pi without a provider.
// POINTER_SCRIPT holds the tool calls as JSON: [[tool name, arguments], ...], one per model turn.
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function scriptedModel(pi: ExtensionAPI) {
	const faux = fauxProvider({ provider: "scripted", models: [{ id: "script" }] });
	const steps: Parameters<typeof fauxToolCall>[] = JSON.parse(process.env.POINTER_SCRIPT ?? "[]");
	faux.setResponses([
		...steps.map(([name, args]) => async () => {
			// A real model takes longer than this. The pages load in the meantime.
			await new Promise((done) => setTimeout(done, 300));
			return fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
		}),
		fauxAssistantMessage(fauxText("done")),
	]);
	pi.registerProvider(faux.provider);
}
