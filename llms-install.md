# Installing Schedurly in Cline

The social media scheduler built for AI agents. Your agent writes a native post for each network, schedules it with your approval and tracks how it performs.

Schedurly is a hosted MCP server. There is nothing to clone, build or run locally, and no API key to paste.

## Steps

1. Add this entry under `mcpServers` in the Cline MCP settings file (`cline_mcp_settings.json`). In the Cline panel: **MCP Servers** → **Configure** → **Configure MCP Servers**.

   ```json
   {
     "mcpServers": {
       "schedurly": {
         "type": "streamableHttp",
         "url": "https://mcp.schedurly.com",
         "disabled": false
       }
     }
   }
   ```

   Or use the **Remote Servers** tab: name `schedurly`, URL `https://mcp.schedurly.com`, transport **Streamable HTTP**.

   With the Cline CLI: `cline mcp add schedurly https://mcp.schedurly.com --transport http --yes`, then run `cline mcp` and choose **Authorize OAuth**.

2. The server answers the first request with `401` and OAuth metadata. Cline opens a browser window: the user signs in to Schedurly and approves access. Do not ask the user for a token or API key.

3. Check the connection by calling `get_account`, then `list_channels`.

## Requirements

- A Schedurly account with at least one connected social channel: https://schedurly.com
- Scopes requested at sign-in: `channels:read`, `posts:read`, `posts:write`, `media:write`, `analytics:read`, `offline_access`.

## Using it

- `create_post` saves a draft or schedules a post. Show the user the text, channels and time, and only schedule after they approve.
- `create_post` also posts X threads and first comments (`followUps`), reposts, polls, repeating posts and Kick or Twitch stream-triggered posts. `get_channel_options` lists what each channel supports.
- `cancel_post` cancels a scheduled post. Confirm with the user first.
- `stop_repeating` stops a repeating post from creating more repeats.
- Skills with detailed guidance are in `plugins/schedurly/skills/` in this repository.

Support: contact@schedurly.com
