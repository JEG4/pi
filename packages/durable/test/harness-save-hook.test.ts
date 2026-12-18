import { defineDoc, defineExtension, type PhaseCheckpointEvent, type PhaseSaveHook } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vitest";
import { openNodeSqliteStorage } from "../src/storage/sqlite/node.ts";
import { chatSetup, openChat, unanswered, waitFor } from "./chat-support.ts";
import { context } from "./session-support.ts";

const SaveHookMarker = defineDoc<{ marker: string }>({
	checkpointWhen: () => false,
	kind: "test.save-hook.marker",
	version: 1,
	scope: "session",
	initial: () => ({ marker: "" }),
});

describe("onPhaseCommit save hook", () => {
	it("fires on prepare to request for pi.generation with the open tx", async () => {
		const setup = chatSetup();
		const busy = unanswered();
		setup.faux.setResponses([busy.step]);

		const events: PhaseCheckpointEvent[] = [];
		const onPhaseCommit: PhaseSaveHook = async (event, tx) => {
			events.push(event);
			(await tx.doc(SaveHookMarker)).marker = `${event.fromPhase}->${event.toPhase}`;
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
				checkpoint: expect.objectContaining({ phase: "request", attempt: 1 }),
			},
		]);
		expect(events).toHaveLength(1);

		const persisted = await harness.commit(async (tx) => (await tx.doc(SaveHookMarker)).marker, context);
		expect(persisted).toBe("prepare->request");

		const taskId = events[0]!.taskId;
		await harness.abortTask(taskId, context);
		await harness.close(context);
	});
});
