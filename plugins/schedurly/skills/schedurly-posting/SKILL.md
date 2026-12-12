---
name: schedurly-posting
description: Save, schedule and check social media posts through Schedurly's create_post tool, with the right settings for each network. Use when writing the create_post request, giving each channel its own text, posting an X thread or a first comment, adding reposts, polls, repeats or stream-triggered posts, filling in required network settings (YouTube, TikTok, Pinterest, Slack, Google Business Profile, WordPress and others), or checking whether a scheduled post went out.
---

# Posting with Schedurly

Needs Schedurly's MCP server (`https://mcp.schedurly.com`). The `schedurly` skill covers setup, the tool list and the approval rules; the essentials are repeated here.

**Before every scheduled post:** show the user the exact text per channel, the media, the channels by name, the date and time in their timezone and every setting you chose. Wait for a clear yes. Without one, save a draft.

## The request

```json
{
  "idempotencyKey": "launch-2026-12-14-a1b2c3d4",
  "post": {
    "content": "Default text for every channel that has no override",
    "channelIds": ["<channel id>", "<channel id>"],
    "mediaId": "<media id, optional>",
    "scheduleDate": "2026-12-14T09:00:00-05:00",
    "confirmPublish": true,
    "draftId": "<draft id, optional>",
    "perPlatform": { "youtube": {}, "tiktok": {}, "instagram": {}, "pinterest": {} },
    "socialSettings": { "<channel id>": {} },
    "channelContent": { "<channel id>": "Text for this channel only" },
    "followUps": { "<x channel id>": [{ "text": "Second post in the thread" }] }
  }
}
```

| Field | Rules |
| --- | --- |
| `idempotencyKey` | Required. 16–128 characters from `A–Z a–z 0–9 - _`. New key for each new post and after fixing an invalid request. Reuse one only to retry the identical body after a timeout |
| `content` | Up to 10,000 characters. Default text for channels without their own. YouTube never uses it |
| `channelIds` | Up to 30 IDs from `list_channels`, each once. At most one YouTube, TikTok, Instagram and Pinterest channel per post |
| `groupIds` | Channel groups from `list_channels`. Every channel in each group is added to `channelIds` (30 channels at most in all). Per-channel fields can use any of those channel IDs |
| `mediaId` | One file from `list_media` or `complete_media_upload`. Omit for text-only posts |
| `scheduleDate` | ISO 8601 with an offset or `Z`, in the future. Omit it to save a draft |
| `confirmPublish` | Must be `true` whenever `scheduleDate` is set. Set it only after the user approves |
| `draftId` | Updates that draft, or schedules it when `scheduleDate` is present. Send the complete post, not only the changes. Drafts only |
| `perPlatform` | Settings and text for YouTube, TikTok, Instagram and Pinterest, keyed by **platform name** |
| `socialSettings` | Settings for every other network, keyed by **channel ID** |
| `channelContent` | Text for one channel instead of `content`, keyed by channel ID. Rejected for YouTube, TikTok, Instagram and Pinterest: use `perPlatform.<platform>.description` |
| `channelMediaIds` | A different image for one channel, keyed by channel ID. `mediaId` must be an image too. Images go out as uploaded (the API does not resize them like the app does), so upload a copy sized for a network that needs one |
| `followUps`, `reposts`, `channelDelays`, `repeat`, `liveRule`, `cover`, `autoAppend` | See "Threads, reposts and timing" below |

Unknown top-level fields are rejected. The whole request is capped at 100,000 bytes.

## Giving each channel its own text

| Network | Where its text goes |
| --- | --- |
| YouTube | `perPlatform.youtube.description`. `content` is **not** used |
| TikTok, Instagram, Pinterest | `perPlatform.<platform>.description`, falling back to `content` |
| Everything else | `channelContent["<channel id>"]`, falling back to `content`. The older `socialSettings["<channel id>"].__content` still works |

Put the most common version in `content` and override the rest.

## Length and auto-append

- Schedurly counts the raw text, so a link counts at its full length even where the network shortens links.
- The user may have saved an auto-append (a signature, link or hashtags) in the app. It is added after a blank line, sometimes only on some channels. Leave room for it, or set `autoAppend: false` to leave it off this post when the user asks.
- Over-long text is rejected when scheduling. TikTok, Instagram and Pinterest captions are trimmed instead, and the append is added after the trim, so an overflow there is an error too.
- Read `post.destinations` in the response: it is the final text for each channel.

## Threads, reposts and timing

These work like the options in the Schedurly composer. `get_channel_options` → `features` says which ones a channel supports and its limits. All keys below are channel IDs from `channelIds`.

