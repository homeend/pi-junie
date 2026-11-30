#!/usr/bin/env node
// Package facts: what each package in packages/ registers, saves, reads and exports, taken from its source.
// Written for the models that work on this repository, so that they do not guess or grep for it.
//
//   node scripts/dev-tools/package-facts.mjs           write .ai/facts/ (npm run facts)
//   node scripts/dev-tools/package-facts.mjs --check   fail when .ai/facts/ differs from the source (npm run facts:check)
//   node scripts/dev-tools/package-facts.mjs --diff <commit>   what changed in the surface since that commit
//                                                       (npm run facts:diff -- <commit>); writes nothing
//
// Only facts that the code states: no prose, no line numbers, no counts that change with every edit.
// Something the script cannot resolve to a name is listed under "Not resolved", never left out silently.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = join(ROOT, ".ai/facts");
const CHECK = process.argv.includes("--check");
const DIFF_BASE = process.argv.includes("--diff") ? process.argv[process.argv.indexOf("--diff") + 1] : undefined;
if (process.argv.includes("--diff") && !DIFF_BASE) { console.error("usage: package-facts.mjs --diff <commit>"); process.exit(2); }
const SOURCE_DIRS = ["src", "extensions"]; // where a package keeps code that ships; tests and scripts are not surface
const posix = (path) => path.split("\\").join("/");
const rel = (path) => posix(relative(ROOT, path));
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const uniqueSorted = (list) => [...new Set(list)].sort(byText);

function walk(dir, out = []) {
	for (const name of readdirSync(dir).sort(byText)) {
		if (name === "node_modules") continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) walk(path, out);
		else if (/\.(ts|tsx|mts)$/.test(name) && !/\.d\.ts$/.test(name) && !/\.test\.ts$/.test(name)) out.push(path);
	}
	return out;
}

const packageDirs = readdirSync(join(ROOT, "packages")).sort(byText)
	.map((name) => join(ROOT, "packages", name))
	.filter((dir) => existsSync(join(dir, "package.json")));
const manifests = new Map(packageDirs.map((dir) => [dir, JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))]));
const workspaceNames = new Set([...manifests.values()].map((m) => m.name));
const filesOf = new Map(packageDirs.map((dir) => [dir, SOURCE_DIRS.flatMap((sub) => (existsSync(join(dir, sub)) ? walk(join(dir, sub)) : []))]));

const baseConfig = ts.readConfigFile(join(ROOT, "tsconfig.base.json"), ts.sys.readFile);
const options = ts.parseJsonConfigFileContent(baseConfig.config ?? {}, ts.sys, ROOT).options;
const program = ts.createProgram([...filesOf.values()].flat(), { ...options, noEmit: true, skipLibCheck: true });
const checker = program.getTypeChecker();

// ---------------------------------------------------------------- reading values out of the syntax tree

/** The string a node stands for, when the code fixes it: a literal, or a constant the checker can follow. */
function stringOf(node) {
	if (!node) return undefined;
	if (ts.isStringLiteralLike(node)) return node.text;
	const type = checker.getTypeAtLocation(node);
	return type.isStringLiteral() ? type.value : undefined;
}

