# dsh-schedurly

The social media scheduler built for AI agents. Your agent writes a native post for each network, schedules it with your approval and tracks how it performs.

This plugin adds Schedurly tools to [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). You need a Schedurly account with at least one connected channel. [Start at schedurly.com](https://schedurly.com).

## Install

```sh
dsh plugin --profile <your-profile> add dsh-schedurly
```

To try a release published in the last 24 hours, name the version, for example `dsh-schedurly@0.1.0`.

## Add your API key

1. In Schedurly, open **API & integrations** and create an API key with the permissions you want the agent to have.
2. Save the key on this machine in one of these places:
   - the `SCHEDURLY_API_KEY` environment variable of the process that runs `dsh`, or
   - a file at `~/.dsh/schedurly-api-key` (or `$DSH_HOME/schedurly-api-key`) that contains only the key. Create it readable only by you, then paste the key into it with any editor:

     ```sh
     mkdir -p ~/.dsh && touch ~/.dsh/schedurly-api-key && chmod 600 ~/.dsh/schedurly-api-key
     ```

The key is read when a tool runs, so no restart is needed. It is sent only to `api.schedurly.com`. Do not paste the key into a chat with your agent.

## Tools

| Tool | What it does |
| --- | --- |
| `schedurly_get_account` | Shows the plan and the key's permissions. |
| `schedurly_list_channels` | Lists connected channels and their IDs. |
| `schedurly_get_channel_options` | Shows required settings and destinations for a channel. |
| `schedurly_list_pinterest_boards` | Lists the boards of a Pinterest channel. |
| `schedurly_channel_analytics` | Reports channel performance over 7, 30 or 90 days. |
| `schedurly_list_media` | Lists the images and videos in your media library. |
| `schedurly_upload_media` | Uploads a local image or video and returns its media ID. |
| `schedurly_list_posts` | Lists drafts, scheduled posts and completed posts. |
| `schedurly_get_post` | Shows a post's publishing status and links. |
| `schedurly_create_draft` | Saves a post as a draft. Nothing is published. |
| `schedurly_schedule_post` | Schedules a post after you approve it. |
| `schedurly_cancel_post` | Cancels a draft or scheduled post before it publishes. |

## Approval before scheduling

The agent must show you the exact post, the channels and the time, and wait for your yes before it calls `schedurly_schedule_post`. DSH then shows its own confirmation prompt for `schedurly_schedule_post` and `schedurly_cancel_post`, so nothing is scheduled or cancelled without you. In a session where approval prompts are off or unavailable, those two tools are refused and drafts still work.

## Configuration

All settings are optional. To change them, restate the row in your profile's `cordis.patch.yml`:

```yaml
- id: dsh-schedurly
  name: dsh-schedurly
  config:
    apiKeyFile: /path/to/schedurly-api-key
    requireApproval: true
```

| Field | Default | Meaning |
| --- | --- | --- |
| `apiKeyFile` | `$DSH_HOME/schedurly-api-key` | File that holds the API key. |
| `apiKey` | none | The key itself. Prefer the file or environment variable so the key stays out of config you might share. |
| `requireApproval` | `true` | Ask through DSH before scheduling or cancelling. |
| `timeoutMs` | `30000` | Per-request timeout. |
| `maxRetryWaitSeconds` | `10` | Longest `Retry-After` the plugin waits out before retrying a rate-limited request. |

Schedurly allows 120 API requests per minute per account.

## Develop

```sh
npm test
```

The tests run with `node --test` against a local stand-in for the API. They need no key and no network.

## License

MIT
