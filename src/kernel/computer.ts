import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { AgentBrain, ComputerRequest, ComputerResponse, SessionRecord, ToolDefinition, ToolName, ToolResult } from "./types.js";
import { defaultPolicy, type ToolPolicy } from "./policy.js";
import { SessionNotFoundError, SessionStore } from "./sessions.js";
import { createTools } from "./tools.js";
import { Workspace } from "./workspace.js";
import { AuditJournal } from "./audit.js";

export class NallPuter {
  private readonly sessions: SessionStore;
  private readonly policy: ToolPolicy;
  private readonly workspacesRoot: string;
  private readonly audit: AuditJournal;

  constructor(private readonly dataRoot: string, private readonly brain: AgentBrain, policy = defaultPolicy()) {
    this.policy = policy;
    this.workspacesRoot = join(dataRoot, "workspaces");
    this.sessions = new SessionStore(join(dataRoot, "sessions"));
    this.audit = new AuditJournal(dataRoot);
  }

  async initialize(): Promise<void> {
    await mkdir(this.dataRoot, { recursive: true, mode: 0o700 });
    await mkdir(this.workspacesRoot, { recursive: true, mode: 0o700 });
  }

  /** Tools and whether the active policy enables them (for clients that want to explain a refusal). */
  toolCatalog(): { name: ToolName; description: string; enabled: boolean }[] {
    return createTools(new Workspace(this.workspacesRoot), this.policy).map(({ name, description }) => ({
      name,
      description,
      enabled: this.policy.allowedTools.has(name)
    }));
  }

  /** Active policy snapshot for operators (no secrets). */
  policyInfo(): Record<string, unknown> {
    return {
      allowedTools: [...this.policy.allowedTools],
      shellTimeoutMs: this.policy.shellTimeoutMs,
      maxCommandOutputBytes: this.policy.maxCommandOutputBytes,
      maxToolCallsPerTurn: this.policy.maxToolCallsPerTurn,
      maxWorkspaceBytes: this.policy.maxWorkspaceBytes
    };
  }

  async handle(request: ComputerRequest): Promise<ComputerResponse> {
    const session = await this.resolveSession(request.sessionId);
    const workspace = new Workspace(session.workspace);
    const tools = createTools(workspace, this.policy);
    const brainResponse = await this.brain.respond({
      session,
      userMessage: request.message,
      tools: tools.map(({ name, description }) => ({ name, description }))
    });
    const toolResults = await this.executeCalls(brainResponse.toolCalls ?? [], tools, session);
    const updated = await this.sessions.recordEvent(session);
    return { session: updated, message: brainResponse.message, toolResults };
  }

  /**
   * No id: a new session with a generated id. A valid id that exists: that session. A valid id that
   * does not exist (first use by a client with its own key, or the disk was wiped by a redeploy):
   * a new session is created under that id. An invalid id throws InvalidSessionIdError.
   */
  private async resolveSession(sessionId?: string): Promise<SessionRecord> {
    if (!sessionId) return this.newSession();
    try {
      return await this.sessions.load(sessionId);
    } catch (error) {
      if (error instanceof SessionNotFoundError) return this.newSession(sessionId);
      throw error;
    }
  }

  private async newSession(id?: string): Promise<SessionRecord> {
    const session = await this.sessions.create(join(this.workspacesRoot, randomUUID()), id);
    await new Workspace(session.workspace).initialize();
    await this.audit.record({ type: "session", sessionId: session.id, detail: "created", ok: true });
    return session;
  }

  /** Direct tool execution for tests and supervisors (still policy-gated). */
  async runTool(request: {
    sessionId?: string;
    name: ToolName;
    input?: Record<string, unknown>;
  }): Promise<ComputerResponse> {
    const session = await this.resolveSession(request.sessionId);
    const workspace = new Workspace(session.workspace);
    const tools = createTools(workspace, this.policy);
    const toolResults = await this.executeCalls([{ name: request.name, input: request.input ?? {} }], tools, session);
    const updated = await this.sessions.recordEvent(session);
    return {
      session: updated,
      message: toolResults[0]?.ok ? `Tool ${request.name} completed.` : `Tool ${request.name} failed.`,
      toolResults
    };
  }

  private async executeCalls(
    calls: NonNullable<Awaited<ReturnType<AgentBrain["respond"]>>["toolCalls"]>,
    tools: ToolDefinition[],
    session: SessionRecord
  ): Promise<ToolResult[]> {
    const available = new Map(tools.map((tool) => [tool.name, tool]));
    const results: ToolResult[] = [];
    const limited = calls.slice(0, this.policy.maxToolCallsPerTurn);
    for (const call of limited) {
      const tool = available.get(call.name);
      const inputHash = AuditJournal.hashInput(call.input);
      if (!tool) {
        const result = { ok: false, error: `Unknown or unavailable tool: ${call.name}` };
        results.push(result);
        await this.audit.record({
          type: "policy_deny",
          sessionId: session.id,
          tool: call.name,
          ok: false,
          inputHash,
          detail: result.error
        });
        continue;
      }
      if (!this.policy.allowedTools.has(call.name)) {
        const result = { ok: false, error: `Tool is not allowed by the active policy: ${call.name}` };
        results.push(result);
        await this.audit.record({
          type: "policy_deny",
          sessionId: session.id,
          tool: call.name,
          ok: false,
          inputHash,
          detail: result.error
        });
        continue;
      }
      await this.audit.record({
        type: "tool_call",
        sessionId: session.id,
        tool: call.name,
        inputHash
      });
      const started = Date.now();
      const result = await tool.execute(call.input, { session, workspace: session.workspace });
      results.push(result);
      const resultEvent: Parameters<AuditJournal["record"]>[0] = {
        type: "tool_result",
        sessionId: session.id,
        tool: call.name,
        ok: result.ok,
        inputHash,
        durationMs: Date.now() - started
      };
      if (!result.ok && result.error) resultEvent.detail = result.error;
      await this.audit.record(resultEvent);
    }
    return results;
  }
}
