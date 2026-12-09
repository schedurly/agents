# `create_post` input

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
    "socialSettings": { "<channel id>": { "__content": "Text for this channel only" } }
  }
}
```

| Field | Rules |
| --- | --- |
| `idempotencyKey` | Required. 16–128 characters from `A–Z a–z 0–9 - _`. Use a new key for each new post and after fixing an invalid request. Reuse a key only to retry the identical body after a timeout. See [troubleshooting.md](troubleshooting.md#retries-and-idempotency-keys). |
| `content` | Up to 10,000 characters. Default text for channels without their own text. YouTube never uses it. |
| `channelIds` | 1–30 IDs from `list_channels`, each listed once. At most one YouTube, one TikTok, one Instagram and one Pinterest channel per post. |
| `mediaId` | One media item from `list_media` or `complete_media_upload`. Omit it for text-only posts. |
| `scheduleDate` | ISO 8601 with a timezone offset or `Z`, in the future. Omit it to save a draft. |
| `confirmPublish` | Must be `true` whenever `scheduleDate` is set. Set it only after the user approves. |
| `draftId` | Updates that draft in place, or schedules it when `scheduleDate` is present. Send the complete post, not only the changes. Works only while the post is still a draft. |
| `perPlatform` | Settings and text for YouTube, TikTok, Instagram and Pinterest, keyed by **platform name**. |
| `socialSettings` | Settings and text for every other network, keyed by **channel ID**. |

Unknown top-level fields are rejected. The whole request is capped at 100,000 bytes. The user's saved auto-append text is added automatically; check `post.destinations` in the response.

## Different text per channel

| Network | Where its text goes |
| --- | --- |
| YouTube | `perPlatform.youtube.description`. `content` is **not** used for YouTube. |
| TikTok, Instagram, Pinterest | `perPlatform.<platform>.description`. Falls back to `content`. |
| Everything else | `socialSettings["<channel id>"].__content`. Falls back to `content`. |

Put the most common version in `content` and override the rest.

## Example: one launch, native copy per network, scheduled

The channels in this example (IDs shortened) are:

| Channel | ID |
| --- | --- |
| LinkedIn | `aaa…` |
| X | `bbb…` |
| Bluesky | `ccc…` |
| Slack | `ddd…` |

The Slack channel ID `C0123ABCD` came from `get_channel_options`.

```json
{
  "idempotencyKey": "spring-launch-0001-linkedin-x-bsky",
  "post": {
    "content": "Spring collection is live. 24 new pieces, all made in Portugal. Shop: https://example.com/spring",
    "channelIds": ["aaa…", "bbb…", "ccc…", "ddd…"],
    "scheduleDate": "2026-03-18T09:00:00-04:00",
    "confirmPublish": true,
    "socialSettings": {
      "aaa…": { "__content": "We spent eight months with three family workshops in Porto to make our spring collection.\n\nEvery one of the 24 pieces was cut and sewn there, and we visited each workshop twice to get the fit right.\n\nWhat we learned about working with small makers, and the full collection: https://example.com/spring" },
      "ddd…": { "channel": "C0123ABCD", "__content": "Spring collection goes live at 9 AM. Social posts are scheduled; please share from your own accounts." }
    }
  }
}
```

X and Bluesky use `content`, which fits within 280 and 300 characters.

## Example: YouTube video, draft first

```json
{
  "idempotencyKey": "yt-workshop-tour-draft-0001",
  "post": {
    "channelIds": ["<youtube channel id>"],
    "mediaId": "<video media id>",
    "perPlatform": {
      "youtube": {
        "title": "Inside a Porto sewing workshop",
        "description": "How our spring collection is made, start to finish.\n\n00:00 Arrival\n01:12 Cutting\n04:30 Sewing\n\nShop the collection: https://example.com/spring"
      }
    }
  }
}
```

Before scheduling it, ask the user for these and add them under `perPlatform.youtube`: `privacyLevel` (`public`, `unlisted` or `private`), `madeForKids`, `containsSyntheticMedia` and `hasPaidProductPlacement`, all booleans. Then call again with `draftId`, `scheduleDate`, `confirmPublish: true`, the same text, and a **new** idempotency key, since this is a new request.

## Example: TikTok

Call `get_channel_options` first. It returns the creator's nickname, the visibility options this account may use (`privacy_level_options`), whether comments, duets or stitches are disabled, and the longest video allowed (`max_video_post_duration_sec`). Show those to the user and let them choose.

```json
"perPlatform": {
  "tiktok": {
    "description": "Cutting 24 patterns in one afternoon ✂️ #sewing #smallbusiness",
    "privacyLevel": "PUBLIC_TO_EVERYONE",
    "allowComments": true,
    "allowDuets": false,
    "allowStitches": false,
    "discloseVideoContent": true,
    "promotionTypes": ["YOUR_BRAND"],
    "videoDurationSec": 38,
    "publishingConsent": true
  }
}
```

Rules the server enforces. If you leave out `allowComments`, `allowDuets` or `allowStitches`, they are switched off without an error, so always include the user's choices.
- `publishingConsent` must be `true`, and only the user can give it.
- `privacyLevel` must be one of the creator's `privacy_level_options`.
- If `discloseVideoContent` is true, `promotionTypes` needs `YOUR_BRAND`, `BRANDED_CONTENT` or both. If it is false, the list must be empty.
- Branded content cannot be `SELF_ONLY`.
- `videoDurationSec` must be set and within the creator's maximum.
- Interactions the creator disabled cannot be turned on.
- `sendAsDraft: true` sends the video to the user's TikTok inbox to finish in the app. Only `publishingConsent` is required then.

## Statuses you will see

| Status | Meaning |
| --- | --- |
| `draft` | Saved, not scheduled |
| `readyToPublish` | Scheduled and waiting |
| `pending` | In progress |
| `processing` | Being sent now |
| `published`, `delivered`, `completed`, `success` | Finished |
| `failed`, `failure` | Something went wrong. Read `get_post` → `results` for each network |

`get_post` also returns `publishingStatus`, taken from the publishing log, which uses the same words.

The response's `post.destinations` lists the text saved for each channel. Read it back to confirm what will go out.