/** The object literal behind an expression: itself, the initializer of what it names, or the first object argument of a call. */
function objectOf(node, depth = 0) {
	if (!node || depth > 6) return undefined;
	if (ts.isObjectLiteralExpression(node)) return node;
	if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return objectOf(node.expression, depth + 1);
	if (ts.isCallExpression(node)) {
		for (const arg of node.arguments) { const found = objectOf(arg, depth + 1); if (found) return found; }
		// make({...}) had no object argument: look at what the called function returns
		let callee = checker.getSymbolAtLocation(node.expression);
		if (callee && callee.flags & ts.SymbolFlags.Alias) callee = checker.getAliasedSymbol(callee);
		for (const declaration of callee?.declarations ?? []) {
			const fn = ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration;
			if (!fn || !(ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn) || ts.isArrowFunction(fn) || ts.isMethodDeclaration(fn)) || !fn.body) continue;
			if (!ts.isBlock(fn.body)) { const found = objectOf(fn.body, depth + 1); if (found) return found; continue; }
			let found;
			const walkReturns = (inner) => {
				if (found || ts.isFunctionLike(inner)) return;
				if (ts.isReturnStatement(inner) && inner.expression) { found = objectOf(inner.expression, depth + 1); return; }
				ts.forEachChild(inner, walkReturns);
			};
			ts.forEachChild(fn.body, walkReturns);
			if (found) return found;
		}
		return undefined;
	}
	if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
		let symbol = checker.getSymbolAtLocation(node);
		if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
		for (const declaration of symbol?.declarations ?? []) {
			if (ts.isShorthandPropertyAssignment(declaration)) { // { createPlanTool } → the variable of that name
				const value = checker.getShorthandAssignmentValueSymbol(declaration);
				for (const inner of value?.declarations ?? []) { const found = objectOf(inner.initializer, depth + 1); if (found) return found; }
				continue;
			}
			const found = objectOf(declaration.initializer, depth + 1);
			if (found) return found;
		}
	}
	return undefined;
}

function property(object, name) {
	for (const member of object?.properties ?? []) {
		if (ts.isPropertyAssignment(member) && member.name.getText() === name) return member.initializer;
		if (ts.isShorthandPropertyAssignment(member) && member.name.getText() === name) return member.name;
	}
	return undefined;
}