| Field | What it does |
| --- | --- |
| `followUps` | `[{ "text", "delayMinutes" }]`. On X, each entry is the next post in a thread (up to 10). On Instagram and LinkedIn, one entry is a first comment. `delayMinutes` (0–10080) waits after the post before it |
| `reposts` | `{ "trigger": "delay", "delayMinutes": 1440, "accountIds": [...], "reply": "..." }`, or `"trigger": "likes"` with `likes` on X. `accountIds` are other connected accounts on the same network. Delays: 60, 180, 360, 720, 1440, 2880, 4320 or 10080 minutes. Reposts the user saved in Settings apply to every channel you leave out. A rule you give replaces the saved one for that channel only; `null` skips reposts for that channel |
| `channelDelays` | Minutes (0–10080) after `scheduleDate` that a channel publishes |
| `repeat` | `{ "interval": "weekly" \| "biweekly" \| "monthly", "count": 2, 4, 8, 12, 26, 52 or null, "timeZone": "America/New_York" }`. Needs `scheduleDate`. `count` includes the first post; `null` repeats until `stop_repeating` |
| `liveRule` | Kick and Twitch. `{ "mode": "whenLive", "channelId": "<kick or twitch channel>" }` posts when the stream starts (add `offsetMinutes`, `repeatMinutes`, `everyStream`, `expiresInDays`); `"whenEnds"` posts when it ends. For both, leave out `scheduleDate` and set `confirmPublish: true` after approval. `"atTime"` keeps `scheduleDate` and sets `ifNotLive` to `post`, `skip` or `wait` (with `waitHours`); it checks the post's own Kick or Twitch channel, so include one in `channelIds` and leave out `channelId` |
| `cover` | Video cover: `{ "imageId": "<image from the library>" }` for every platform that takes one, or `{ "timestampMs": 4000 }` for the frame TikTok and Instagram use. YouTube, Pinterest and Reddit need `imageId` for a video uploaded through the API |
| `autoAppend` | `false` leaves the user's saved auto-append off this post |

**X thread.** Write the first post in `content` (or `channelContent` for the X channel), and each later post as a `followUps` entry. Every post must fit 280 characters unless the user has Premium.

**Polls** go in `socialSettings["<channel id>"].poll`: `{ "options": ["Yes", "No"], "durationMinutes": 1440 }`. On X, the post text is the question; 2–4 choices of up to 25 characters; 5–10080 minutes. On LinkedIn, add `question` (up to 140 characters); choices up to 30 characters; 1440, 4320, 10080 or 20160 minutes. A poll can't carry media.

## Drafts

Drafts skip most network checks, so you can save one when a setting is still missing and the user can finish it in the app. Drafts still fail on:
- unknown channel or media IDs
- a Pinterest post without a board
- two accounts on the same video network
- a video-network caption pushed over its limit by auto-append

To schedule a draft later, send its `draftId` with the full content and settings, `scheduleDate`, `confirmPublish: true` and a **new** idempotency key.

## Changing a scheduled post

There is no edit or reschedule. Show the user the change, `cancel_post` the old post (this deletes it), then create the new version. To end a repeating post, call `stop_repeating` on the latest scheduled post in the series. If publishing has started, it can't be cancelled; once it's live, the user deletes it on the network.

## Network settings

Call `get_channel_options` for every channel first. Then read [references/networks.md](references/networks.md) for the network's limits, media rules and settings. The quick version:

| Network | Required before scheduling |
| --- | --- |
| YouTube | Title, plus the user's choice of visibility, made-for-kids, synthetic media and paid placement |
| TikTok | The user's choice of visibility, comments, duets, stitches, disclosure, plus video length and publishing consent |
| Instagram | A caption and a video |
| Pinterest | A board from `list_pinterest_boards`, a caption and a video |
| Slack | A channel **ID** from `get_channel_options` |
| Whop | `company` and `experience` IDs (not listable through the MCP server: save a draft instead) |
| WordPress | `title`, `type` and `status` |
| Ghost, DEV | `title` |
| Hashnode | `title` and `publication` |
| Everything else | Nothing beyond text or media |

Worked requests, including a multi-network launch, a YouTube draft and TikTok: [references/examples.md](references/examples.md).

## After it's scheduled

| Status | Meaning |
| --- | --- |
| `draft` | Saved, not scheduled |
| `readyToPublish` | Scheduled and waiting |
| `waitingForLive` | Waiting for a Kick or Twitch stream to start or end (`liveRule`) |
| `pending`, `processing` | Being sent |
| `published`, `delivered`, `completed`, `success` | Finished |
| `failed`, `failure` | Something went wrong. `get_post` → `results` shows each network |

`get_post` takes the post ID or a webhook's log ID and returns `results[]` with each network's `status`, its own `postId` and the live `url`. If a network failed, tell the user which one and point them to the post in the Schedurly app, where the full error and a retry are available.
