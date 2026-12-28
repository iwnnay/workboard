import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LspConnection } from './lsp-connection';
import { pathKey, type LspPosition, type PythonLanguageSource } from './python-queries';
import { isInsideRoot } from './typescript-service';

export type PythonLauncher = (workspaceRoot: string) => ChildProcessWithoutNullStreams;

type Overlay = { key: string; uri: string; text: string; version: number };

type RegistryOptions = {
	capacity?: number;
	idleMilliseconds?: number;
	launcher?: PythonLauncher;
	initializeTimeoutMilliseconds?: number;
	requestTimeoutMilliseconds?: number;
};

type GlobalWithRegistry = typeof globalThis & {
	workboardPythonServices?: PythonServiceRegistry;
};

const serverName = 'Pyright';
const defaultCapacity = 2;
const defaultIdleMilliseconds = 10 * 60 * 1000;
const defaultInitializeTimeoutMilliseconds = 60 * 1000;
const defaultRequestTimeoutMilliseconds = 30 * 1000;
const shutdownTimeoutMilliseconds = 2000;
const killDelayMilliseconds = 1000;
const stderrTailLimit = 2000;
const workspaceMarkers = ['pyrightconfig.json', 'pyproject.toml', 'setup.py', 'setup.cfg'];
const virtualEnvironmentFolders = ['.venv', 'venv', 'env'];

export const pythonExtensions = new Set(['.py', '.pyi']);

const messageOf = (caught: unknown): string =>
	caught instanceof Error ? caught.message : String(caught);

const uriOf = (file: string): string => pathToFileURL(file).href;

const ignore = (): void => {};

export const findPythonWorkspace = (root: string, absoluteFile: string): string => {
	const projectRoot = resolve(root);
	let directory = dirname(resolve(absoluteFile));
	while (isInsideRoot(projectRoot, directory)) {
		if (workspaceMarkers.some((marker) => existsSync(join(directory, marker)))) {
			return directory;
		}
		directory = dirname(directory);
	}
	return projectRoot;
};

const interpreterIn = (directory: string): string | null => {
	const relativePath =
		process.platform === 'win32' ? join('Scripts', 'python.exe') : join('bin', 'python');
	for (const folder of virtualEnvironmentFolders) {
		const candidate = join(directory, folder, relativePath);
		if (existsSync(candidate)) {
			return candidate;
		}
	}
	return null;
};

export const findPythonInterpreter = (workspaceRoot: string, projectRoot: string): string | null =>
	interpreterIn(workspaceRoot) ?? interpreterIn(resolve(projectRoot));

const langserverPath = (): string => {
	try {
		return createRequire(import.meta.url).resolve('pyright/langserver.index.js');
	} catch (caught) {
		throw new Error(
			`finding the pyright package for Python code intelligence: ${messageOf(caught)}; run "yarn install"`,
			{ cause: caught }
		);
	}
};

const launchPyright: PythonLauncher = (workspaceRoot) =>
	spawn(process.execPath, [langserverPath(), '--stdio'], {
		cwd: workspaceRoot,
		windowsHide: true,
		env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
	});

export class PythonProject implements PythonLanguageSource {
	private readonly child: ChildProcessWithoutNullStreams;
	private readonly connection: LspConnection;
	private readonly ready: Promise<void>;
	private overlay: Overlay | null = null;
	private stderrTail = '';
	private endReason: string | null = null;
	private idleTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(
		readonly workspaceRoot: string,
		private readonly interpreter: string | null,
		launcher: PythonLauncher,
		initializeTimeoutMilliseconds: number,
		private readonly requestTimeoutMilliseconds: number
	) {
		this.child = launcher(workspaceRoot);
		this.connection = new LspConnection(this.child.stdout, this.child.stdin, serverName, {
			onRequest: (method, params) => this.answerServer(method, params)
		});
		this.child.stderr.on('data', (chunk: Buffer) => {
			this.stderrTail = (this.stderrTail + chunk.toString('utf8')).slice(-stderrTailLimit);
		});
		this.child.on('error', (problem) =>
			this.end(`starting ${serverName} failed: ${problem.message}`)
		);
		this.child.on('exit', (code, signal) =>
			this.end(`${serverName} exited (${signal ? `signal ${signal}` : `code ${code}`})`)
		);
		this.ready = this.initialize(initializeTimeoutMilliseconds);
		this.ready.catch(ignore);
	}

