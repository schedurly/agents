---
name: schedurly
description: Plan, write, schedule and measure social media posts with Schedurly. Use when someone wants to post or schedule content to their social channels, turn an article, transcript, video or photos into social posts, plan a content calendar or launch campaign, review or cancel what is queued, upload images or video for posts, or find out how their channels performed.
---

# Schedurly

Schedurly is a social media scheduler. Through its MCP server (`https://mcp.schedurly.com`) you can read the user's connected channels, write and save posts, schedule them after the user approves, upload media, and read channel performance. Sign-in is OAuth and is handled by the client: the first call opens a browser where the user approves access.

The user needs an active Schedurly plan and at least one connected channel. Channels are connected only in the app at https://schedurly.com/app. You cannot connect, disconnect or reconnect a channel for them.

## Reference files

Read these when the task needs them:

| File | Read it when |
| --- | --- |
| [references/create-post.md](references/create-post.md) | Before your first `create_post` call: full input format with examples |
| [references/networks.md](references/networks.md) | A post targets a network with required settings, media rules or tight limits |
| [references/writing.md](references/writing.md) | You are writing or adapting post copy |
| [references/media.md](references/media.md) | The post needs an image or video the library does not already have |
| [references/campaigns.md](references/campaigns.md) | Planning several posts: a week of content, a launch, repurposing long content |
| [references/troubleshooting.md](references/troubleshooting.md) | A call returns an error |

## Tools

| Tool | Purpose | Changes data |
| --- | --- | --- |
| `get_account` | Plan name and the permissions this connection was granted | No |
| `list_channels` | Connected channels: `id`, `platform`, `name`, `username`, `status`, `analyticsSupported` | No |
| `get_channel_options` | Required settings for one channel, destination IDs for Slack, Discord and Hashnode, and creator limits for TikTok | No |
| `list_pinterest_boards` | Boards for a Pinterest channel: `{ boards: [{ value, label }] }`, where `value` is the `boardId` | No |
| `list_posts` | Drafts, scheduled and finished posts, **newest created first** (not by date). `limit` 1–100 (default 25); page with `before` = `nextCursor` | No |
| `get_post` | One post's status and, once published, each network's result and live URL. Accepts the post ID or a webhook's log ID | No |
| `list_media` | Images and videos already in the library, newest first | No |
| `prepare_media_upload` / `complete_media_upload` | Two-step upload of a new file | Yes |
| `create_post` | Save a draft, update a draft, or schedule a post | Yes |
| `cancel_post` | **Permanently deletes** a draft or scheduled post from Schedurly, before publishing starts | Yes, cannot be undone |
| `get_channel_analytics` | One channel's metrics for the last 7, 30 or 90 days | No |

## The workflow

### 1. Find the channels

Call `list_channels` at the start of every task. Do not reuse IDs from memory or an earlier conversation. Match what the user said ("my LinkedIn", "the company page", "our Discord") to a channel by `platform` and `name`.

- **No match:** tell the user that channel isn't connected and send them to schedurly.com/app. Never post to a different account as a substitute.
- **Several matches,** such as two X accounts: ask which one.
- **`status` is `reconnect`:** that channel cannot be scheduled until the user reconnects it in the app. You can still save drafts for it.

If a write tool returns `insufficient_scope`, this connection was granted read-only access. The user reconnects Schedurly in their AI client and approves posting, media and analytics access.

### 2. Read the channel options

Call `get_channel_options` for every channel you will post to. It tells you what that network needs before a post is valid, for example:
- a Slack channel ID
- a Hashnode publication
- a Pinterest board
- a YouTube title and disclosures
- TikTok visibility and consent

[references/networks.md](references/networks.md) explains each one.

### 3. Write the posts

Write a version for each network, not one caption pasted everywhere. One `create_post` call can carry different text per channel, so a single post can still go out with native copy on each network. Follow [references/writing.md](references/writing.md). Stay within each network's limit, and leave room for any auto-append the user saved in the app. It is added automatically and can't be turned off. Over-long text is rejected when scheduling, except TikTok, Instagram and Pinterest captions, which are silently trimmed. Check the final text in `post.destinations`.

### 4. Add media if needed

