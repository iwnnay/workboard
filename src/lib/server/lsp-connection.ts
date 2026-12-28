import type { Readable, Writable } from 'node:stream';

export type LspError = { code: number; message: string; data?: unknown };

export type LspMessage = {
	jsonrpc: '2.0';
	id?: number | string | null;
	method?: string;
	params?: unknown;
	result?: unknown;
	error?: LspError;
};

export type LspHandlers = {
	onRequest?: (method: string, params: unknown) => unknown;
	onNotification?: (method: string, params: unknown) => void;
	onProtocolError?: (problem: Error) => void;
	onClose?: (reason: string) => void;
};

type PendingCall = {
	method: string;
	resolve: (result: unknown) => void;
	reject: (problem: Error) => void;
	timer: ReturnType<typeof setTimeout>;
};

const headerSeparator = Buffer.from('\r\n\r\n', 'ascii');
const methodNotFound = -32601;
const internalError = -32603;

const messageOf = (caught: unknown): string =>
	caught instanceof Error ? caught.message : String(caught);

export const encodeLspMessage = (message: LspMessage): Buffer => {
	const body = Buffer.from(JSON.stringify(message), 'utf8');
	return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]);
};

export class LspMessageReader {
	private buffer = Buffer.alloc(0);

	constructor(
		private readonly onMessage: (message: LspMessage) => void,
		private readonly onProblem: (problem: Error) => void
	) {}

	push(chunk: Buffer): void {
		this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
		for (const message of this.drain()) {
			this.onMessage(message);
		}
	}

	private drain(): LspMessage[] {
		const messages: LspMessage[] = [];
		for (;;) {
			const headerEnd = this.buffer.indexOf(headerSeparator);
			if (headerEnd === -1) {
				return messages;
			}
			const header = this.buffer.subarray(0, headerEnd).toString('ascii');
			const bodyStart = headerEnd + headerSeparator.length;
			const length = /content-length:\s*(\d+)/i.exec(header);
			if (!length) {
				this.onProblem(
					new Error(`reading a language server message: header has no Content-Length: ${header}`)
				);
				this.buffer = this.buffer.subarray(bodyStart);
				continue;
			}
			const bodyEnd = bodyStart + Number(length[1]);
			if (this.buffer.length < bodyEnd) {
				return messages;
			}
			const body = this.buffer.subarray(bodyStart, bodyEnd).toString('utf8');
			this.buffer = this.buffer.subarray(bodyEnd);
			try {
				messages.push(JSON.parse(body) as LspMessage);
			} catch (caught) {
				this.onProblem(
					new Error(`reading a language server message: body is not JSON: ${messageOf(caught)}`)
				);
			}
		}
	}
}

export class LspConnection {
	private nextId = 1;
	private pending = new Map<number, PendingCall>();
	private closeReason: string | null = null;

	constructor(
		private readonly input: Readable,
		private readonly output: Writable,
		private readonly serverName: string,
		private readonly handlers: LspHandlers = {}
	) {
		const reader = new LspMessageReader(
			(message) => this.dispatch(message),
			(problem) => this.handlers.onProtocolError?.(problem)
		);
		input.on('data', (chunk: Buffer) => reader.push(chunk));
		input.on('end', () => this.close(`${serverName} closed its output`));
		input.on('error', (problem) => this.close(`${serverName} output failed: ${problem.message}`));
		output.on('error', (problem) => this.close(`${serverName} input failed: ${problem.message}`));
	}

	get closed(): string | null {
		return this.closeReason;
	}

	request<Result>(method: string, params: unknown, timeoutMilliseconds: number): Promise<Result> {
		if (this.closeReason !== null) {
			return Promise.reject(
				new Error(`sending ${method} to ${this.serverName}: ${this.closeReason}`)
			);
		}
		const id = this.nextId++;
		return new Promise<Result>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(
					new Error(
						`waiting for ${this.serverName} to answer ${method}: no reply after ${timeoutMilliseconds} ms`
					)
				);
			}, timeoutMilliseconds);
			this.pending.set(id, {
				method,
				resolve: (result) => resolve(result as Result),
				reject,
				timer
			});
			this.write({ jsonrpc: '2.0', id, method, params });
		});
	}

	notify(method: string, params: unknown): void {
		if (this.closeReason === null) {
			this.write({ jsonrpc: '2.0', method, params });
		}
	}

	close(reason: string): void {
		if (this.closeReason !== null) {
			return;
		}
		this.closeReason = reason;
		for (const [id, call] of this.pending) {
			clearTimeout(call.timer);
			call.reject(new Error(`waiting for ${this.serverName} to answer ${call.method}: ${reason}`));
			this.pending.delete(id);
		}
		this.handlers.onClose?.(reason);
	}

	private write(message: LspMessage): void {
		try {
			this.output.write(encodeLspMessage(message));
		} catch (caught) {
			this.close(`${this.serverName} input failed: ${messageOf(caught)}`);
		}
	}

	private dispatch(message: LspMessage): void {
		const hasId = message.id !== undefined && message.id !== null;
		if (message.method && hasId) {
			this.answerServerRequest(message.id as number | string, message.method, message.params);
			return;
		}
		if (message.method) {
			this.handlers.onNotification?.(message.method, message.params);
			return;
		}
		if (typeof message.id === 'number') {
			this.settle(message.id, message);
		}
	}

	private answerServerRequest(id: number | string, method: string, params: unknown): void {
		if (!this.handlers.onRequest) {
			this.write({
				jsonrpc: '2.0',
				id,
				error: { code: methodNotFound, message: `${method} is not handled by this client` }
			});
			return;
		}
		try {
			this.write({ jsonrpc: '2.0', id, result: this.handlers.onRequest(method, params) ?? null });
		} catch (caught) {
			this.write({
				jsonrpc: '2.0',
				id,
				error: { code: internalError, message: messageOf(caught) }
			});
		}
	}

	private settle(id: number, message: LspMessage): void {
		const call = this.pending.get(id);
		if (!call) {
			return;
		}
		clearTimeout(call.timer);
		this.pending.delete(id);
		if (message.error) {
			call.reject(
				new Error(
					`${this.serverName} rejected ${call.method}: ${message.error.message} (code ${message.error.code})`
				)
			);
			return;
		}
		call.resolve(message.result);
	}
}
