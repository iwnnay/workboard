import { describe, expect, it } from 'vitest';
import { PassThrough } from 'node:stream';
import {
	LspConnection,
	LspMessageReader,
	encodeLspMessage,
	type LspMessage
} from '$lib/server/lsp-connection';

const readAll = (stream: PassThrough): LspMessage[] => {
	const messages: LspMessage[] = [];
	const reader = new LspMessageReader(
		(message) => messages.push(message),
		(problem) => {
			throw problem;
		}
	);
	let chunk: Buffer | null;
	while ((chunk = stream.read() as Buffer | null) !== null) {
		reader.push(chunk);
	}
	return messages;
};

const connect = (handlers: ConstructorParameters<typeof LspConnection>[3] = {}) => {
	const fromServer = new PassThrough();
	const toServer = new PassThrough();
	const connection = new LspConnection(fromServer, toServer, 'Fake server', handlers);
	return { connection, fromServer, toServer };
};

describe('LspMessageReader', () => {
	it('reassembles a message split across chunks, including multi-byte text', () => {
		const messages: LspMessage[] = [];
		const reader = new LspMessageReader(
			(message) => messages.push(message),
			() => {}
		);
		const encoded = encodeLspMessage({
			jsonrpc: '2.0',
			method: 'note',
			params: { text: 'café ☕' }
		});
		for (let index = 0; index < encoded.length; index += 7) {
			reader.push(encoded.subarray(index, index + 7));
		}
		expect(messages).toEqual([{ jsonrpc: '2.0', method: 'note', params: { text: 'café ☕' } }]);
	});

	it('reads several messages from one chunk', () => {
		const messages: LspMessage[] = [];
		const reader = new LspMessageReader(
			(message) => messages.push(message),
			() => {}
		);
		reader.push(
			Buffer.concat([
				encodeLspMessage({ jsonrpc: '2.0', id: 1, result: 'one' }),
				encodeLspMessage({ jsonrpc: '2.0', id: 2, result: 'two' })
			])
		);
		expect(messages.map((message) => message.result)).toEqual(['one', 'two']);
	});

	it('reports a body that is not JSON and keeps reading', () => {
		const messages: LspMessage[] = [];
		const problems: Error[] = [];
		const reader = new LspMessageReader(
			(message) => messages.push(message),
			(problem) => problems.push(problem)
		);
		reader.push(
			Buffer.concat([
				Buffer.from('Content-Length: 3\r\n\r\n{{{', 'ascii'),
				encodeLspMessage({ jsonrpc: '2.0', id: 1, result: 'ok' })
			])
		);
		expect(problems[0].message).toMatch(/not JSON/);
		expect(messages).toHaveLength(1);
	});
});

describe('LspConnection', () => {
	it('matches responses to requests by id', async () => {
		const { connection, fromServer, toServer } = connect();
		const first = connection.request<string>('first', {}, 1000);
		const second = connection.request<string>('second', {}, 1000);
		const sent = readAll(toServer);
		fromServer.write(encodeLspMessage({ jsonrpc: '2.0', id: sent[1].id, result: 'B' }));
		fromServer.write(encodeLspMessage({ jsonrpc: '2.0', id: sent[0].id, result: 'A' }));
		await expect(first).resolves.toBe('A');
		await expect(second).resolves.toBe('B');
	});

	it('turns an error response into a rejection naming the method', async () => {
		const { connection, fromServer, toServer } = connect();
		const answer = connection.request('textDocument/hover', {}, 1000);
		const [sent] = readAll(toServer);
		fromServer.write(
			encodeLspMessage({ jsonrpc: '2.0', id: sent.id, error: { code: -32600, message: 'bad' } })
		);
		await expect(answer).rejects.toThrow(/Fake server rejected textDocument\/hover: bad/);
	});

	it('times out a request that is never answered', async () => {
		const { connection } = connect();
		await expect(connection.request('slow', {}, 20)).rejects.toThrow(/no reply after 20 ms/);
	});

	it('answers requests from the server with the handler result', async () => {
		const { fromServer, toServer } = connect({
			onRequest: (method) => (method === 'workspace/configuration' ? [{ value: 1 }] : null)
		});
		fromServer.write(
			encodeLspMessage({ jsonrpc: '2.0', id: 'abc', method: 'workspace/configuration' })
		);
		await new Promise((resolve) => setImmediate(resolve));
		expect(readAll(toServer)).toEqual([{ jsonrpc: '2.0', id: 'abc', result: [{ value: 1 }] }]);
	});

	it('answers with an error when the handler throws', async () => {
		const { fromServer, toServer } = connect({
			onRequest: () => {
				throw new Error('nope');
			}
		});
		fromServer.write(encodeLspMessage({ jsonrpc: '2.0', id: 9, method: 'weird/request' }));
		await new Promise((resolve) => setImmediate(resolve));
		expect(readAll(toServer)[0].error?.message).toBe('nope');
	});

	it('rejects pending and later requests once the server output ends', async () => {
		const { connection, fromServer } = connect();
		const pending = connection.request('waiting', {}, 1000);
		fromServer.end();
		await expect(pending).rejects.toThrow(/Fake server closed its output/);
		await expect(connection.request('later', {}, 1000)).rejects.toThrow(/closed its output/);
	});
});