A post carries at most one image or video (`mediaId`). Check `list_media` before uploading.

| Network | What it accepts |
| --- | --- |
| YouTube, TikTok, Instagram, Pinterest | Video only |
| Google Business Profile | One JPG or PNG photo |
| Slack | Images only |
| DEV, Hashnode | No attached media |

Use MP4 for video when the post includes any other network. Upload steps are in [references/media.md](references/media.md).

### 5. Save a draft, or schedule with approval

- **Draft:** call `create_post` without `scheduleDate`. Drafts skip most network checks, so you can save one even when a setting is missing and the user can finish it in the app. Drafts still need valid channel and media IDs and a Pinterest board, and a post can include only one YouTube, TikTok, Instagram or Pinterest account. Default to a draft whenever the user hasn't clearly asked for a specific time.
- **Schedule:** first show the user, in one message:
  - the exact text per channel
  - the media
  - the channels by name
  - the date and time in their timezone
  - every network setting you chose

  Ask for approval and wait for a clear yes. Then call `create_post` with `confirmPublish: true` and an ISO 8601 `scheduleDate` that includes an offset, such as `2026-12-14T09:00:00-05:00`. The time must be in the future.
- **Schedule an existing draft:** pass its `draftId`, along with the full content and settings, not just the date.
- **Change a scheduled post:** there is no edit or reschedule for scheduled posts, and `draftId` works only on drafts. Show the user the change, then `cancel_post` the old one (which deletes it) and create the new version.

### 6. Confirm

Report what the response says: the post ID, its status (`draft` or `readyToPublish`) and the scheduled time. After the time passes, `get_post` shows each network's result and live URL.

## Rules you must keep

1. **Never schedule without explicit approval** of the exact content, channels, time and settings. A request like "post this every day next week" is approval of the plan only after you have shown the filled-in posts.
2. **Never choose consent or disclosure settings for the user.** These are their decision:
   - TikTok visibility, comments, duets, stitches, commercial disclosure and publishing consent.
   - YouTube visibility, made-for-kids, synthetic-media and paid-promotion settings.

   Ask the user, offering the options the channel actually allows.
3. **Never invent numbers.** If analytics come back `unsupported`, `empty` or with `null` totals, say so. Don't estimate reach, followers or engagement.
4. **Use one idempotency key per new post** (16–128 characters: letters, digits, `-` and `_`).
   - After a timeout, retry once with the same key and body.
   - On `request_in_progress` or `server_error`, check `list_posts` before trying anything else, and use a new key only if the post isn't there.
   - After fixing an invalid request, use a new key.

   Details: [references/troubleshooting.md](references/troubleshooting.md).
5. **Cancelling deletes.** `cancel_post` permanently removes the draft or scheduled post from Schedurly, so confirm before cancelling anything the user didn't name. It cannot remove a post already published; the user deletes that on the network.
6. **Stay inside what was asked.** Don't add channels, hashtags, links or media the user didn't ask for without saying so in your review message.

## Reading performance

`get_channel_analytics` (range 7, 30 or 90) returns `status`: `ready`, `empty` or `unsupported`, plus `fetchedAt` and `metrics`. Each metric has:
- `label`
- `total`
- `unit`: `number`, `percent`, `seconds` or `minutes`
- `aggregation`: `sum`, `average`, `snapshot` or `period`. A snapshot, such as a follower count, is a point-in-time value, not a sum
- `change`: percent against the previous period of the same length, or null
- daily `points`
- an optional `note` Check `analyticsSupported` in `list_channels` before calling. Analytics are limited to 20 requests per minute, so for a whole account, call each channel once and summarize. Some networks report fewer metrics than others. Report what exists and name what doesn't.

## Limits worth knowing

| Limit | Value |
| --- | --- |
| Requests per minute | 120 per account, counting every MCP call; within that, 20 analytics calls and 10 upload preparations |
| Channels per post | Up to 30, each listed once. Only one YouTube, one TikTok, one Instagram and one Pinterest account per post, so make a separate post for a second account on any of these |
| Text per post | `content` up to 10,000 characters; the whole request up to 100,000 bytes; tighter per network |
| Video | Up to 500 MB and 600 seconds |
| Images | Up to 20 MB |
