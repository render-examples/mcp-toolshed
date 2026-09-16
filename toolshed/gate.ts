const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_QUEUE_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_PENDING = 100;
const DEFAULT_MAX_CONCURRENT = 1;

export class ProviderBusyError extends Error {
	constructor(maxPending: number) {
		super(`provider queue is full (${maxPending} pending calls)`);
		this.name = "ProviderBusyError";
	}
}

/** The call waited too long for a slot and was never dispatched. */
export class ProviderQueueTimeoutError extends Error {
	constructor(queueTimeoutMs: number) {
		super(`provider call waited ${queueTimeoutMs}ms for a slot`);
		this.name = "ProviderQueueTimeoutError";
	}
}

/** The call was dispatched and did not finish in time. It may still land upstream. */
export class ProviderTimeoutError extends Error {
	constructor(timeoutMs: number) {
		super(`provider call timed out after ${timeoutMs}ms`);
		this.name = "ProviderTimeoutError";
	}
}

export interface GateOptions {
	/**
	 * Slots that may execute at once. One is correct for stdio, where a single
	 * child process owns stdin and stdout. Remote providers are independent
	 * HTTP requests and should be higher.
	 */
	maxConcurrent?: number;
	maxPending?: number;
}

export interface RunOptions {
	/** Execution budget, measured from dispatch rather than admission. */
	timeoutMs?: number;
	/** How long a call may wait for a slot before giving up un-dispatched. */
	queueTimeoutMs?: number;
	signal?: AbortSignal;
}

/**
 * Bounded concurrency per provider.
 *
 * Two deadlines rather than one: queue waiting and execution are separate
 * budgets, so a call cannot exhaust its execution time before it is dispatched
 * and then be reported as a timeout that might have landed upstream.
 *
 * A dispatched call that exceeds its deadline is abandoned, not cancelled — the
 * upstream work may still be running, and its slot stays occupied until the
 * underlying promise actually settles. That contains the damage to one slot
 * instead of taking the whole provider down for every other caller.
 */
export class ProviderGate {
	private readonly queue: GateTask[] = [];
	private readonly maxConcurrent: number;
	private readonly maxPending: number;
	private pending = 0;
	private active = 0;

	constructor(options: GateOptions = {}) {
		this.maxConcurrent = Math.max(1, options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT);
		this.maxPending = Math.max(1, options.maxPending ?? DEFAULT_MAX_PENDING);
	}

	run<T>(
		fn: (signal: AbortSignal) => Promise<T>,
		options: RunOptions = {},
	): Promise<T> {
		const { signal } = options;
		if (signal?.aborted) {
			return Promise.reject(abortError());
		}
		if (this.pending >= this.maxPending) {
			return Promise.reject(new ProviderBusyError(this.maxPending));
		}

		this.pending++;
		let task!: GateTask;
		const run = new Promise<T>((resolve, reject) => {
			task = {
				fn,
				timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
				queueTimeoutMs: options.queueTimeoutMs ?? DEFAULT_QUEUE_TIMEOUT_MS,
				resolve: (value) => resolve(value as T),
				reject,
				controller: new AbortController(),
				state: "queued",
				settled: false,
			};
		});

		task.queueTimer = setTimeout(
			() => this.abandon(task, new ProviderQueueTimeoutError(task.queueTimeoutMs)),
			task.queueTimeoutMs,
		);
		if (signal) {
			task.externalSignal = signal;
			task.onExternalAbort = () => this.abandon(task, abortError());
			signal.addEventListener("abort", task.onExternalAbort, { once: true });
		}

		this.queue.push(task);
		this.drain();
		return run;
	}

	private drain(): void {
		while (this.active < this.maxConcurrent) {
			const task = this.queue.shift();
			if (!task) {
				return;
			}
			this.active++;
			void this.execute(task);
		}
	}

	private async execute(task: GateTask): Promise<void> {
		task.state = "active";
		clearTimeout(task.queueTimer);
		task.queueTimer = undefined;
		task.execTimer = setTimeout(
			() => this.abandon(task, new ProviderTimeoutError(task.timeoutMs)),
			task.timeoutMs,
		);

		try {
			const value = await task.fn(task.controller.signal);
			this.settle(task, () => task.resolve(value));
		} catch (error) {
			this.settle(task, () => task.reject(error));
		} finally {
			// The slot is released here, not when the caller's promise settled, so
			// work that ignored its abort signal cannot be double-counted.
			this.cleanup(task);
			task.state = "done";
			this.active--;
			this.pending--;
			this.drain();
		}
	}

	/** Settle the caller's promise without disturbing slot accounting. */
	private settle(task: GateTask, apply: () => void): void {
		if (task.settled) {
			return;
		}
		task.settled = true;
		apply();
	}

	private abandon(task: GateTask, error: Error): void {
		if (task.state === "done" || task.settled) {
			return;
		}
		this.settle(task, () => task.reject(error));
		task.controller.abort();

		if (task.state === "queued") {
			const index = this.queue.indexOf(task);
			if (index >= 0) {
				this.queue.splice(index, 1);
			}
			this.cleanup(task);
			task.state = "done";
			this.pending--;
			this.drain();
		}
		// An active task keeps its slot until `execute` finishes, because the
		// upstream call may still be in flight and we cannot truly cancel it.
	}

	private cleanup(task: GateTask): void {
		clearTimeout(task.queueTimer);
		clearTimeout(task.execTimer);
		if (task.externalSignal && task.onExternalAbort) {
			task.externalSignal.removeEventListener("abort", task.onExternalAbort);
		}
	}
}

interface GateTask {
	fn: (signal: AbortSignal) => Promise<unknown>;
	timeoutMs: number;
	queueTimeoutMs: number;
	resolve: (value: unknown) => void;
	reject: (reason?: unknown) => void;
	controller: AbortController;
	state: "queued" | "active" | "done";
	settled: boolean;
	queueTimer?: ReturnType<typeof setTimeout>;
	execTimer?: ReturnType<typeof setTimeout>;
	externalSignal?: AbortSignal;
	onExternalAbort?: () => void;
}

function abortError(): DOMException {
	return new DOMException("The operation was aborted", "AbortError");
}