/** A plain value for a literal expression: string, number, boolean, or arrays and objects of those. Otherwise undefined. */
function plain(node, depth = 0) {
	if (!node || depth > 4) return undefined;
	if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) return plain(node.expression, depth);
	if (ts.isStringLiteralLike(node)) return node.text;
	if (ts.isNumericLiteral(node)) return Number(node.text);
	if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
	if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
	if (ts.isArrayLiteralExpression(node)) {
		const items = node.elements.map((element) => plain(element, depth + 1));
		return items.every((item) => item !== undefined) ? items : undefined;
	}
	if (ts.isObjectLiteralExpression(node)) {
		const out = {};
		for (const member of node.properties) {
			if (!ts.isPropertyAssignment(member)) return undefined;
			const value = plain(member.initializer, depth + 1);
			if (value === undefined) return undefined;
			out[member.name.getText().replace(/^["']|["']$/g, "")] = value;
		}
		return out;
	}
	const text = stringOf(node);
	return text;
}

const firstLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const short = (text, max = 160) => { const flat = firstLine(text); return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat; };

/** What the comment at the top of a file says, up to its first sentence break. */
function aboutFile(source) {
	const text = source.getFullText();
	const ranges = ts.getLeadingCommentRanges(text, 0) ?? [];
	const lines = [];
	for (const range of ranges) {
		const body = text.slice(range.pos, range.end).replace(/^\/\*+|\*+\/$/g, "");
		for (const line of body.split("\n")) {
			const clean = line.replace(/^\s*(\/\/+|\*+)\s?/, "").trim();
			if (!clean) { if (lines.length) return short(lines.join(" "), 200); continue; }
			if (/^(eslint|@ts-|biome-)/.test(clean)) continue;
			lines.push(clean);
		}
		if (lines.length) break;
	}
	return short(lines.join(" "), 200);
}

// ---------------------------------------------------------------- one package

const PI_REGISTRATIONS = { registerCommand: "commands", registerTool: "tools", registerProvider: "providers", registerShortcut: "shortcuts", registerFlag: "flags", registerMessageRenderer: "messageRenderers" };
const WIRE_METHOD = /^(_[a-z][\w.-]*|[a-z][\w]*)\/[\w./-]+$/; // session/prompt, _jetbrains.ai/…, fs/read_text_file
const ENV_NAME = /^[A-Z][A-Z0-9_]{2,}$/;

/** True for `process.env` and for a name that stands for it: typed as the process environment, or called env. */
function isEnvironment(node) {
	if (!node) return false;
	const text = node.getText();
	if (text === "process.env") return true;
	if (ts.isIdentifier(node) && /^(env|environment)$/i.test(text)) return true;
	return /\bProcessEnv\b/.test(checker.typeToString(checker.getTypeAtLocation(node)));
}

function factsOf(dir) {
	const manifest = manifests.get(dir);
	const pi = { commands: [], tools: [], providers: [], shortcuts: [], flags: [], messageRenderers: [], events: [], entryTypes: [], entryTypesRead: [] };
	const offered = []; // commands the code offers to a client as data: { name, description, kind }
	const env = [];
	const wire = [];
	const constants = [];
	const unresolved = [];
	const files = [];

	for (const path of filesOf.get(dir)) {
		const source = program.getSourceFile(path);
		if (!source) continue;
		const file = rel(path);
		const inAcp = /\/src\/acp\//.test(file);

		const moduleSymbol = checker.getSymbolAtLocation(source);
		const exported = moduleSymbol ? checker.getExportsOfModule(moduleSymbol).map((symbol) => symbol.getName()).filter((name) => name !== "default") : [];
		const hasDefault = moduleSymbol ? checker.getExportsOfModule(moduleSymbol).some((symbol) => symbol.getName() === "default") : false;
		files.push({ path: posix(relative(dir, path)), about: aboutFile(source), exports: uniqueSorted(exported), ...(hasDefault ? { defaultExport: true } : {}) });

		const visit = (node) => {
			if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
				const method = node.expression.name.text;
				const receiver = node.expression.expression;
				const group = Object.hasOwn(PI_REGISTRATIONS, method) ? PI_REGISTRATIONS[method] : undefined;
				const [first, second] = node.arguments;
				if (group) {
					const object = objectOf(first) ?? objectOf(second);
					const keys = group === "providers" ? ["id", "providerId", "name"] : ["name", "id"];
					const name = stringOf(first) ?? keys.map((key) => stringOf(property(object, key))).find(Boolean);
					if (name) {
						const description = stringOf(property(objectOf(second) ?? object, "description"));
						pi[group].push({ name, ...(description ? { description: short(description) } : {}), file });
					} else {
						unresolved.push({ what: `${method}(${short(first?.getText() ?? "", 60)})`, file });
					}
				} else if ((method === "appendEntry" || method === "appendCustomEntry") && first) {
					const name = stringOf(first);
					if (name) pi.entryTypes.push({ name, file }); else unresolved.push({ what: `${method}(${short(first.getText(), 60)})`, file });
				} else if (method === "on" && first) {
					const receiverType = checker.typeToString(checker.getTypeAtLocation(receiver));
					if (/ExtensionAPI/.test(receiverType) || (ts.isIdentifier(receiver) && receiver.text === "pi")) {
						const name = stringOf(first);
						if (name) pi.events.push({ name, file }); else unresolved.push({ what: `pi.on(${short(first.getText(), 60)})`, file });
					}
				}
			}

			// process.env.NAME, process.env["NAME"], env.NAME: a read of the environment, also through a parameter
			// that stands for it. A read whose name is computed (env[setting.env]) is listed as not resolved.
			if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
				const owner = node.expression;
				if (isEnvironment(owner)) {
					const name = ts.isPropertyAccessExpression(node) ? node.name.text : stringOf(node.argumentExpression);
					if (name && ENV_NAME.test(name)) env.push({ name, file });
					else if (ts.isElementAccessExpression(node) && !name) unresolved.push({ what: `environment read ${short(node.getText(), 60)}`, file });
				}
			}
			// value(env, "JUNIE_API_KEY"): a helper that is handed the environment and a variable name
			if (ts.isCallExpression(node) && node.arguments.some(isEnvironment)) {
				for (const arg of node.arguments) if (ts.isStringLiteralLike(arg) && ENV_NAME.test(arg.text)) env.push({ name: arg.text, file });
			}
			// { env: "MAX_STEPS" }: a table row that names the variable a setting comes from
			if (ts.isPropertyAssignment(node) && node.name.getText() === "env" && ts.isStringLiteralLike(node.initializer) && ENV_NAME.test(node.initializer.text)) {
				env.push({ name: node.initializer.text, file });
			}

			// { type: "custom", customType: X, … } written as data, and `entry.customType === X` read back
			if (ts.isPropertyAssignment(node) && node.name.getText() === "customType") {
				const name = stringOf(node.initializer);
				if (name) pi.entryTypes.push({ name, file });
			}
			if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) {
				const sides = [node.left, node.right];
				const access = sides.find((side) => ts.isPropertyAccessExpression(side) && side.name.text === "customType");
				const name = access ? stringOf(sides.find((side) => side !== access)) : undefined;
				if (name) pi.entryTypesRead.push({ name, file });
			}

			// { name: "stats", description: "…", kind: "builtin" }: a command handed to the client as data
			if (ts.isObjectLiteralExpression(node)) {
				const name = stringOf(property(node, "name"));
				const kind = stringOf(property(node, "kind"));
				const description = property(node, "description");
				if (name && kind && description && /^[a-z][\w-]*$/.test(name)) offered.push({ name, kind, description: short(stringOf(description) ?? "(computed)"), file });
			}

			if (inAcp && ts.isStringLiteralLike(node) && WIRE_METHOD.test(node.text) && !ts.isImportDeclaration(node.parent) && !ts.isExportDeclaration(node.parent)) {
				wire.push({ name: node.text, file });
			}

			// export const NAME = "…" | ["…"] | [{ … }]: lists and names the code declares as data
			if (ts.isVariableStatement(node) && node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
				for (const declaration of node.declarationList.declarations) {
					if (!ts.isIdentifier(declaration.name) || !/^[A-Z][A-Z0-9_]+$/.test(declaration.name.text)) continue;
					const value = plain(declaration.initializer);
					if (value === undefined || (typeof value === "object" && !Array.isArray(value))) continue;
					if (Array.isArray(value) && (value.length === 0 || value.length > 60)) continue;
					if (typeof value === "string" && value.length > 120) continue;
					constants.push({ name: declaration.name.text, value, file });
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(source);
	}

	const merge = (items) => {
		const byName = new Map();
		for (const item of items) {
			const known = byName.get(item.name);
			if (known) { known.files = uniqueSorted([...known.files, item.file]); if (!known.description && item.description) known.description = item.description; }
			else { const { file, ...rest } = item; byName.set(item.name, { ...rest, files: [file] }); }
		}
		return [...byName.values()].sort((a, b) => byText(a.name, b.name));
	};

	const dependencies = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies });
	return {
		name: manifest.name,
		version: manifest.version,
		folder: rel(dir),
		...(manifest.description ? { description: manifest.description } : {}),
		role: manifest.pi?.extensions ? "Pi package: loads in plain Pi (`pi -e`), and in AIR when the bridge bundles it" : "not a Pi package: the ACP agent that AIR starts",
		pi: manifest.pi ?? null,
		entryPoints: manifest.exports ? Object.fromEntries(Object.entries(manifest.exports).map(([key, value]) => [key, typeof value === "string" ? value : (value.import ?? value.default ?? Object.values(value)[0])]).sort((a, b) => byText(a[0], b[0]))) : null,
		node: manifest.engines?.node ?? null,
		usesWorkspacePackages: uniqueSorted(dependencies.filter((name) => workspaceNames.has(name))),
		usesPiPackages: uniqueSorted(dependencies.filter((name) => name.startsWith("@earendil-works/"))),
		scripts: Object.keys(manifest.scripts ?? {}).sort(byText),
		registers: Object.fromEntries(Object.entries(pi).map(([key, items]) => [key, merge(items)])),
		commandsOfferedToClient: merge(offered),
		environment: merge(env),
		wireMethods: merge(wire),
		constants: constants.sort((a, b) => byText(a.file + a.name, b.file + b.name)),
		notResolved: unresolved.sort((a, b) => byText(a.file + a.what, b.file + b.what)),
		files,
	};
}

