# Schedurly agents

Give your AI agent a social media calendar. With Schedurly connected, you can say "turn this article into posts for next week" and your agent writes a post for each network, shows you the plan, and schedules it once you approve. Later, ask how the posts did.

Schedurly runs as a hosted MCP server, so there is nothing to install or keep running:

```
https://mcp.schedurly.com
```

You sign in with your Schedurly account the first time your agent connects. You need a Schedurly plan with at least one connected channel. [Start at schedurly.com](https://schedurly.com).

## Connect your agent

**Claude:** open Settings → Connectors and search for Schedurly.

**Claude Code:**

```
/plugin marketplace add schedurly/agents
/plugin install schedurly@schedurly
```

**ChatGPT:** search for Schedurly in the apps directory.

**Gemini CLI:**

```
gemini extensions install https://github.com/schedurly/agents
```

**Cursor, Codex, VS Code, GitHub Copilot, Devin, Grok, Kiro, Antigravity and other [Agent Plugins](https://agent-plugins.org) clients:** install the plugin in `plugins/schedurly`, or add the MCP URL above as a remote server.

**Anything else that speaks MCP:** add `https://mcp.schedurly.com` as a streamable HTTP server.

## Networks

Bluesky, DEV, Discord, Facebook, Ghost, Google Business Profile, Hashnode, Instagram, LinkedIn, Mastodon, Pinterest, Slack, Telegram, Threads, TikTok, Tumblr, Whop, WordPress, X and YouTube.

## Skills only

To add just the skills to any agent the skills CLI supports:

```
npx skills add schedurly/skills
```

Source: [schedurly/skills](https://github.com/schedurly/skills).

## What's here

```
.claude-plugin/marketplace.json   Claude Code marketplace
plugins/schedurly/
  plugin.json                     Agent Plugins manifest
  mcp.json                        Agent Plugins MCP config
  .claude-plugin/plugin.json      Claude Code plugin manifest
  skills/                         The six Schedurly skills (also at schedurly/skills)
gemini-extension.json, GEMINI.md  Gemini CLI extension
server.json                       Official MCP Registry entry
```

## More

[Agent guides](https://schedurly.com/agents) · [API docs](https://schedurly.com/docs/api) · [n8n node](https://github.com/schedurly/n8n-nodes-schedurly) · contact@schedurly.com

MIT licensed.
