import {
	defineExtension,
	type PhaseCheckpointEvent,
	type PhaseSaveHook,
	ReadAfterWrite,
	type Tx,
} from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { openNodeSqliteStorage } from "../src/storage/sqlite/node.ts";
import { chatSetup, openChat, unanswered, waitFor } from "./chat-support.ts";
import { context } from "./session-support.ts";

describe("onPhaseCommit save hook", () => {
	it("fires on prepare to request for pi.generation with the open tx", async () => {
		const setup = chatSetup();
		const busy = unanswered();
		setup.faux.setResponses([busy.step]);

		const events: PhaseCheckpointEvent[] = [];
		let readAfterSetTask = false;
		const onPhaseCommit: PhaseSaveHook = async (event, tx: Tx) => {
			events.push(event);
			try {
				await tx.task(event.taskId);
			} catch (error) {
				readAfterSetTask = error instanceof ReadAfterWrite;
			}
		};
		setup.registry.install(defineExtension({ name: "save-hook", onPhaseCommit }));

		const storage = await openNodeSqliteStorage(":memory:");
		const { harness, root } = await openChat(storage, setup);
		harness.resume();
		await root.submit({ type: "input", content: "hi" }, context);
		await busy.reached;

		await waitFor(() => events.length > 0);

		expect(events).toEqual([
			{
				conversationId: root.id,
				taskId: expect.any(Number),
				taskKind: "pi.generation",
				fromPhase: "prepare",
				toPhase: "request",
				checkpoint: expect.objectContaining({
					phase: "request",
					attempt: 1,
					model: { provider: "faux", modelId: "faux-1" },
					cutoff: expect.any(Number),
				}),
			},
		]);
		expect(readAfterSetTask).toBe(true);

		const taskId = events[0]!.taskId;
		await harness.abortTask(taskId, context);
		await harness.close(context);
	});
});
