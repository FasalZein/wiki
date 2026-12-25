// Measures the extension inside real Pi. README.md has the command. BENCH_FILE is a file that a page covers.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import pointer from "../index.ts";
import { pageReader } from "../pages.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;
const ms = (value: number) => Number(value.toFixed(4));

export default function bench(pi: ExtensionAPI) {
	const handlers: Record<string, Handler> = {};
	let entries = 0;
	pointer({ on: (name: string, handler: Handler) => { handlers[name] = handler; }, appendEntry: () => { entries++; } } as unknown as ExtensionAPI);

	pi.on("session_start", async (event, ctx) => {
		const covered = process.env.BENCH_FILE ?? "";
		const outside = join(mkdtempSync(join(tmpdir(), "bench-")), "a.ts");
		writeFileSync(outside, "x");
		const call = (toolName: string, path: string, nested = false) => handlers.tool_result?.({
			toolName, toolCallId: "1", input: { path }, content: [], isError: false, ...(nested ? { parentToolCallId: "0" } : {}),
		}, ctx);

		const delay = monitorEventLoopDelay({ resolution: 1 });
		delay.enable();
		const cpu = process.cpuUsage();
		const start = performance.now();
		handlers.session_start?.(event, ctx);
		const starting = performance.now() - start;
		while (!call("read", covered)) await new Promise((done) => setTimeout(done, 1));
		const wall = performance.now() - start;
		const used = process.cpuUsage(cpu);
		delay.disable();
		console.error(JSON.stringify({ load: { sessionStartMs: ms(starting), wallMs: ms(wall), cpuMs: (used.user + used.system) / 1000, longestBlockMs: ms(delay.max / 1e6) } }));

		const readPages = pageReader(process.env.WIKI_VAULT ?? "");
		await readPages();
		const again = process.cpuUsage();
		const from = performance.now();
		const pages = await readPages();
		const refresh = process.cpuUsage(again);
		console.error(JSON.stringify({ refresh: { pages: pages.length, wallMs: ms(performance.now() - from), cpuMs: (refresh.user + refresh.system) / 1000 } }));

		for (const [name, run] of Object.entries({
			"other tool": () => call("bash", ""),
			"read in a script": () => { call("read", covered, true); },
			"read, page already shown": () => call("read", covered),
			"read outside a repository": () => call("read", outside),
		})) {
			const times: number[] = [];
			const before = process.cpuUsage();
			for (let i = 0; i < 17_000; i++) {
				const t = performance.now();
				run();
				times.push(performance.now() - t);
			}
			const spent = process.cpuUsage(before);
			times.sort((a, b) => a - b);
			console.error(JSON.stringify({ [name]: { calls: times.length, medianMs: ms(times[8500] ?? 0), p99Ms: ms(times[16830] ?? 0), maxMs: ms(times.at(-1) ?? 0), cpuMsPerCall: ms((spent.user + spent.system) / 1000 / times.length) } }));
		}
		console.error(JSON.stringify({ entries }));
	});
}
