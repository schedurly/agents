import { uploadMedia } from './media.js'
import { assertFutureIsoDate, assertId, assertValid, ToolInputError } from './validate.js'

/** Tools that change what gets published and therefore ask the user first. */
export const APPROVAL_TOOLS = new Set(['schedurly_schedule_post', 'schedurly_cancel_post'])

const ID = (description) => ({ type: 'string', description })

const POST_FIELDS = {
  content: {
    type: 'string',
    description: 'Post text. Write it natively for each network; use socialSettings or perPlatform for per-network fields.',
  },
  channelIds: {
    type: 'array',
    items: { type: 'string' },
    description: 'IDs of the destination channels from schedurly_list_channels (1 to 30, each once).',
  },
  mediaId: ID('Optional media ID from schedurly_list_media or schedurly_upload_media.'),
  perPlatform: {
    type: 'object',
    description: 'Settings for YouTube, TikTok, Instagram and Pinterest, keyed by platform name (youtube, tiktok, instagram, pinterest). Read schedurly_get_channel_options for the required fields.',
  },
  socialSettings: {
    type: 'object',
    description: 'Settings for other channels, keyed by channel ID. Read schedurly_get_channel_options for the required fields.',
  },
}

function object(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

function json(value) {
  return JSON.stringify(value, null, 2)
}

function checkPostIds(args) {
  if (args.channelIds.length < 1 || args.channelIds.length > 30) {
    throw new ToolInputError('channelIds must contain 1 to 30 channel IDs')
  }
  if (new Set(args.channelIds).size !== args.channelIds.length) throw new ToolInputError('Choose each channel once')
  args.channelIds.forEach((id, i) => assertId(id, `channelIds[${i}]`))
  if (args.mediaId !== undefined) assertId(args.mediaId, 'mediaId')
  if (args.draftId !== undefined) assertId(args.draftId, 'draftId')
  if (typeof args.content === 'string' && args.content.length > 10000) {
    throw new ToolInputError('content can be up to 10,000 characters')
  }
}

function postBody(args) {
  const body = { content: args.content ?? '', channelIds: [...args.channelIds] }
  if (args.mediaId) body.mediaId = args.mediaId
  if (args.perPlatform) body.perPlatform = args.perPlatform
  if (args.socialSettings) body.socialSettings = args.socialSettings
  return body
}

/**
 * Build the tool specs. Each spec is a plain object that `index.js` turns into
 * a DSH tool definition; keeping them plain makes them testable without DSH.
 * @param client - a SchedurlyClient.
 * @param state - shared plugin state (`channelNames` cache).
 * @param options - `{ requireApproval }`.
 */
export function createToolSpecs(client, state, { requireApproval = true } = {}) {
  const approvalNote = requireApproval
    ? ' DSH also shows the user a confirmation prompt before this tool runs.'
    : ''

  return [
    {
      name: 'schedurly_get_account',
      kind: 'read',
      readOnly: true,
      description: 'Show the Schedurly account plan and the permissions of the configured API key. Use it to check the connection when another Schedurly tool fails with 401 or 403.',
      parameters: object({}),
      async run(_args, { signal }) {
        return client.account({ signal })
      },
    },
    {
      name: 'schedurly_list_channels',
      kind: 'read',
      readOnly: true,
      description: 'List the social channels connected to Schedurly with their IDs, network, name, connection status and whether analytics are available. Call this first: every post and analytics tool needs channel IDs from here.',
      parameters: object({}),
      async run(_args, { signal }) {
        const result = await client.listChannels({ signal })
        for (const channel of result?.channels || []) {
          if (channel?.id) state.channelNames.set(channel.id, `${channel.name || channel.platform} (${channel.platform})`)
        }
        return result
      },
    },
    {
      name: 'schedurly_get_channel_options',
      kind: 'read',
      readOnly: true,
      description: 'Get the publishing options for one channel: required settings, allowed values and destinations such as pages or publications. Read this before creating a post for a channel so perPlatform and socialSettings are complete.',
      parameters: object({ channelId: ID('Channel ID from schedurly_list_channels.') }, ['channelId']),
      async run(args, { signal }) {
        assertId(args.channelId, 'channelId')
        return client.channelOptions(args.channelId, { signal })
      },
    },
    {
      name: 'schedurly_list_pinterest_boards',
      kind: 'read',
      readOnly: true,
      description: 'List the boards of a Pinterest channel. Pinterest posts need a boardId in perPlatform.pinterest.',
      parameters: object({ channelId: ID('Pinterest channel ID from schedurly_list_channels.') }, ['channelId']),
      async run(args, { signal }) {
        assertId(args.channelId, 'channelId')
        return client.pinterestBoards(args.channelId, { signal })
      },
    },
    {
      name: 'schedurly_channel_analytics',
      kind: 'read',
      readOnly: true,
      description: 'Get performance metrics for one channel over the last 7, 30 or 90 days. Returns status "unsupported" for networks without analytics.',
      parameters: object({
        channelId: ID('Channel ID from schedurly_list_channels.'),
        rangeDays: { type: 'integer', enum: [7, 30, 90], description: 'Days to report on. Defaults to 30.' },
      }, ['channelId']),
      async run(args, { signal }) {
        assertId(args.channelId, 'channelId')
        return client.channelAnalytics(args.channelId, args.rangeDays ?? 30, { signal })
      },
    },
    {
      name: 'schedurly_list_media',
      kind: 'read',
      readOnly: true,
      description: 'List images and videos in the Schedurly media library, newest first. Pass nextCursor from a previous result as before to load more.',
      parameters: object({
        limit: { type: 'integer', description: 'Items per page, 1 to 100. Defaults to 25.' },
        before: ID('Cursor: nextCursor from the previous page.'),
      }),
      async run(args, { signal }) {
        return client.listMedia(pageQuery(args), { signal })
      },
    },
    {
      name: 'schedurly_upload_media',
      kind: 'edit',
      readOnly: false,
      description: 'Upload a local image or video (MP4, MOV, JPEG, PNG or WebP; images up to 20 MB, videos up to 500 MB) to the Schedurly media library and return its media ID for use as mediaId in a post.',
      parameters: object({
        path: { type: 'string', description: 'Absolute path of the file on this machine.' },
        durationSeconds: { type: 'number', description: 'Video length in seconds. Required for videos.' },
        width: { type: 'integer', description: 'Optional width in pixels.' },
        height: { type: 'integer', description: 'Optional height in pixels.' },
      }, ['path']),
      async run(args, { signal }) {
        return uploadMedia(client, args, { signal })
      },
    },
    {
      name: 'schedurly_list_posts',
      kind: 'read',
      readOnly: true,
      description: 'List drafts, scheduled posts and completed posts, newest first, with their status and schedule date. Pass nextCursor from a previous result as before to load more.',
      parameters: object({
        limit: { type: 'integer', description: 'Posts per page, 1 to 100. Defaults to 25.' },
        before: ID('Cursor: nextCursor from the previous page.'),
      }),
      async run(args, { signal }) {
        return client.listPosts(pageQuery(args), { signal })
      },
    },
    {
      name: 'schedurly_get_post',
      kind: 'read',
      readOnly: true,
      description: 'Get one post with its publishing status and per-network results, including links to published posts.',
      parameters: object({ postId: ID('Post ID from schedurly_list_posts or a create tool.') }, ['postId']),
      async run(args, { signal }) {
        assertId(args.postId, 'postId')
        return client.getPost(args.postId, { signal })
      },
    },
    {
      name: 'schedurly_create_draft',
      kind: 'edit',
      readOnly: false,
      description: 'Save a post as a draft in Schedurly without scheduling it. Nothing is published. Use it to stage posts the user can review in Schedurly or schedule later with schedurly_schedule_post.',
      parameters: object({
        content: POST_FIELDS.content,
        channelIds: POST_FIELDS.channelIds,
        mediaId: POST_FIELDS.mediaId,
        perPlatform: POST_FIELDS.perPlatform,
        socialSettings: POST_FIELDS.socialSettings,
      }, ['content', 'channelIds']),
      async run(args, { signal }) {
        checkPostIds(args)
        return client.createPost(postBody(args), { signal })
      },
    },
    {
      name: 'schedurly_schedule_post',
      kind: 'edit',
      readOnly: false,
      description: 'Schedule a post to publish automatically at a set time on one or more channels. '
        + 'Requires the user\'s approval. Before calling, show the user the exact text, any media, every destination channel by name, '
        + 'the date and time with timezone, and the platform settings, then ask them to approve. Call this only after they say yes, '
        + 'and set userApproved to true. If they ask for changes, revise and ask again. Never schedule on your own initiative.'
        + approvalNote
        + ' To schedule an existing draft, pass draftId plus all of its content and settings.',
      parameters: object({
        content: POST_FIELDS.content,
        channelIds: POST_FIELDS.channelIds,
        scheduleDate: {
          type: 'string',
          description: 'Publish time as ISO 8601 with a timezone, for example 2026-12-24T09:30:00+01:00. Must be in the future.',
        },
        mediaId: POST_FIELDS.mediaId,
        draftId: ID('Optional draft ID to schedule an existing draft.'),
        perPlatform: POST_FIELDS.perPlatform,
        socialSettings: POST_FIELDS.socialSettings,
        userApproved: {
          type: 'boolean',
          const: true,
          description: 'Set to true only after the user reviewed this exact post and approved scheduling it.',
        },
      }, ['content', 'channelIds', 'scheduleDate', 'userApproved']),
      async run(args, { signal }) {
        checkPostIds(args)
        assertFutureIsoDate(args.scheduleDate, 'scheduleDate')
        const body = { ...postBody(args), scheduleDate: args.scheduleDate, confirmPublish: true }
        if (args.draftId) body.draftId = args.draftId
        return client.createPost(body, { signal })
      },
      summary: args => scheduleSummary(args, state),
    },
    {
      name: 'schedurly_cancel_post',
      kind: 'delete',
      readOnly: false,
      description: 'Cancel a draft or scheduled post before publishing starts. It does not remove a post that is already live on a network. '
        + 'Confirm with the user which post to cancel before calling.' + approvalNote,
      parameters: object({ postId: ID('Post ID from schedurly_list_posts.') }, ['postId']),
      async run(args, { signal }) {
        assertId(args.postId, 'postId')
        return client.cancelPost(args.postId, { signal })
      },
      summary: args => `Cancel Schedurly post ${args?.postId ?? ''} before it publishes.`,
    },
  ].map(spec => ({ ...spec, run: withValidation(spec) }))
}

function pageQuery(args) {
  const query = {}
  if (args.limit !== undefined) {
    if (args.limit < 1 || args.limit > 100) throw new ToolInputError('limit must be between 1 and 100')
    query.limit = args.limit
  }
  if (args.before !== undefined) {
    assertId(args.before, 'before')
    query.before = args.before
  }
  return query
}

function withValidation(spec) {
  const run = spec.run
  return (args, exec) => {
    assertValid(spec.parameters, args)
    return run(args ?? {}, exec)
  }
}

/** One-paragraph description of a scheduling call, shown in the approval prompt. */
export function scheduleSummary(args, state) {
  const channels = Array.isArray(args?.channelIds)
    ? args.channelIds.map(id => state?.channelNames?.get(id) || id).join(', ')
    : 'unknown channels'
  const text = typeof args?.content === 'string' ? args.content : ''
  const preview = text.length > 280 ? `${text.slice(0, 277)}...` : text
  const media = args?.mediaId ? ` with media ${args.mediaId}` : ''
  return `Schedule a post${media} to ${channels} at ${args?.scheduleDate ?? 'an unknown time'}: "${preview}"`
}

export { json }