	get alive(): boolean {
		return this.endReason === null;
	}

	async definition(file: string, content: string, position: LspPosition): Promise<unknown> {
		return this.ask('textDocument/definition', file, content, { position });
	}

	async references(file: string, content: string, position: LspPosition): Promise<unknown> {
		return this.ask('textDocument/references', file, content, {
			position,
			context: { includeDeclaration: false }
		});
	}

	async hover(file: string, content: string, position: LspPosition): Promise<unknown> {
		return this.ask('textDocument/hover', file, content, { position });
	}

	textOf(file: string): string | null {
		return this.overlay?.key === pathKey(file) ? this.overlay.text : null;
	}

	scheduleIdleDisposal(idleMilliseconds: number, onIdle: () => void): void {
		if (this.idleTimer !== null) {
			clearTimeout(this.idleTimer);
		}
		this.idleTimer = setTimeout(onIdle, idleMilliseconds);
		this.idleTimer.unref?.();
	}

	dispose(): void {
		if (this.idleTimer !== null) {
			clearTimeout(this.idleTimer);
			this.idleTimer = null;
		}
		const wasAlive = this.alive;
		this.endReason ??= `${serverName} was shut down`;
		if (!wasAlive) {
			this.child.kill();
			return;
		}
		this.connection
			.request('shutdown', null, shutdownTimeoutMilliseconds)
			.catch(ignore)
			.finally(() => {
				this.connection.notify('exit', null);
				setTimeout(() => this.child.kill(), killDelayMilliseconds).unref?.();
			});
	}

	killNow(): void {
		this.endReason ??= `${serverName} was shut down`;
		this.child.kill();
	}

	private async ask(
		method: string,
		file: string,
		content: string,
		params: Record<string, unknown>
	): Promise<unknown> {
		await this.ready;
		this.requireAlive(method);
		const uri = this.sync(file, content);
		return this.connection.request(
			method,
			{ textDocument: { uri }, ...params },
			this.requestTimeoutMilliseconds
		);
	}

	private requireAlive(method: string): void {
		if (this.endReason !== null) {
			throw new Error(`sending ${method} to ${serverName}: ${this.describeEnd()}`);
		}
	}

	private describeEnd(): string {
		const stderr = this.stderrTail.trim();
		return stderr ? `${this.endReason}; its last output was:\n${stderr}` : `${this.endReason}`;
	}

	private end(reason: string): void {
		this.endReason ??= reason;
		this.connection.close(this.describeEnd());
	}

	private async initialize(timeoutMilliseconds: number): Promise<void> {
		const workspaceUri = uriOf(this.workspaceRoot);
		try {
			await this.connection.request(
				'initialize',
				{
					processId: process.pid,
					clientInfo: { name: 'workboard' },
					rootUri: workspaceUri,
					rootPath: this.workspaceRoot,
					workspaceFolders: [{ uri: workspaceUri, name: basename(this.workspaceRoot) }],
					capabilities: {
						general: { positionEncodings: ['utf-16'] },
						workspace: { configuration: true, workspaceFolders: true },
						textDocument: {
							synchronization: { dynamicRegistration: false },
							definition: { linkSupport: true },
							references: {},
							hover: { contentFormat: ['markdown', 'plaintext'] }
						}
					}
				},
				timeoutMilliseconds
			);
		} catch (caught) {
			const message = `starting ${serverName} for "${this.workspaceRoot}": ${messageOf(caught)}`;
			this.end(message);
			this.child.kill();
			throw new Error(message, { cause: caught });
		}
		this.connection.notify('initialized', {});
	}