// ---------------------------------------------------------------- the launchers in bin/ (shell, not TypeScript)

function launchers() {
	const dir = join(ROOT, "bin");
	if (!existsSync(dir)) return [];
	return readdirSync(dir).sort(byText).filter((name) => statSync(join(dir, name)).isFile()).map((name) => {
		const text = readFileSync(join(dir, name), "utf8");
		const about = short(text.split("\n").filter((line) => line.startsWith("#") && !line.startsWith("#!")).map((line) => line.replace(/^#\s?/, ""))[0] ?? "", 200);
		const environment = uniqueSorted([...text.matchAll(/\$\{?((?:PI|JUNIE)_[A-Z0-9_]+)/g)].map((m) => m[1]));
		return { path: `bin/${name}`, about, environment };
	});
}

// ---------------------------------------------------------------- rendering

const code = (text) => `\`${String(text).replace(/`/g, "'")}\``;
const cell = (text) => String(text ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
const fileList = (files) => files.map((f) => code(f.replace(/^packages\/[^/]+\//, ""))).join(", ");

function table(header, rows) {
	return [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`, ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`)].join("\n");
}

function sheet(facts) {
	const out = [];
	const section = (title, body) => { if (body) out.push(`## ${title}`, "", body, ""); };
	const named = (items, withDescription) => items.length
		? table(withDescription ? ["Name", "Description", "Where"] : ["Name", "Where"], items.map((item) => withDescription ? [code(item.name), item.description ?? "", fileList(item.files)] : [code(item.name), fileList(item.files)]))
		: "";

	out.push(`# ${facts.name}: package facts`, "", "Generated from the source by `npm run facts`. Do not edit: change the code and run it again.", "`npm run check` fails when this file no longer matches the code.", "");
	const about = [
		`- Folder: ${code(facts.folder)}, version ${facts.version}`,
		`- Role: ${facts.role}`,
		...(facts.description ? [`- Description: ${facts.description}`] : []),
		...(facts.pi ? [`- Pi manifest: ${Object.entries(facts.pi).filter(([, v]) => Array.isArray(v)).map(([k, v]) => `${k} ${v.map(code).join(", ")}`).join("; ")}`] : []),
		...(facts.entryPoints ? [`- Import paths: ${Object.entries(facts.entryPoints).map(([k, v]) => `${code(k === "." ? facts.name : `${facts.name}/${k.replace(/^\.\//, "")}`)} → ${code(v)}`).join(", ")}`] : ["- Import paths: none (nothing imports this package)"]),
		`- Uses packages of this repository: ${facts.usesWorkspacePackages.length ? facts.usesWorkspacePackages.map(code).join(", ") : "none"}`,
		`- Uses Pi packages: ${facts.usesPiPackages.length ? facts.usesPiPackages.map(code).join(", ") : "none"}`,
		...(facts.node ? [`- Node: ${code(facts.node)}`] : []),
		`- Scripts: ${facts.scripts.length ? facts.scripts.map((s) => code(`npm run ${s}`)).join(", ") : "none"}`,
	];
	out.push(...about, "");

	const r = facts.registers;
	section("Slash commands it registers in Pi", named(r.commands, true));
	section("Tools it gives the model", named(r.tools, true));
	section("Model providers it registers", named(r.providers, false));
	section("Shortcuts and flags", named([...r.shortcuts, ...r.flags, ...r.messageRenderers], true));
	section("Pi events it listens to", r.events.length ? table(["Event", "Where"], r.events.map((e) => [code(e.name), fileList(e.files)])) : "");
	section("Entries it saves in the session file", r.entryTypes.length ? table(["Custom entry type", "Where"], r.entryTypes.map((e) => [code(e.name), fileList(e.files)])) : "");
	const readOnly = r.entryTypesRead.filter((e) => !r.entryTypes.some((own) => own.name === e.name));
	section("Entries of others it reads from the session file", readOnly.length ? table(["Custom entry type", "Where"], readOnly.map((e) => [code(e.name), fileList(e.files)])) : "");
	section("Commands it offers to the client (AIR's command list)", facts.commandsOfferedToClient.length ? table(["Command", "Kind", "Description", "Where"], facts.commandsOfferedToClient.map((c) => [code(`/${c.name}`), c.kind, c.description, fileList(c.files)])) : "");
	section("Protocol methods named in its ACP layer", facts.wireMethods.length ? table(["Method", "Where"], facts.wireMethods.map((m) => [code(m.name), fileList(m.files)])) : "");
	section("Environment variables it reads", facts.environment.length ? table(["Variable", "Where"], facts.environment.map((e) => [code(e.name), fileList(e.files)])) : "");

	if (facts.constants.length) {
		const lines = [];
		const isTable = (constant) => Array.isArray(constant.value) && constant.value.every((item) => item && typeof item === "object" && !Array.isArray(item));
		const ordered = [...facts.constants.filter((c) => !isTable(c)), ...facts.constants.filter(isTable)];
		for (const constant of ordered) {
			const where = code(constant.file.replace(/^packages\/[^/]+\//, ""));
			if (Array.isArray(constant.value) && constant.value.every((item) => item && typeof item === "object" && !Array.isArray(item))) {
				const keys = uniqueSorted(constant.value.flatMap((item) => Object.keys(item)));
				const order = [...Object.keys(constant.value[0]), ...keys.filter((k) => !(k in constant.value[0]))];
				lines.push("", `${code(constant.name)} in ${where}:`, "", table(order, constant.value.map((item) => order.map((k) => (item[k] === undefined ? "" : typeof item[k] === "object" ? JSON.stringify(item[k]) : String(item[k]))))));
			} else {
				lines.push(`- ${code(constant.name)} in ${where}: ${Array.isArray(constant.value) ? constant.value.map((v) => code(typeof v === "object" ? JSON.stringify(v) : v)).join(", ") : code(constant.value)}`);
			}
		}
		section("Names and lists the code declares as data", lines.join("\n").replace(/\n+$/, ""));
	}

	section("Not resolved", facts.notResolved.length ? `The script could not turn these into a name; read the file.\n\n${facts.notResolved.map((u) => `- ${code(u.what)} in ${code(u.file.replace(/^packages\/[^/]+\//, ""))}`).join("\n")}` : "");

	section("Files", table(["File", "What its top comment says", "Exports"], facts.files.map((f) => [code(f.path), f.about, [...(f.defaultExport ? ["default"] : []), ...f.exports].map(code).join(", ")])));
	return `${out.join("\n").replace(/\n+$/, "")}\n`;
}

function index(all, bins) {
	const out = [
		"# Package facts",
		"",
		"Generated from the source by `npm run facts`. Do not edit. `npm run check` fails when these files no longer match the code.",
		"",
		"One sheet per package: what it registers in Pi (commands, tools, providers, events), what it saves in the session",
		"file, which environment variables it reads, what it exports, and what each file is for. Read the sheet of a",
		"package before you read its code; read the code for how something works. `packages.json` holds the same facts",
		"for scripts.",
		"",
		table(["Package", "Folder", "Sheet", "Commands", "Tools", "Uses"], all.map((f) => [
			code(f.name), code(f.folder), `[${f.folder.split("/").pop()}.md](${f.folder.split("/").pop()}.md)`,
			[...f.registers.commands.map((c) => `/${c.name}`), ...f.commandsOfferedToClient.map((c) => `/${c.name} (AIR)`)].map(code).join(", "),
			f.registers.tools.map((t) => code(t.name)).join(", "),
			f.usesWorkspacePackages.map(code).join(", "),
		])),
		"",
		"## Where a name lives",
		"",
	];
	const rows = [];
	for (const f of all) {
		for (const c of f.registers.commands) rows.push([`/${c.name}`, "Pi slash command", f.name]);
		for (const c of f.commandsOfferedToClient) rows.push([`/${c.name}`, `command offered to AIR (${c.kind})`, f.name]);
		for (const t of f.registers.tools) rows.push([t.name, "tool", f.name]);
		for (const p of f.registers.providers) rows.push([p.name, "model provider", f.name]);
		for (const e of f.registers.entryTypes) rows.push([e.name, "session entry type", f.name]);
		for (const e of f.environment) rows.push([e.name, "environment variable", f.name]);
	}
	for (const bin of bins) for (const name of bin.environment) rows.push([name, "environment variable (launcher script)", bin.path]);
	rows.sort((a, b) => byText(a[0].replace(/^\//, "") + a[2], b[0].replace(/^\//, "") + b[2]));
	out.push(table(["Name", "What", "Package"], rows.map(([name, what, pkg]) => [code(name), what, code(pkg)])), "");
	out.push(
		"A name in this table is taken. A name that is not in it is not proven free: the script lists only what it",
		"can read from the code, and each sheet says under \"Not resolved\" which reads and registrations it could not",
		"name (a provider id built at run time, a setting whose variable comes from a table). Search the code before",
		"you claim a name is unused.",
		"",
	);
	if (bins.length) out.push("## Launchers", "", table(["Script", "What its top comment says", "Environment variables"], bins.map((b) => [code(b.path), b.about, b.environment.map(code).join(", ")])), "");
	return out.join("\n");
}

// ---------------------------------------------------------------- what changed since a commit

/** The surface of one package as a flat set of lines, so that two versions can be compared line by line. */
function surfaceLines(facts) {
	const lines = [];
	const add = (what, items, text = (item) => item.name) => { for (const item of items ?? []) lines.push(`${what} ${text(item)}`); };
	add("Pi slash command", facts.registers?.commands, (c) => `/${c.name}`);
	add("tool", facts.registers?.tools);
	add("model provider", facts.registers?.providers);
	add("shortcut", facts.registers?.shortcuts);
	add("flag", facts.registers?.flags);
	add("Pi event listened to", facts.registers?.events);
	add("session entry type", facts.registers?.entryTypes);
	add("session entry type read", facts.registers?.entryTypesRead);
	add("command offered to AIR", facts.commandsOfferedToClient, (c) => `/${c.name} (${c.kind})`);
	add("protocol method", facts.wireMethods);
	add("environment variable", facts.environment);
	for (const [key, target] of Object.entries(facts.entryPoints ?? {})) lines.push(`import path ${key} → ${target}`);
	for (const constant of facts.constants ?? []) {
		if (Array.isArray(constant.value)) for (const item of constant.value) lines.push(`${constant.name} item ${typeof item === "object" ? JSON.stringify(item) : item}`);
		else lines.push(`${constant.name} = ${constant.value}`);
	}
	for (const name of facts.usesWorkspacePackages ?? []) lines.push(`uses package ${name}`);
	if (facts.node) lines.push(`Node ${facts.node}`);
	for (const u of facts.notResolved ?? []) lines.push(`not resolved ${u.what}`);
	for (const file of facts.files ?? []) {
		lines.push(`file ${file.path}`);
		for (const name of file.exports ?? []) lines.push(`export ${name} in ${file.path}`);
	}
	return new Set(lines);
}

function diffAgainst(base, current) {
	let before;
	try {
		before = JSON.parse(execFileSync("git", ["-C", ROOT, "show", `${base}:.ai/facts/packages.json`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 }));
	} catch {
		console.log(`No package facts at ${base} (they did not exist there yet), so there is nothing to compare with.`);
		return;
	}
	delete before["(launchers)"];
	const now = Object.fromEntries(current.map((f) => [f.name, f]));
	const out = [];
	for (const name of uniqueSorted([...Object.keys(before), ...Object.keys(now)])) {
		if (!before[name]) { out.push(`${name}: NEW PACKAGE (${now[name].folder}); read .ai/facts/${now[name].folder.split("/").pop()}.md`); continue; }
		if (!now[name]) { out.push(`${name}: PACKAGE REMOVED`); continue; }
		const was = surfaceLines(before[name]);
		const is = surfaceLines(now[name]);
		const added = [...is].filter((line) => !was.has(line));
		const removed = [...was].filter((line) => !is.has(line));
		const fold = (lines, sign) => {
			const exports = lines.filter((line) => line.startsWith("export "));
			const rest = lines.filter((line) => !line.startsWith("export "));
			const folded = rest.map((line) => `  ${sign} ${line}`);
			if (exports.length > 12) folded.push(`  ${sign} ${exports.length} exports (see the sheet's Files table)`);
			else folded.push(...exports.map((line) => `  ${sign} ${line}`));
			return folded;
		};
		if (added.length || removed.length) out.push(`${name}:`, ...fold(added.sort(byText), "+"), ...fold(removed.sort(byText), "-"));
	}
	console.log(out.length
		? `Surface changes since ${base} (from the package facts; + added, - removed):\n${out.join("\n")}`
		: `No surface change since ${base}: the packages register, save, read and export the same things.`);
}

if (DIFF_BASE) {
	diffAgainst(DIFF_BASE, packageDirs.map(factsOf));
	process.exit(0);
}

// ---------------------------------------------------------------- write or check

const all = packageDirs.map(factsOf);
const bins = launchers();
const wanted = new Map([
	["README.md", index(all, bins)],
	["packages.json", `${JSON.stringify({ ...Object.fromEntries(all.map((f) => [f.name, f])), "(launchers)": { name: "(launchers)", folder: "bin", files: bins.map((b) => ({ path: b.path, about: b.about, exports: [] })), environment: bins.flatMap((b) => b.environment.map((name) => ({ name, files: [b.path] }))) } }, null, "\t")}\n`],
	...all.map((f) => [`${f.folder.split("/").pop()}.md`, sheet(f)]),
]);
const present = existsSync(OUT) ? readdirSync(OUT).sort(byText) : [];

if (CHECK) {
	const problems = [];
	for (const [name, text] of wanted) {
		if (!present.includes(name)) problems.push(`missing: .ai/facts/${name}`);
		else if (readFileSync(join(OUT, name), "utf8") !== text) problems.push(`out of date: .ai/facts/${name}`);
	}
	for (const name of present) if (!wanted.has(name)) problems.push(`not generated (remove it): .ai/facts/${name}`);
	if (problems.length) {
		console.error(`Package facts do not match the code:\n  ${problems.join("\n  ")}\nRun \`npm run facts\` and commit .ai/facts/ with your change.`);
		process.exit(1);
	}
	console.log(`package facts: ${wanted.size} files match the code`);
} else {
	mkdirSync(OUT, { recursive: true });
	let changed = 0;
	for (const [name, text] of wanted) {
		const path = join(OUT, name);
		if (existsSync(path) && readFileSync(path, "utf8") === text) continue;
		writeFileSync(path, text);
		changed++;
		console.log(`wrote .ai/facts/${name}`);
	}
	for (const name of present) if (!wanted.has(name)) { rmSync(join(OUT, name)); changed++; console.log(`removed .ai/facts/${name}`); }
	console.log(changed ? `package facts: ${changed} file(s) changed` : "package facts: nothing changed");
}
