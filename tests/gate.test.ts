import { describe, expect, it } from "vitest";
import {
	ProviderBusyError,
	ProviderGate,
	ProviderQueueTimeoutError,
	ProviderTimeoutError,
} from "../toolshed/gate.js";

describe("ProviderGate", () => {
	it("serializes work when concurrency is 1", async () => {
		const gate = new ProviderGate({ maxConcurrent: 1 });
		const order: number[] = [];
		const first = gate.run(async () => {
			await sleep(20);
			order.push(1);
		});
		const second = gate.run(async () => {
			order.push(2);
		});
		await Promise.all([first, second]);
		expect(order).toEqual([1, 2]);
	});

	it("runs up to maxConcurrent calls at once", async () => {
		const gate = new ProviderGate({ maxConcurrent: 3 });
		let inFlight = 0;
		let peak = 0;
		await Promise.all(
			Array.from({ length: 6 }, () =>
				gate.run(async () => {
					inFlight++;
					peak = Math.max(peak, inFlight);
					await sleep(10);
					inFlight--;
				}),
			),
		);
		expect(peak).toBe(3);
	});

	it("rejects calls when the queue is full", async () => {
		const gate = new ProviderGate({ maxConcurrent: 1, maxPending: 1 });
		const first = gate.run(async () => {
			await sleep(20);
		});
		await expect(gate.run(async () => 2)).rejects.toBeInstanceOf(
			ProviderBusyError,
		);
		await first;
	});

	it("aborts a dispatched call at its execution deadline", async () => {
		const gate = new ProviderGate();
		await expect(
			gate.run(
				(signal) =>
					new Promise((_resolve, reject) => {
						signal.addEventListener(
							"abort",
							() => reject(new Error("aborted")),
							{ once: true },
						);
					}),
				{ timeoutMs: 5 },
			),
		).rejects.toBeInstanceOf(ProviderTimeoutError);
	});

	it("does not spend the execution budget while queued", async () => {
		const gate = new ProviderGate({ maxConcurrent: 1 });
		const blocking = gate.run(async () => {
			await sleep(40);
		});
		// Waits ~40ms for a slot, then needs only a moment to run. A single
		// combined deadline would have expired before this was ever dispatched.
		await expect(
			gate.run(async () => "ran", { timeoutMs: 20, queueTimeoutMs: 500 }),
		).resolves.toBe("ran");
		await blocking;
	});

	it("gives up un-dispatched when the queue deadline passes", async () => {
		const gate = new ProviderGate({ maxConcurrent: 1 });
		const blocking = gate.run(async () => {
			await sleep(40);
		});
		let dispatched = false;
		await expect(
			gate.run(
				async () => {
					dispatched = true;
				},
				{ queueTimeoutMs: 5 },
			),
		).rejects.toBeInstanceOf(ProviderQueueTimeoutError);
		expect(dispatched).toBe(false);
		await blocking;
	});

	it("removes cancelled work before it executes", async () => {
		const gate = new ProviderGate({ maxConcurrent: 1 });
		const first = gate.run(async () => {
			await sleep(20);
		});
		const controller = new AbortController();
		const queued = gate.run(async () => "should not run", {
			signal: controller.signal,
		});
		controller.abort();

		await expect(queued).rejects.toMatchObject({ name: "AbortError" });
		await first;
	});

	it("confines an abandoned call to its own slot", async () => {
		const gate = new ProviderGate({ maxConcurrent: 2 });
		let release!: () => void;
		// Ignores its abort signal, so the slot stays occupied after the timeout.
		const stuck = gate.run(
			() =>
				new Promise<void>((resolve) => {
					release = resolve;
				}),
			{ timeoutMs: 5 },
		);
		await expect(stuck).rejects.toBeInstanceOf(ProviderTimeoutError);

		// The other slot keeps serving, where the old gate rejected everything.
		await expect(gate.run(async () => "ok")).resolves.toBe("ok");
		await expect(gate.run(async () => "still ok")).resolves.toBe("still ok");

		release();
		await sleep(0);
		await expect(gate.run(async () => "recovered")).resolves.toBe("recovered");
	});
});

function sleep(ms: number) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
