
import { access, constants, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const MAX_READ_BYTES = 1_000_000;
const MAX_WRITE_BYTES = 1_000_000;

export class Workspace {
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async initialize(): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
  }

  resolveSafe(relativePath: string): string {
    if (!relativePath || isAbsolute(relativePath)) throw new Error("Path must be a non-empty relative path.");
    const candidate = resolve(this.root, relativePath);
    const relation = relative(this.root, candidate);
    if (relation === ".." || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
      throw new Error("Path escapes the session workspace.");
    }
    return candidate;
  }

  async list(relativePath = "."): Promise<string[]> {
    const directory = this.resolveSafe(relativePath);
    await this.assertInsideRealRoot(directory);
    return (await readdir(directory, { withFileTypes: true }))
      .map((entry) => `${entry.isDirectory() ? "dir" : "file"}:${entry.name}`)
      .sort();
  }

  async read(relativePath: string, maxChars = 20_000): Promise<string> {
    const target = this.resolveSafe(relativePath);
    await this.assertInsideRealRoot(target);
    const info = await stat(target);
    if (!info.isFile()) throw new Error("Only regular files can be read.");
    if (info.size > MAX_READ_BYTES) throw new Error(`File exceeds ${MAX_READ_BYTES} byte read limit.`);
    const text = await readFile(target, "utf8");
    if (text.length > maxChars) return text.slice(0, maxChars) + `\n…[truncated at ${maxChars} chars]`;
    return text;
  }

  async write(relativePath: string, content: string): Promise<void> {
    const target = this.resolveSafe(relativePath);
    if (Buffer.byteLength(content, "utf8") > MAX_WRITE_BYTES) {
      throw new Error(`File exceeds ${MAX_WRITE_BYTES} byte write limit.`);
    }
    await mkdir(dirname(target), { recursive: true });
    await this.assertInsideRealRoot(dirname(target));
    await writeFile(target, content, { encoding: "utf8", mode: 0o600 });
  }

  async create(relativePath: string, content: string): Promise<void> {
    const target = this.resolveSafe(relativePath);
    try {
      await access(target, constants.F_OK);
      throw new Error(`Path already exists: ${relativePath}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await this.write(relativePath, content);
  }

  async edit(relativePath: string, oldText: string, newText: string, replaceAll = false): Promise<{ replacements: number }> {
    const current = await this.read(relativePath, MAX_READ_BYTES);
    if (!oldText) throw new Error("old_text must not be empty");
    if (!current.includes(oldText)) throw new Error("old_text not found in file");
    const next = replaceAll ? current.split(oldText).join(newText) : current.replace(oldText, newText);
    const replacements = replaceAll
      ? current.split(oldText).length - 1
      : 1;
    await this.write(relativePath, next);
    return { replacements };
  }

  async mkdir(relativePath: string): Promise<void> {
    const target = this.resolveSafe(relativePath);
    await mkdir(target, { recursive: true, mode: 0o700 });
    await this.assertInsideRealRoot(target);
  }

  async delete(relativePath: string): Promise<void> {
    const target = this.resolveSafe(relativePath);
    await this.assertInsideRealRoot(target);
    await rm(target, { recursive: false, force: false });
  }

  async grep(relativePath: string, pattern: string, maxMatches = 50): Promise<{ matches: { path: string; line: number; text: string }[] }> {
    if (!pattern) throw new Error("pattern is required");
    const re = new RegExp(pattern, "g");
    const start = this.resolveSafe(relativePath);
    await this.assertInsideRealRoot(start);
    const matches: { path: string; line: number; text: string }[] = [];
    await this.walk(start, async (filePath, rel) => {
      if (matches.length >= maxMatches) return;
      let text: string;
      try {
        const info = await stat(filePath);
        if (!info.isFile() || info.size > MAX_READ_BYTES) return;
        text = await readFile(filePath, "utf8");
      } catch {
        return;
      }
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (matches.length >= maxMatches) break;
        re.lastIndex = 0;
        if (re.test(lines[i] ?? "")) {
          matches.push({ path: rel, line: i + 1, text: (lines[i] ?? "").slice(0, 240) });
        }
      }
    });
    return { matches };
  }

  private async walk(abs: string, onFile: (absPath: string, rel: string) => Promise<void>): Promise<void> {
    const info = await stat(abs);
    const rel = relative(this.root, abs) || ".";
    if (info.isFile()) {
      await onFile(abs, rel);
      return;
    }
    if (!info.isDirectory()) return;
    for (const entry of await readdir(abs, { withFileTypes: true })) {
      await this.walk(join(abs, entry.name), onFile);
    }
  }

  private async assertInsideRealRoot(candidate: string): Promise<void> {
    const root = await realpath(this.root);
    let parent = candidate;
    try {
      parent = await realpath(candidate);
    } catch {
      parent = await realpath(dirname(candidate));
    }
    const relation = relative(root, parent);
    if (relation === ".." || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
      throw new Error("Resolved path escapes the workspace.");
    }
  }
}
