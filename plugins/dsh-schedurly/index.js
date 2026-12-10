/**
 * dsh-schedurly: Schedurly tools for DeepSeek Harness.
 *
 * Registers raw JSON-Schema tools through `ctx.tools.register()` and asks the
 * user through the DSH approval seam (`tools/pre-execute` returning `ask`)
 * before a post is scheduled or cancelled. The API key stays on this machine:
 * it is read from the plugin config, SCHEDURLY_API_KEY or a local key file.
 */
import { SchedurlyClient } from './lib/client.js'
import { normalizeConfig } from './lib/config.js'
import { APPROVAL_TOOLS, createToolSpecs, json } from './lib/tools.js'

export const name = 'dsh-schedurly'
export const inject = ['tools']

const output = {
  schema: {},
  render: (_args, value) => [{ type: 'text', text: json(value) }],
}

/** Turn a plain spec into a DSH ToolDefinition. */
export function toDefinition(spec) {
  return {
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    output,
    timeoutMs: spec.name === 'schedurly_upload_media' ? 15 * 60 * 1000 : 120000,
    isConcurrencySafe: () => spec.readOnly === true,
    presentCall: args => ({ card: 'generic', title: spec.name, kind: spec.kind, rawInput: args }),
    execute: (args, exec) => spec.run(args, exec),
  }
}

/**
 * Approval gate for the `tools/pre-execute` waterfall. Returns `ask` for
 * scheduling and cancelling so DSH shows the user a confirmation prompt;
 * without an approval answerer DSH fails closed and the call is denied.
 */
export function createApprovalGate(specs) {
  const byName = new Map(specs.map(spec => [spec.name, spec]))
  return async (exec, next) => {
    if (!APPROVAL_TOOLS.has(exec?.name)) return next()
    const spec = byName.get(exec.name)
    const reason = spec?.summary ? spec.summary(exec.arguments) : `Run ${exec.name}`
    return { kind: 'ask', reason, displayReason: { en: reason } }
  }
}

export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const client = new SchedurlyClient(config)
  const state = { channelNames: new Map() }
  const specs = createToolSpecs(client, state, { requireApproval: config.requireApproval })

  for (const spec of specs) ctx.tools.register(toDefinition(spec))
  if (config.requireApproval) ctx.on('tools/pre-execute', createApprovalGate(specs))
}