	private answerServer(method: string, params: unknown): unknown {
		if (method === 'workspace/configuration') {
			const items = (params as { items?: { section?: string }[] } | null)?.items ?? [];
			return items.map((item) => this.settingFor(item.section));
		}
		if (method === 'workspace/workspaceFolders') {
			return [{ uri: uriOf(this.workspaceRoot), name: basename(this.workspaceRoot) }];
		}
		if (
			method === 'client/registerCapability' ||
			method === 'client/unregisterCapability' ||
			method === 'window/workDoneProgress/create' ||
			method === 'window/showMessageRequest'
		) {
			return null;
		}
		throw new Error(`${method} is not handled by this client`);
	}

	private settingFor(section: string | undefined): unknown {
		if (section === 'python') {
			return this.interpreter ? { pythonPath: this.interpreter } : {};
		}
		if (section === 'python.analysis') {
			return {
				autoSearchPaths: true,
				useLibraryCodeForTypes: true,
				diagnosticMode: 'openFilesOnly'
			};
		}
		return {};
	}

	private sync(file: string, content: string): string {
		const key = pathKey(file);
		const current = this.overlay;
		if (current?.key === key) {
			if (current.text !== content) {
				current.text = content;
				current.version++;
				this.connection.notify('textDocument/didChange', {
					textDocument: { uri: current.uri, version: current.version },
					contentChanges: [{ text: content }]
				});
			}
			return current.uri;
		}
		if (current) {
			this.connection.notify('textDocument/didClose', { textDocument: { uri: current.uri } });
		}
		const uri = uriOf(file);
		this.overlay = { key, uri, text: content, version: 1 };
		this.connection.notify('textDocument/didOpen', {
			textDocument: { uri, languageId: 'python', version: 1, text: content }
		});
		return uri;
	}
}

export class PythonServiceRegistry {
	private projects = new Map<string, PythonProject>();
	private readonly capacity: number;
	private readonly idleMilliseconds: number;
	private readonly launcher: PythonLauncher;
	private readonly initializeTimeoutMilliseconds: number;
	private readonly requestTimeoutMilliseconds: number;

	constructor(options: RegistryOptions = {}) {
		this.capacity = options.capacity ?? defaultCapacity;
		this.idleMilliseconds = options.idleMilliseconds ?? defaultIdleMilliseconds;
		this.launcher = options.launcher ?? launchPyright;
		this.initializeTimeoutMilliseconds =
			options.initializeTimeoutMilliseconds ?? defaultInitializeTimeoutMilliseconds;
		this.requestTimeoutMilliseconds =
			options.requestTimeoutMilliseconds ?? defaultRequestTimeoutMilliseconds;
	}

	projectFor(root: string, absoluteFile: string): PythonProject {
		const workspaceRoot = findPythonWorkspace(root, absoluteFile);
		const key = pathKey(workspaceRoot);
		const existing = this.projects.get(key);
		if (existing && !existing.alive) {
			this.dispose(key);
		}
		const project =
			existing?.alive === true
				? existing
				: new PythonProject(
						workspaceRoot,
						findPythonInterpreter(workspaceRoot, root),
						this.launcher,
						this.initializeTimeoutMilliseconds,
						this.requestTimeoutMilliseconds
					);
		this.projects.delete(key);
		this.projects.set(key, project);
		project.scheduleIdleDisposal(this.idleMilliseconds, () => this.dispose(key));
		this.evictBeyondCapacity();
		return project;
	}

	loadedWorkspaces(): string[] {
		return [...this.projects.values()].map((project) => project.workspaceRoot);
	}

	disposeAll(): void {
		for (const key of [...this.projects.keys()]) {
			this.dispose(key);
		}
	}

	killAll(): void {
		for (const project of this.projects.values()) {
			project.killNow();
		}
		this.projects.clear();
	}

	private dispose(key: string): void {
		this.projects.get(key)?.dispose();
		this.projects.delete(key);
	}

	private evictBeyondCapacity(): void {
		while (this.projects.size > this.capacity) {
			const oldest = this.projects.keys().next().value;
			if (oldest === undefined) {
				return;
			}
			this.dispose(oldest);
		}
	}
}

const globalStore = globalThis as GlobalWithRegistry;

const createSharedRegistry = (): PythonServiceRegistry => {
	const registry = new PythonServiceRegistry();
	process.once('exit', () => registry.killAll());
	return registry;
};

export const pythonServices = (globalStore.workboardPythonServices ??= createSharedRegistry());
